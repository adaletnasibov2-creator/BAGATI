/**
 * SELLER-API-1: who may call /api/seller/v1/* and how often. Used only by those routes; no session cookie is ever read
 * (a browser with a seller session gets nothing extra), so the routes are exempt from the cookie CSRF check (lib/csrf.ts).
 *
 * Order of the checks (each one answers before the next is tried):
 *  1. the API is on: the site setting "sellerApi.enabled" holds exactly `true` AND the pepper is set; otherwise
 *     503 API_DISABLED. Read uncached on every request (one primary-key lookup), so the emergency switch acts at once;
 *     a failed read counts as OFF;
 *  2. no key in the address (400 KEY_IN_URL);
 *  3. the key: Bearer header -> prefix lookup -> constant-time hash check -> not revoked, not expired, created by the
 *     store's current seller account. Every failure is the same 401 UNAUTHORIZED. Failures are counted per trusted
 *     client IP (20 per 10 minutes, then 429 and a RATE_LIMIT_VIOLATION security event);
 *  4. the store: seller account active and store DRAFT, PENDING_REVIEW or ACTIVE; an ACTIVE store also needs a current
 *     plan (BASIC or PRO, owner decision D4). Otherwise 403 STORE_NOT_ALLOWED (GET /ping still answers, so the developer
 *     can see why);
 *  5. the permission (403 SCOPE_MISSING);
 *  6. request limits in the database (safe with several processes): per key 60 a minute (POST /stock-price 30), per store
 *     120 a minute (429 RATE_LIMITED with Retry-After).
 * Then "last used" (time + masked IP) is written at most every 5 minutes.
 */
import { createHmac } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { consumeAuthRateLimit } from "@/lib/auth-rate-limit";
import { maskIpAddress } from "@/lib/admin-system-status";
import { rateLimitAddress, trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { captureApplicationSecurityEvent } from "@/lib/security-events";
import { getStoreEntitlements } from "@/lib/subscription-entitlements";
import {
  bearerToken, isSellerApiScope, keyInUrl, parseSellerApiKey, sellerApiPepper, verifySellerApiSecret,
  type SellerApiScope, type SellerApiStockMode,
} from "@/lib/seller-api-key";
import { sellerApiError, type SellerApiErrorCode } from "@/lib/seller-api-http";

export const SELLER_API_ENABLED_SETTING = "sellerApi.enabled";
export const SELLER_API_ENDPOINTS = ["ping", "catalog", "stock-price", "orders"] as const;
export type SellerApiEndpoint = (typeof SELLER_API_ENDPOINTS)[number];

export const SELLER_API_LIMITS = {
  keyPerMinute: { limit: 60, windowMs: 60_000 },
  stockPricePerMinute: { limit: 30, windowMs: 60_000 },
  storePerMinute: { limit: 120, windowMs: 60_000 },
  failedAuthPerIp: { limit: 20, windowMs: 10 * 60_000 },
} as const;
export const SELLER_API_LAST_USED_WRITE_MS = 5 * 60_000;
const ALLOWED_STORE_STATUSES = ["DRAFT", "PENDING_REVIEW", "ACTIVE"];

export type SellerApiContext = {
  requestId: string;
  keyId: string;
  prefix: string;
  storeId: string;
  storeName: string;
  storeStatus: string;
  /** The store's seller account: the actor of stock history rows (InventoryAdjustment.actorUserId is required). */
  actorUserId: string;
  scopes: SellerApiScope[];
  stockMode: SellerApiStockMode;
  expiresAt: Date;
  /** Store status + plan allow API use. Only GET /ping goes on when this is false. */
  storeAllowed: boolean;
  plan: string | null;
  eligible: boolean;
};

type KeyRow = {
  id: string; prefix: string; secretHash: string; scopes: string[]; stockMode: string; expiresAt: Date; revokedAt: Date | null; createdByUserId: string;
  store: { id: string; name: string; status: string; vendor: { userId: string; user: { isActive: boolean } } };
};

export type SellerApiAuthDeps = {
  now: () => Date;
  pepper: () => string | null;
  enabled: () => Promise<boolean>;
  findKey: (prefix: string) => Promise<KeyRow | null>;
  entitlements: (storeId: string) => Promise<{ eligible: boolean; plan: string | null }>;
  consume: (identity: string, limit: number, windowMs: number) => Promise<boolean>;
  touch: (keyId: string, now: Date, ipMasked: string | null) => Promise<void>;
  securityEvent: (request: Request, path: string) => void;
};

/**
 * The row key of a seller-API bucket in the shared "AuthRateLimit" table (lib/auth-rate-limit.ts consumeAuthRateLimit):
 * HMAC with SESSION_SECRET like the existing buckets, under its own label, so it can never meet another feature's bucket.
 * The existing key function and its scope list stay unchanged.
 */
export function sellerApiRateLimitKey(identity: string, secret = process.env.SESSION_SECRET): string {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters");
  return createHmac("sha256", secret).update(`BAGATI_SELLER_API_RATE_LIMIT_V1:${identity}`).digest("hex");
}

/** "sellerApi.enabled" is ON only when its row holds exactly `true`. Missing row, other value or a read error = OFF. */
export async function readSellerApiEnabled(db: { siteSetting: { findUnique: (args: { where: { key: string }; select: { value: true } }) => Promise<{ value: unknown } | null> } } = prisma): Promise<boolean> {
  try {
    const row = await db.siteSetting.findUnique({ where: { key: SELLER_API_ENABLED_SETTING }, select: { value: true } });
    return row?.value === true;
  } catch {
    return false;
  }
}

export const defaultSellerApiAuthDeps: SellerApiAuthDeps = {
  now: () => new Date(),
  pepper: () => sellerApiPepper(),
  enabled: () => readSellerApiEnabled(),
  findKey: (prefix) => prisma.sellerApiKey.findUnique({
    where: { prefix },
    select: {
      id: true, prefix: true, secretHash: true, scopes: true, stockMode: true, expiresAt: true, revokedAt: true, createdByUserId: true,
      store: { select: { id: true, name: true, status: true, vendor: { select: { userId: true, user: { select: { isActive: true } } } } } },
    },
  }),
  entitlements: (storeId) => getStoreEntitlements(storeId, prisma),
  consume: (identity, limit, windowMs) => consumeAuthRateLimit(sellerApiRateLimitKey(identity), limit, windowMs),
  touch: async (keyId, now, ipMasked) => {
    await prisma.sellerApiKey.updateMany({
      where: { id: keyId, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - SELLER_API_LAST_USED_WRITE_MS) } }] },
      data: { lastUsedAt: now, lastUsedIpMasked: ipMasked },
    });
  },
  securityEvent: (request, path) => {
    void captureApplicationSecurityEvent({ request, eventType: "RATE_LIMIT_VIOLATION", path }).catch(() => undefined);
  },
};

export type SellerApiAuthResult =
  | { ok: true; context: SellerApiContext }
  /** `known`: the key and store when the key itself was valid (the refusal then goes to that store's journal). */
  | { ok: false; code: SellerApiErrorCode; retryAfter?: number; response: Response; known?: { keyId: string; storeId: string } };

function fail(code: SellerApiErrorCode, requestId: string, retryAfter?: number, known?: { keyId: string; storeId: string }): SellerApiAuthResult {
  const extra: Record<string, string> = retryAfter ? { "Retry-After": String(retryAfter) } : {};
  return { ok: false, code, retryAfter, response: sellerApiError(code, requestId, extra), ...(known ? { known } : {}) };
}

export async function authenticateSellerApi(
  request: Request,
  options: { endpoint: SellerApiEndpoint; scopes: readonly SellerApiScope[]; requestId: string; allowBlockedStore?: boolean },
  deps: SellerApiAuthDeps = defaultSellerApiAuthDeps,
): Promise<SellerApiAuthResult> {
  const { requestId } = options;
  const now = deps.now();
  const pepper = deps.pepper();
  if (!pepper || !(await deps.enabled())) return fail("API_DISABLED", requestId);

  const url = new URL(request.url);
  if (keyInUrl(url.searchParams)) return fail("KEY_IN_URL", requestId);

  const ip = trustedCloudflareClientIp(request.headers);
  const unauthorized = async (): Promise<SellerApiAuthResult> => {
    if (ip && !(await deps.consume(`auth-fail-ip:${rateLimitAddress(ip)}`, SELLER_API_LIMITS.failedAuthPerIp.limit, SELLER_API_LIMITS.failedAuthPerIp.windowMs))) {
      deps.securityEvent(request, url.pathname);
      return fail("RATE_LIMITED", requestId, Math.ceil(SELLER_API_LIMITS.failedAuthPerIp.windowMs / 1000));
    }
    return fail("UNAUTHORIZED", requestId);
  };

  const parsed = parseSellerApiKey(bearerToken(request.headers.get("authorization")));
  if (!parsed) return unauthorized();
  const key = await deps.findKey(parsed.prefix);
  if (!key || !verifySellerApiSecret(parsed.secret, key.secretHash, pepper)) return unauthorized();
  if (key.revokedAt || key.expiresAt.getTime() <= now.getTime()) return unauthorized();
  // A key stops when the store gets another seller account (it was made by the previous owner).
  if (key.createdByUserId !== key.store.vendor.userId) return unauthorized();

  const statusAllowed = key.store.vendor.user.isActive && ALLOWED_STORE_STATUSES.includes(key.store.status);
  const entitlement = await deps.entitlements(key.store.id);
  const planAllowed = key.store.status !== "ACTIVE" || (entitlement.eligible && (entitlement.plan === "BASIC" || entitlement.plan === "PRO"));
  const storeAllowed = statusAllowed && planAllowed;
  const known = { keyId: key.id, storeId: key.store.id };
  if (!storeAllowed && !options.allowBlockedStore) return fail("STORE_NOT_ALLOWED", requestId, undefined, known);

  const scopes = key.scopes.filter(isSellerApiScope);
  if (options.scopes.some((scope) => !scopes.includes(scope))) return fail("SCOPE_MISSING", requestId, undefined, known);

  const perMinute = options.endpoint === "stock-price" ? SELLER_API_LIMITS.stockPricePerMinute : SELLER_API_LIMITS.keyPerMinute;
  const keyOk = await deps.consume(`key:${key.id}:${options.endpoint === "stock-price" ? "stock-price" : "all"}`, perMinute.limit, perMinute.windowMs);
  const storeOk = keyOk && await deps.consume(`store:${key.store.id}`, SELLER_API_LIMITS.storePerMinute.limit, SELLER_API_LIMITS.storePerMinute.windowMs);
  if (!keyOk || !storeOk) return fail("RATE_LIMITED", requestId, 60);

  try { await deps.touch(key.id, now, ip ? maskIpAddress(ip) : null); } catch { /* "last used" is best effort */ }

  return {
    ok: true,
    context: {
      requestId,
      keyId: key.id,
      prefix: key.prefix,
      storeId: key.store.id,
      storeName: key.store.name,
      storeStatus: key.store.status,
      actorUserId: key.store.vendor.userId,
      scopes,
      stockMode: key.stockMode === "AVAILABLE" ? "AVAILABLE" : "ON_HAND",
      expiresAt: key.expiresAt,
      storeAllowed,
      plan: entitlement.plan,
      eligible: entitlement.eligible,
    },
  };
}
