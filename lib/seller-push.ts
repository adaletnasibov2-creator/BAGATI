/**
 * PUSH-1: Web Push notifications for SELLERS ("new order", "new customer message"), also on a locked phone.
 *
 * Everything here is free of the database and of the web-push library: both come in as injected dependencies
 * (lib/seller-push-runtime.ts wires the real ones), so scripts/push-1.test.ts runs on in-memory fakes and never
 * contacts a push service.
 *
 * Subscribe / unsubscribe (app/api/vendor/[storeId]/push/route.ts):
 * - only the store's own seller (requireStoreAccess); signed out 401, anyone else 404; 404 while the feature is OFF;
 * - JSON body capped (JSON_BODY_LIMITS.small), CSRF checked in middleware like every state-changing /api call;
 * - database rate limit per seller account (SELLER_PUSH_RATE_LIMIT);
 * - endpoint: https only, at most 1024 chars, and ONLY on a known browser push service (Google FCM, Apple, Mozilla,
 *   Microsoft WNS). Not "any https": the server POSTs to the endpoint, so an open list would let a seller make the
 *   server call any host (SSRF). Every browser that supports Web Push uses one of these four services;
 * - keys: base64url, p256dh = 65-byte uncompressed P-256 point, auth = 16 bytes; stored AES-GCM encrypted;
 * - the same endpoint again updates its row (a device has one row); at most SELLER_PUSH_MAX_DEVICES per user, the
 *   least recently registered ones are removed.
 *
 * Sending (sendSellerPush): best effort, started AFTER the order / message transaction has committed and never
 * awaited by it (scheduleSellerPush). Every device of the store's owner gets the push; each send is cut off after
 * SELLER_PUSH_TIMEOUT_MS; nothing ever throws. 404/410 from the push service = the device unsubscribed: the row is
 * deleted. Other failures count up; after SELLER_PUSH_MAX_FAILURES in a row the row is deleted.
 * The payload is exactly { title, body, url, tag }: the existing notification title, a fixed sentence and a
 * seller-panel path. No customer name, phone, address, product name or amount (push services see only ciphertext,
 * but the text shows on a locked screen).
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { PushConfig } from "@/lib/push-config";
import { isBase64UrlOfLength, isP256PublicKey } from "@/lib/push-config";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { VENDOR_NOTIFICATION_TITLES } from "@/lib/vendor-notifications";

export const SELLER_PUSH_MAX_DEVICES = 5;
export const SELLER_PUSH_MAX_FAILURES = 5;
export const SELLER_PUSH_TIMEOUT_MS = 5_000;
/** A push the phone could not receive within a day is no longer worth showing. */
export const SELLER_PUSH_TTL_SECONDS = 24 * 60 * 60;
/** Subscribe + unsubscribe calls per seller account (database limiter; the panel re-registers once per tab session). */
export const SELLER_PUSH_RATE_LIMIT = { limit: 30, windowMs: 60 * 60 * 1000 } as const;
export const SELLER_PUSH_ENDPOINT_MAX = 1024;
export const SELLER_PUSH_USER_AGENT_MAX = 160;

/** The only texts a push carries (owner-approved wording; titles are the existing notification / e-mail titles). */
export const SELLER_PUSH_TEXT = {
  orderTitle: VENDOR_NOTIFICATION_TITLES.newOrder,
  orderBody: "Sifarişlər bölməsinə baxın.",
  // The existing MESSAGE_TO_STORE e-mail subject (lib/email-templates.ts): messages have no bell title.
  messageTitle: "Yeni müştəri mesajı",
  messageBody: "Mesajlar bölməsinə baxın.",
} as const;

// ---- Validation -------------------------------------------------------------------------------------------------

const PUSH_HOSTS = new Set(["fcm.googleapis.com"]);
const PUSH_HOST_SUFFIXES = [".push.apple.com", ".push.services.mozilla.com", ".notify.windows.com"];

/** https, default port, no credentials, on a known push service host. */
export function isAllowedPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > SELLER_PUSH_ENDPOINT_MAX) return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

export const pushSubscribeSchema = z.object({
  endpoint: z.string().min(1).max(SELLER_PUSH_ENDPOINT_MAX).refine(isAllowedPushEndpoint),
  keys: z.object({
    p256dh: z.string().max(200).refine(isP256PublicKey),
    auth: z.string().max(100).refine((value) => isBase64UrlOfLength(value, 16)),
  }),
});
export const pushUnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(SELLER_PUSH_ENDPOINT_MAX) });

/** A short, single-line user agent for the device list (never used for decisions). */
export function shortUserAgent(value: string | null | undefined): string | null {
  const clean = (value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, SELLER_PUSH_USER_AGENT_MAX) : null;
}

// ---- Storage (injected) -----------------------------------------------------------------------------------------

export type StoredPushSubscription = { id: string; userId: string; endpoint: string; p256dh: string; auth: string; failureCount: number; updatedAt: Date };
export type PushRepo = {
  /** Insert, or update the row with this endpoint (keys, owner, store, user agent; failureCount back to 0). */
  upsertByEndpoint(input: { endpoint: string; userId: string; storeId: string; p256dh: string; auth: string; userAgent: string | null }): Promise<void>;
  /** This user's rows, most recently registered first. */
  listByUser(userId: string): Promise<StoredPushSubscription[]>;
  deleteByIds(ids: string[]): Promise<void>;
  /** Deletes the row only when it belongs to this user; returns how many rows went. */
  deleteByEndpointForUser(userId: string, endpoint: string): Promise<number>;
  markSuccess(id: string, at: Date): Promise<void>;
  /** failureCount + 1; returns the new count. */
  markFailure(id: string): Promise<number>;
};

/** Saves one device and keeps only the newest SELLER_PUSH_MAX_DEVICES of the user. */
export async function savePushSubscription(
  repo: PushRepo,
  input: { userId: string; storeId: string; endpoint: string; p256dh: string; auth: string; userAgent: string | null },
  encrypt: (value: string) => string,
  max = SELLER_PUSH_MAX_DEVICES,
): Promise<void> {
  await repo.upsertByEndpoint({ ...input, p256dh: encrypt(input.p256dh), auth: encrypt(input.auth) });
  const rows = await repo.listByUser(input.userId);
  const extra = rows.slice(max).map((row) => row.id);
  if (extra.length) await repo.deleteByIds(extra);
}

// ---- Route handler (thin route in app/api/vendor/[storeId]/push/route.ts) ----------------------------------------

export type SellerPushBody = { ok: true; value: unknown } | { ok: false; response: Response };
export type SellerPushRouteDeps = {
  enabled: boolean;
  requireSeller: () => Promise<{ user: { id: string }; storeId: string } | null>;
  signedIn: () => Promise<boolean>;
  allow: (userId: string) => Promise<boolean>;
  readBody: () => Promise<SellerPushBody>;
  userAgent: string | null;
  repo: PushRepo;
  encrypt: (value: string) => string;
};

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function guard(deps: SellerPushRouteDeps): Promise<{ ok: true; userId: string; storeId: string; body: unknown } | { ok: false; response: Response }> {
  if (!deps.enabled) return { ok: false, response: json({ error: "Not found" }, 404) };
  const access = await deps.requireSeller();
  if (!access) return { ok: false, response: (await deps.signedIn()) ? json({ error: "Not found" }, 404) : json({ error: "Authentication required" }, 401) };
  if (!(await deps.allow(access.user.id))) return { ok: false, response: rateLimitedResponse() };
  const body = await deps.readBody();
  if (!body.ok) return body;
  return { ok: true, userId: access.user.id, storeId: access.storeId, body: body.value };
}

/** POST: switch push on for this browser. */
export async function handleSellerPushSubscribe(deps: SellerPushRouteDeps): Promise<Response> {
  const checked = await guard(deps);
  if (!checked.ok) return checked.response;
  const parsed = pushSubscribeSchema.safeParse(checked.body);
  if (!parsed.success) return json({ error: "Invalid subscription", code: "INVALID_SUBSCRIPTION" }, 422);
  try {
    await savePushSubscription(deps.repo, {
      userId: checked.userId, storeId: checked.storeId, endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh, auth: parsed.data.keys.auth, userAgent: shortUserAgent(deps.userAgent),
    }, deps.encrypt);
  } catch {
    return json({ error: "Unavailable", code: "UNAVAILABLE" }, 500);
  }
  return json({ ok: true });
}

/** DELETE: switch push off for this browser (only the caller's own row; unknown endpoint = already off). */
export async function handleSellerPushUnsubscribe(deps: SellerPushRouteDeps): Promise<Response> {
  const checked = await guard(deps);
  if (!checked.ok) return checked.response;
  const parsed = pushUnsubscribeSchema.safeParse(checked.body);
  if (!parsed.success) return json({ error: "Invalid subscription", code: "INVALID_SUBSCRIPTION" }, 422);
  try {
    await deps.repo.deleteByEndpointForUser(checked.userId, parsed.data.endpoint);
  } catch {
    return json({ error: "Unavailable", code: "UNAVAILABLE" }, 500);
  }
  return json({ ok: true });
}

// ---- Messages ---------------------------------------------------------------------------------------------------

export type SellerPushMessage = { title: string; body: string; url: string; tag: string };

const segment = (value: string) => encodeURIComponent(value);

/** New order: the store's orders page; tag = the seller e-mail's event key without the address. */
export function sellerOrderPushMessage(storeId: string, storeOrderId: string): SellerPushMessage {
  return { title: SELLER_PUSH_TEXT.orderTitle, body: SELLER_PUSH_TEXT.orderBody, url: `/vendor/${segment(storeId)}/orders`, tag: `seller-new-order:${storeOrderId}` };
}

/**
 * New customer message: the conversation page; tag = the MESSAGE_TO_STORE e-mail's 15-minute event key, so a second
 * message in the same window replaces the shown notification instead of ringing again.
 */
export function sellerMessagePushMessage(storeId: string, conversationId: string, eventKey: string): SellerPushMessage {
  return { title: SELLER_PUSH_TEXT.messageTitle, body: SELLER_PUSH_TEXT.messageBody, url: `/vendor/${segment(storeId)}/messages/${segment(conversationId)}`, tag: eventKey };
}

/**
 * EPOINT-FIX-1 (G4): a store order's payment arrived. Title "Sifariş ödənildi", body = the in-app notification's body
 * (store name and order number only); one tag per payment, so a repeat could only replace the shown notification.
 */
export function sellerOrderPaidPushMessage(storeId: string, paymentId: string, body: string): SellerPushMessage {
  return { title: VENDOR_NOTIFICATION_TITLES.orderPaid, body: body.slice(0, 300), url: `/vendor/${segment(storeId)}/orders`, tag: `seller-order-paid:${paymentId}` };
}

/** The exact bytes sent (encrypted by web-push): only these four fields. */
export function sellerPushPayload(message: SellerPushMessage): string {
  return JSON.stringify({ title: message.title, body: message.body, url: message.url, tag: message.tag });
}

/** Push-service Topic header (≤ 32 base64url chars): an undelivered push with the same tag is replaced. */
export function sellerPushTopic(tag: string): string {
  return createHash("sha256").update(tag).digest("base64url").slice(0, 32);
}

// ---- Sending ----------------------------------------------------------------------------------------------------

export type PushSendOptions = {
  TTL: number;
  urgency: "high";
  topic: string;
  timeout: number;
  vapidDetails: { subject: string; publicKey: string; privateKey: string };
};
/** web-push's sendNotification shape. A failure is thrown with `statusCode` when the push service answered. */
export type PushSender = (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string, options: PushSendOptions) => Promise<unknown>;

export type SellerPushDeps = {
  config: PushConfig | null;
  repo: PushRepo;
  /** The store owner's user id when that account is an active seller, else null. */
  findOwner: (storeId: string) => Promise<string | null>;
  decrypt: (value: string) => string;
  send: PushSender;
  now?: () => Date;
  timeoutMs?: number;
};
export type SellerPushResult = { sent: number; removed: number; failed: number; skipped?: "OFF" | "NO_OWNER" | "ERROR" };

class PushTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new PushTimeout("PUSH_TIMEOUT")), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const statusOf = (error: unknown) => typeof (error as { statusCode?: unknown })?.statusCode === "number" ? (error as { statusCode: number }).statusCode : null;

/** Sends one message to every device of the store's owner. Never throws; returns counts (no endpoints, no keys). */
export async function sendSellerPush(deps: SellerPushDeps, storeId: string, message: SellerPushMessage): Promise<SellerPushResult> {
  const result: SellerPushResult = { sent: 0, removed: 0, failed: 0 };
  try {
    const config = deps.config;
    if (!config) return { ...result, skipped: "OFF" };
    const userId = await deps.findOwner(storeId);
    if (!userId) return { ...result, skipped: "NO_OWNER" };
    const rows = await deps.repo.listByUser(userId);
    const payload = sellerPushPayload(message);
    const options: PushSendOptions = {
      TTL: SELLER_PUSH_TTL_SECONDS, urgency: "high", topic: sellerPushTopic(message.tag), timeout: deps.timeoutMs ?? SELLER_PUSH_TIMEOUT_MS,
      vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
    };
    await Promise.all(rows.map(async (row) => {
      try {
        let keys: { p256dh: string; auth: string };
        try {
          keys = { p256dh: deps.decrypt(row.p256dh), auth: deps.decrypt(row.auth) };
        } catch {
          // Encryption key changed: this row can never be used again.
          await deps.repo.deleteByIds([row.id]).catch(() => undefined);
          result.removed += 1;
          return;
        }
        try {
          await withTimeout(Promise.resolve().then(() => deps.send({ endpoint: row.endpoint, keys }, payload, options)), deps.timeoutMs ?? SELLER_PUSH_TIMEOUT_MS);
          result.sent += 1;
          await deps.repo.markSuccess(row.id, deps.now?.() ?? new Date()).catch(() => undefined);
        } catch (error) {
          const status = statusOf(error);
          if (status === 404 || status === 410) {
            await deps.repo.deleteByIds([row.id]).catch(() => undefined);
            result.removed += 1;
            return;
          }
          result.failed += 1;
          const failures = await deps.repo.markFailure(row.id).catch(() => 0);
          if (failures >= SELLER_PUSH_MAX_FAILURES) {
            await deps.repo.deleteByIds([row.id]).catch(() => undefined);
            result.removed += 1;
          }
        }
      } catch {
        result.failed += 1;
      }
    }));
  } catch {
    return { ...result, skipped: "ERROR" };
  }
  if (result.failed || result.removed) console.error(JSON.stringify({ event: "seller_push.result", storeId, ...result }));
  return result;
}

/**
 * Starts `run` on a later turn of the event loop and returns at once: the caller (checkout, message send) is never
 * slowed down, and nothing `run` does or throws can reach it.
 */
export function scheduleSellerPush(run: () => Promise<unknown>): void {
  try {
    setImmediate(() => { try { void run().catch(() => undefined); } catch { /* best effort */ } });
  } catch { /* best effort */ }
}
