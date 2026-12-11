/**
 * SELLER-API-1: the per-store API key of a store's own system (e.g. 1C). Pure: no database, no request.
 *
 * Key text: `bgt_live_<prefix>_<secret>`
 *  - prefix: 10 random base62 characters, stored as is (unique), used to find the key and shown in the panels;
 *  - secret: 32 random base62 characters (~190 bits), never stored. The database keeps only
 *    HMAC-SHA256(pepper, "BAGATI_SELLER_API_KEY_V1:" + secret) as hex. The pepper is the server-only setting
 *    BAGATI_SELLER_API_KEY_PEPPER (at least 32 characters); without it the API is off.
 * The key is sent only as `Authorization: Bearer <key>`; a key in the address (query string) is refused.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SELLER_API_KEY_START = "bgt_live_";
export const SELLER_API_PREFIX_LENGTH = 10;
export const SELLER_API_SECRET_LENGTH = 32;
export const SELLER_API_PEPPER_MIN_LENGTH = 32;
const HASH_DOMAIN = "BAGATI_SELLER_API_KEY_V1:";
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const KEY_PATTERN = new RegExp(`^${SELLER_API_KEY_START}([0-9A-Za-z]{${SELLER_API_PREFIX_LENGTH}})_([0-9A-Za-z]{${SELLER_API_SECRET_LENGTH}})$`);

/** Phase-1 permissions a key may carry (the database check also allows the phase-2 names; the app does not). */
export const SELLER_API_SCOPES = ["catalog:read", "stock:write", "price:write", "orders:read"] as const;
export type SellerApiScope = (typeof SELLER_API_SCOPES)[number];

/** ON_HAND: the site subtracts open orders from the count. AVAILABLE: the count is saved as sent. */
export const SELLER_API_STOCK_MODES = ["ON_HAND", "AVAILABLE"] as const;
export type SellerApiStockMode = (typeof SELLER_API_STOCK_MODES)[number];

/** Owner decision (T7 as approved): 3, 6 or 12 months; 12 by default. There is no key without an end date. */
export const SELLER_API_EXPIRY_MONTHS = [3, 6, 12] as const;
export const SELLER_API_DEFAULT_EXPIRY_MONTHS = 12;
/** At most this many live (not revoked, not expired) keys per store. */
export const SELLER_API_MAX_LIVE_KEYS_PER_STORE = 5;

/** `count` random base62 characters (rejection sampling: every character equally likely). */
export function randomBase62(count: number, random: (size: number) => Buffer = randomBytes): string {
  let out = "";
  while (out.length < count) {
    for (const byte of random(count * 2)) {
      if (byte >= 248) continue; // 248 = 62 * 4: keeps the distribution uniform
      out += BASE62[byte % 62];
      if (out.length === count) break;
    }
  }
  return out;
}

export function generateSellerApiKey(random: (size: number) => Buffer = randomBytes): { key: string; prefix: string; secret: string } {
  const prefix = randomBase62(SELLER_API_PREFIX_LENGTH, random);
  const secret = randomBase62(SELLER_API_SECRET_LENGTH, random);
  return { key: `${SELLER_API_KEY_START}${prefix}_${secret}`, prefix, secret };
}

export function parseSellerApiKey(value: unknown): { prefix: string; secret: string } | null {
  if (typeof value !== "string") return null;
  const match = KEY_PATTERN.exec(value);
  return match ? { prefix: match[1], secret: match[2] } : null;
}

/** The pepper, or null (API off) when it is missing or shorter than SELLER_API_PEPPER_MIN_LENGTH. */
export function sellerApiPepper(env: Record<string, string | undefined> = process.env): string | null {
  const value = env.BAGATI_SELLER_API_KEY_PEPPER;
  return value && value.length >= SELLER_API_PEPPER_MIN_LENGTH ? value : null;
}

export function hashSellerApiSecret(secret: string, pepper: string): string {
  return createHmac("sha256", pepper).update(`${HASH_DOMAIN}${secret}`).digest("hex");
}

/** Constant-time comparison of the secret's hash with the stored one. */
export function verifySellerApiSecret(secret: string, storedHash: string, pepper: string): boolean {
  const actual = Buffer.from(hashSellerApiSecret(secret, pepper), "hex");
  const expected = Buffer.from(/^[0-9a-f]{64}$/.test(storedHash) ? storedHash : "", "hex");
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

/** The key from `Authorization: Bearer <key>` (scheme case-insensitive), or null. */
export function bearerToken(header: string | null | undefined): string | null {
  const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header ?? "");
  return match ? match[1] : null;
}

const KEY_QUERY_NAMES: readonly string[] = ["key", "apikey", "api_key", "api-key", "token", "access_token", "authorization"];

/** True when the address carries something that looks like a key (it would end up in proxy and browser logs). */
export function keyInUrl(searchParams: URLSearchParams): boolean {
  for (const [name, value] of searchParams) {
    if (KEY_QUERY_NAMES.includes(name.toLowerCase())) return true;
    if (value.includes(SELLER_API_KEY_START)) return true;
  }
  return false;
}

/** How a key is named where the secret must not appear: panels, logs, the stock history (T12). */
export function sellerApiKeyLabel(prefix: string): string {
  return `${SELLER_API_KEY_START}${prefix}_…`;
}

/** Stock history reason of an API change (approved text T12: "Satıcı API (açar {prefix})"). */
export function sellerApiStockReason(prefix: string): string {
  return `Satıcı API (açar ${prefix})`;
}

export function isSellerApiScope(value: unknown): value is SellerApiScope {
  return typeof value === "string" && (SELLER_API_SCOPES as readonly string[]).includes(value);
}

/** Expiry `months` calendar months after `from` (UTC); only 3, 6 or 12. */
export function sellerApiKeyExpiry(from: Date, months: number): Date {
  if (!(SELLER_API_EXPIRY_MONTHS as readonly number[]).includes(months)) throw new RangeError("SELLER_API_EXPIRY_INVALID");
  const end = new Date(from.getTime());
  end.setUTCMonth(end.getUTCMonth() + months);
  return end;
}
