/**
 * STORE-FRONT-1 commit 9: the store's own conditions ("Mağaza şərtləri"), written by the seller in the store profile
 * and shown as plain text at the bottom of the public store page. Owner-approved texts below (pinned by
 * scripts/store-front-1.test.ts). Information only: the site's own order, refund and delivery rules never read them.
 */

export const STORE_POLICY_MAX = 1000;

export const STORE_POLICY_TEXT = {
  /** Public section title. */
  sectionTitle: "Mağaza şərtləri",
  /** Public sub-block titles. */
  returnPolicyTitle: "Qaytarılma və dəyişdirilmə",
  deliveryNoteTitle: "Çatdırılma",
  /** Small note under the public section. */
  note: "Bu şərtləri mağaza özü müəyyən edir.",
  /** Seller editor labels and hints. */
  returnPolicyLabel: "Qaytarılma və dəyişdirilmə şərtləri",
  returnPolicyHint: "Alıcılar bunu mağaza səhifəsinin aşağısında görəcək. Məsələn: məhsulu qəbzlə birlikdə mağazaya gətirin.",
  deliveryNoteLabel: "Çatdırılma haqqında qeyd",
  deliveryNoteHint: "Məsələn: Bakı daxilində çatdırılma 1-2 gün çəkir.",
  /** Character counter under each field. */
  counter: (count: number) => `${count} / ${STORE_POLICY_MAX}`,
  /** Error when a text is longer than the limit. */
  tooLong: "Mətn 1000 simvoldan uzun ola bilməz.",
} as const;

export const STORE_POLICY_FIELDS = ["returnPolicy", "deliveryNote"] as const;
export type StorePolicyField = (typeof STORE_POLICY_FIELDS)[number];

// C0 controls except "\n", DEL and C1. The two Unicode line/paragraph separators (U+2028, U+2029) and the no-break
// space (U+00A0) are built from their code numbers: written as escapes, the editing tool turns them into raw characters.
const CONTROL_CHARACTERS = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g;
const UNICODE_LINE_SEPARATORS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, "g");
const LINE_END_SPACES = new RegExp(`[ ${String.fromCharCode(0xa0)}]+$`, "gm");

/**
 * Plain text as it is saved and shown: "\r\n" and "\r" become "\n", a tab becomes a space, every other control
 * character (C0, DEL, C1, and the Unicode line/paragraph separators) is removed, spaces at line ends are dropped and
 * the whole text is trimmed. Line breaks are kept.
 */
export function cleanStorePolicyText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(CONTROL_CHARACTERS, "")
    .replace(UNICODE_LINE_SEPARATORS, "")
    .replace(LINE_END_SPACES, "")
    .trim();
}

/** Characters as PostgreSQL VARCHAR counts them (code points, so an emoji is one). */
export function storePolicyLength(value: string): number {
  return [...value].length;
}

export type StorePolicyResult = { ok: true; value: string | null } | { ok: false; error: string };

/** Save-time check: empty -> null (the block disappears); over 1000 characters after cleaning -> the approved error. */
export function normalizeStorePolicyText(input: unknown): StorePolicyResult {
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input !== "string") return { ok: false, error: STORE_POLICY_TEXT.tooLong };
  const text = cleanStorePolicyText(input);
  if (!text) return { ok: true, value: null };
  return storePolicyLength(text) <= STORE_POLICY_MAX ? { ok: true, value: text } : { ok: false, error: STORE_POLICY_TEXT.tooLong };
}

/** A stored value as the public page shows it (cleaned again; empty or unreadable -> null, so nothing is shown). */
export function publicStorePolicyText(stored: string | null | undefined): string | null {
  const result = normalizeStorePolicyText(stored);
  return result.ok ? result.value : null;
}
