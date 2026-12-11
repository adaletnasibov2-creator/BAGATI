/**
 * SELLER-API-1 Stage B: the seller's "API açarları" screen and the admin page — the server side (no request handling).
 *
 *  - Key state (T11): revoked > expired > paused (the store may not use the API now: status / seller / plan, the same
 *    rule as lib/seller-api-auth.ts) > active.
 *  - Create: in one transaction under the store row lock (two tabs cannot pass the limit together): at most
 *    SELLER_API_MAX_LIVE_KEYS_PER_STORE live keys; only the HMAC of the secret is stored; audit row; e-mail (T16/T17) to
 *    the seller's account address. The full key is returned ONCE to the caller and never stored or logged.
 *  - Revoke (seller or admin): compare-and-set on revokedAt (a second click changes nothing), audit row, e-mail.
 *  - Journal (J1-J7): the store's last 50 SellerApiLog rows; no secrets are stored there in the first place.
 *  - Visibility (owner hard rule): the menu item and notice N1 depend on the switch / on live keys, so a store without
 *    keys sees exactly the panel of before while the API is off.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { enqueueEmail } from "@/lib/email-outbox";
import {
  generateSellerApiKey, hashSellerApiSecret, isSellerApiScope, SELLER_API_EXPIRY_MONTHS, SELLER_API_MAX_LIVE_KEYS_PER_STORE,
  SELLER_API_STOCK_MODES, sellerApiKeyExpiry, sellerApiKeyLabel, type SellerApiScope, type SellerApiStockMode,
} from "@/lib/seller-api-key";
import { readSellerApiEnabled } from "@/lib/seller-api-auth";
import { SELLER_API_AUDIT } from "@/lib/seller-api-text";
import { resolveStoreEntitlements, activeComplimentaryEntitlementSelect, complimentaryFromRows } from "@/lib/subscription-entitlements";

export const SELLER_API_JOURNAL_SIZE = 50;
export const SELLER_API_EXPIRY_WARNING_DAYS = 14;

export type SellerApiKeyState = "active" | "revoked" | "expired" | "paused";

export function sellerApiKeyState(key: { revokedAt: Date | null; expiresAt: Date }, storeAllowed: boolean, now: Date): SellerApiKeyState {
  if (key.revokedAt) return "revoked";
  if (key.expiresAt.getTime() <= now.getTime()) return "expired";
  return storeAllowed ? "active" : "paused";
}

/** "ok" (2xx/3xx), "refused" (4xx) or "error" (5xx) for the journal's result column (J7). */
export function journalResult(httpStatus: number): "ok" | "refused" | "error" {
  return httpStatus >= 500 ? "error" : httpStatus >= 400 ? "refused" : "ok";
}

/** A key that expires within 14 days and is still usable gets the T18 warning. */
export function expiresSoon(key: { revokedAt: Date | null; expiresAt: Date }, now: Date): boolean {
  const left = key.expiresAt.getTime() - now.getTime();
  return !key.revokedAt && left > 0 && left <= SELLER_API_EXPIRY_WARNING_DAYS * 86_400_000;
}

const storeAccessSelect = {
  status: true, isActive: true, adminManaged: true,
  city: { select: { isActive: true } },
  vendor: { select: { userId: true, user: { select: { isActive: true, email: true } } } },
  subscription: { select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, plan: { select: { slug: true, isActive: true } } } },
  complimentaryEntitlements: activeComplimentaryEntitlementSelect,
} as const;

type StoreAccessRow = {
  status: string; isActive: boolean; adminManaged: boolean; city: { isActive: boolean };
  vendor: { userId: string; user: { isActive: boolean; email: string } };
  subscription: { status: string; currentPeriodStart: Date | null; currentPeriodEnd: Date | null; plan: { slug: string; isActive: boolean } } | null;
  complimentaryEntitlements: Array<{ tier: string; endsAt: Date | null }>;
};

/** Store status + plan allow API use: the rule of lib/seller-api-auth.ts, from one row (no extra query per key). */
export function storeApiAccess(store: StoreAccessRow, now: Date): { allowed: boolean; plan: string | null } {
  const entitlement = resolveStoreEntitlements({
    adminManaged: store.adminManaged, storeStatus: store.status, storeActive: store.isActive, vendorActive: store.vendor.user.isActive,
    cityActive: store.city.isActive, subscriptionStatus: store.subscription?.status ?? null, planSlug: store.subscription?.plan.slug ?? null,
    planActive: store.subscription?.plan.isActive ?? false, periodStart: store.subscription?.currentPeriodStart ?? null,
    periodEnd: store.subscription?.currentPeriodEnd ?? null, complimentary: complimentaryFromRows(store.complimentaryEntitlements),
  }, now);
  const statusAllowed = store.vendor.user.isActive && ["DRAFT", "PENDING_REVIEW", "ACTIVE"].includes(store.status);
  const planAllowed = store.status !== "ACTIVE" || (entitlement.eligible && (entitlement.plan === "BASIC" || entitlement.plan === "PRO"));
  return { allowed: statusAllowed && planAllowed, plan: entitlement.plan };
}

type Db = Pick<PrismaClient, "sellerApiKey" | "sellerApiLog" | "store" | "siteSetting">;

export async function loadSellerApiPanel(db: Db, storeId: string, now = new Date()) {
  const [store, keys, journal] = await Promise.all([
    db.store.findUnique({ where: { id: storeId }, select: storeAccessSelect }) as Promise<StoreAccessRow | null>,
    db.sellerApiKey.findMany({
      where: { storeId }, orderBy: [{ revokedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
      select: { id: true, name: true, prefix: true, scopes: true, stockMode: true, createdAt: true, lastUsedAt: true, expiresAt: true, revokedAt: true },
    }),
    db.sellerApiLog.findMany({
      where: { storeId }, orderBy: { createdAt: "desc" }, take: SELLER_API_JOURNAL_SIZE,
      select: { id: true, createdAt: true, endpoint: true, httpStatus: true, itemsChanged: true, itemsRefused: true, errorCodes: true, key: { select: { prefix: true } } },
    }),
  ]);
  const access = store ? storeApiAccess(store, now) : { allowed: false, plan: null };
  return {
    storeAllowed: access.allowed,
    keys: keys.map((key) => ({ ...key, label: sellerApiKeyLabel(key.prefix), state: sellerApiKeyState(key, access.allowed, now), expiresSoon: expiresSoon(key, now) })),
    journal: journal.map((row) => ({ ...row, keyLabel: sellerApiKeyLabel(row.key.prefix), result: journalResult(row.httpStatus) })),
    lastSyncAt: journal[0]?.createdAt ?? null,
    liveKeys: keys.filter((key) => !key.revokedAt && key.expiresAt.getTime() > now.getTime()).length,
  };
}

/** N1 (stock page and product form): the store has a key that is not revoked and not expired. */
export async function hasLiveSellerApiKey(db: Pick<PrismaClient, "sellerApiKey">, storeId: string, now = new Date()): Promise<boolean> {
  return (await db.sellerApiKey.count({ where: { storeId, revokedAt: null, expiresAt: { gt: now } } })) > 0;
}

/** The seller menu item: while the API is switched on, or while the store has any key (so it can still be revoked). */
export async function sellerApiNavVisible(db: Db, storeId: string): Promise<boolean> {
  try {
    if (await readSellerApiEnabled(db)) return true;
    return (await db.sellerApiKey.count({ where: { storeId } })) > 0;
  } catch {
    return false;
  }
}

export type CreateKeyInput = { name: string; scopes: SellerApiScope[]; stockMode: SellerApiStockMode; months: number };

/** The create form's body -> the input, or null (the form never sends an invalid body; the server still checks). */
export function parseCreateKeyInput(raw: unknown): CreateKeyInput | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 60) return null;
  if (!Array.isArray(body.scopes) || !body.scopes.length || !body.scopes.every(isSellerApiScope)) return null;
  const scopes = [...new Set(body.scopes as SellerApiScope[])];
  if (!(SELLER_API_STOCK_MODES as readonly unknown[]).includes(body.stockMode)) return null;
  if (!(SELLER_API_EXPIRY_MONTHS as readonly unknown[]).includes(body.months)) return null;
  return { name, scopes, stockMode: body.stockMode as SellerApiStockMode, months: body.months as number };
}

type Tx = Prisma.TransactionClient;

export class SellerApiPanelError extends Error {
  constructor(readonly code: "LIMIT" | "NOT_FOUND") { super(code); this.name = "SellerApiPanelError"; }
}

/** Create a key (in the caller's transaction). Returns the full key ONCE. */
export async function createSellerApiKey(tx: Tx, input: CreateKeyInput & { storeId: string; actorUserId: string; pepper: string; now?: Date }) {
  const now = input.now ?? new Date();
  await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${input.storeId} FOR UPDATE`;
  const store = await tx.store.findUnique({ where: { id: input.storeId }, select: { name: true, vendor: { select: { user: { select: { email: true } } } } } });
  if (!store) throw new SellerApiPanelError("NOT_FOUND");
  const live = await tx.sellerApiKey.count({ where: { storeId: input.storeId, revokedAt: null, expiresAt: { gt: now } } });
  if (live >= SELLER_API_MAX_LIVE_KEYS_PER_STORE) throw new SellerApiPanelError("LIMIT");
  const generated = generateSellerApiKey();
  const created = await tx.sellerApiKey.create({ data: {
    storeId: input.storeId, createdByUserId: input.actorUserId, name: input.name, prefix: generated.prefix,
    secretHash: hashSellerApiSecret(generated.secret, input.pepper), scopes: input.scopes, stockMode: input.stockMode,
    expiresAt: sellerApiKeyExpiry(now, input.months),
  }, select: { id: true, prefix: true, expiresAt: true } });
  await tx.auditLog.create({ data: { actorId: input.actorUserId, action: SELLER_API_AUDIT.created, entityType: "SellerApiKey", entityId: created.id,
    metadata: { storeId: input.storeId, prefix: created.prefix, scopes: input.scopes, stockMode: input.stockMode, months: input.months } } });
  await enqueueEmail(tx, { eventKey: `seller-api-key-created:${created.id}`, recipient: store.vendor.user.email, template: "SELLER_API_KEY_CREATED",
    payload: { storeName: store.name, keyName: input.name, keyLabel: sellerApiKeyLabel(created.prefix) } });
  return { id: created.id, prefix: created.prefix, key: generated.key, expiresAt: created.expiresAt };
}

/** Revoke a key of this store (seller or admin). false = it was already revoked (nothing written). */
export async function revokeSellerApiKey(tx: Tx, input: { storeId?: string; keyId: string; actorUserId: string; by: "SELLER" | "ADMIN"; reason?: string; now?: Date }): Promise<boolean> {
  const now = input.now ?? new Date();
  const key = await tx.sellerApiKey.findFirst({ where: { id: input.keyId, ...(input.storeId ? { storeId: input.storeId } : {}) },
    select: { id: true, name: true, prefix: true, storeId: true, store: { select: { name: true, vendor: { select: { user: { select: { email: true } } } } } } } });
  if (!key) throw new SellerApiPanelError("NOT_FOUND");
  const changed = await tx.sellerApiKey.updateMany({ where: { id: key.id, revokedAt: null }, data: { revokedAt: now, revokedByUserId: input.actorUserId, revokeReason: input.reason ?? null } });
  if (changed.count !== 1) return false;
  await tx.auditLog.create({ data: { actorId: input.actorUserId, action: input.by === "ADMIN" ? SELLER_API_AUDIT.revokedByAdmin : SELLER_API_AUDIT.revokedBySeller,
    entityType: "SellerApiKey", entityId: key.id, metadata: { storeId: key.storeId, prefix: key.prefix, ...(input.reason ? { reason: input.reason } : {}) } } });
  await enqueueEmail(tx, { eventKey: `seller-api-key-revoked:${key.id}`, recipient: key.store.vendor.user.email, template: "SELLER_API_KEY_REVOKED",
    payload: { storeName: key.store.name, keyName: key.name, keyLabel: sellerApiKeyLabel(key.prefix) } });
  return true;
}
