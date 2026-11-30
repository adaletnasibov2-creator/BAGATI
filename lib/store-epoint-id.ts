/**
 * EPOINT-A: the seller's Epoint ID on a store (Store.epointSplitUser), the future `split_user` of an Epoint split
 * payment. Pure functions only (no database, no server imports), shared by the admin route and the admin form.
 *
 * The value is the seller's Epoint public key ("i" + 6-12 digits, e.g. i000000001) or a numeric Epoint user ID
 * (1-12 digits). It is not a secret, but lists, logs and audit rows show it masked; the full value appears only on
 * the admin page of that one store.
 */

/** Owner-approved admin texts (2026-11-30). No other new text belongs to this feature. */
export const STORE_EPOINT_ID_TEXT = {
  label: "Epoint satıcı ID",
  hint: "Satıcının Epoint hesabının açıq açarı. Nümunə: i000000001",
  save: "Yadda saxla",
  clear: "Təmizlə",
  saved: "Epoint ID yadda saxlandı.",
  cleared: "Epoint ID silindi.",
  invalid: "Epoint ID formatı yanlışdır.",
} as const;

const PUBLIC_KEY_PATTERN = /^i\d{6,12}$/;
const USER_ID_PATTERN = /^\d{1,12}$/;

export type EpointSplitUserInput = { ok: true; value: string | null } | { ok: false };

/**
 * Trimmed text; an empty value clears the ID (null). Anything that is not "i" + 6-12 digits or 1-12 digits is refused,
 * never corrected (no case folding, no inner spaces removed).
 */
export function parseEpointSplitUser(raw: unknown): EpointSplitUserInput {
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false };
  const value = raw.trim();
  if (!value) return { ok: true, value: null };
  if (PUBLIC_KEY_PATTERN.test(value) || USER_ID_PATTERN.test(value)) return { ok: true, value };
  return { ok: false };
}

/** For audit rows, logs and lists: the last 3 characters stay, the rest become dots; short values are fully hidden. */
export function maskEpointSplitUser(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 4) return "•".repeat(value.length);
  const prefix = value.startsWith("i") ? "i" : "";
  return `${prefix}${"•".repeat(value.length - prefix.length - 3)}${value.slice(-3)}`;
}

/**
 * True only when the store has a well-formed Epoint ID, so an Epoint split payment could name it as `split_user`.
 * EPOINT-A adds no caller: checkout, orders, payments and delivery do not read it yet.
 */
export function storeCanReceiveOnlinePayment(store: { epointSplitUser?: string | null } | null | undefined): boolean {
  const parsed = parseEpointSplitUser(store?.epointSplitUser ?? null);
  return parsed.ok && parsed.value !== null;
}
