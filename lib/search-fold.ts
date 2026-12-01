/**
 * SEARCH-QUALITY-1: Azerbaijani "plain letters" search text.
 *
 * The SAME table is used in two places and a unit test (scripts/search-quality-1.test.ts) pins that they are equal:
 *  - here, on the search word a buyer types (foldSearchText / searchTokens);
 *  - in SQL, function bagati_search_fold() of migration 20261202120000_product_search_text, which fills the columns
 *    Product."searchName" / Product."searchText" through a trigger (the app never writes them).
 *
 * Capitals are listed explicitly, so the result does not depend on the database locale (PostgreSQL lower() may leave
 * "i" + U+0307 for "İ"; the table maps "İ" before lower() runs and removes a stray U+0307). `unaccent` is NOT used: its
 * rules have no entry for "ə" / "Ə" (SEARCH-QUALITY-1 Phase 0, §5.1).
 */

/** [from, to] pairs in SQL translate() order. Pairs with an empty `to` (removed characters) must stay LAST. */
export const SEARCH_FOLD_TABLE: ReadonlyArray<readonly [string, string]> = [
  ["Ə", "e"], // Ə
  ["ə", "e"], // ə
  ["I", "i"], // I
  ["ı", "i"], // ı
  ["İ", "i"], // İ
  ["Ö", "o"], // Ö
  ["ö", "o"], // ö
  ["Ü", "u"], // Ü
  ["ü", "u"], // ü
  ["Ş", "s"], // Ş
  ["ş", "s"], // ş
  ["Ç", "c"], // Ç
  ["ç", "c"], // ç
  ["Ğ", "g"], // Ğ
  ["ğ", "g"], // ğ
  [" ", " "], // no-break space
  ["̇", ""], // combining dot above (what lower("İ") can leave behind)
];

const FOLD_MAP = new Map(SEARCH_FOLD_TABLE.map(([from, to]) => [from, to]));
const COMBINING_DOT = /̇/g;
const SPACES = /\s+/g;

/** Same steps as SQL bagati_search_fold(): NFC -> table -> lower -> spaces collapsed -> trimmed. */
export function foldSearchText(value: string | null | undefined): string {
  if (!value) return "";
  let mapped = "";
  for (const char of value.normalize("NFC")) mapped += FOLD_MAP.get(char) ?? char;
  return mapped.toLowerCase().replace(COMBINING_DOT, "").replace(SPACES, " ").trim();
}

/** Azerbaijani plural / possessive endings removed from a folded, letters-only token (longest first). */
export const SEARCH_SUFFIXES: readonly string[] = ["lerinin", "larinin", "leri", "lari", "ler", "lar", "si", "yi", "i"];
/** A stem keeps at least this many letters. */
export const SEARCH_STEM_MIN_LENGTH = 4;
/** At most this many words of one search are used (the input is already limited to 120 characters). */
export const SEARCH_MAX_TOKENS = 8;

const LETTERS_ONLY = /^\p{L}+$/u;
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const TOKEN_SPLIT = /[^\p{L}\p{N}-]+/u;

/** Removes ONE ending. The stem is a prefix of the token, so stemming can add matches but never lose one. */
export function stemSearchToken(token: string): string {
  if (!LETTERS_ONLY.test(token)) return token;
  for (const suffix of SEARCH_SUFFIXES) {
    if (token.endsWith(suffix) && token.length - suffix.length >= SEARCH_STEM_MIN_LENGTH) return token.slice(0, -suffix.length);
  }
  return token;
}

/**
 * The forms one token may take in the text: itself, and for a word ending in k / q (4+ letters) the form before a
 * vowel ending (köynək -> köynəyi, ayaq -> ayağı: "koynek" | "koyney", "ayaq" | "ayag").
 */
export function searchTokenVariants(token: string): string[] {
  if (token.length >= SEARCH_STEM_MIN_LENGTH && LETTERS_ONLY.test(token)) {
    if (token.endsWith("k")) return [token, `${token.slice(0, -1)}y`];
    if (token.endsWith("q")) return [token, `${token.slice(0, -1)}g`];
  }
  return [token];
}

export type SearchToken = { folded: string; stem: string; variants: string[] };
export type PreparedSearch = {
  /** The folded words joined by one space (no endings removed): "exact name" / "name starts with" use it. */
  folded: string;
  /** The stems joined by one space. */
  stemmed: string;
  tokens: SearchToken[];
};

/**
 * Splits a search into words (anything that is not a letter, digit or "-" separates), folds and stems each one.
 * A word without a letter or digit ("%", "_", "-") is dropped, so "%" alone is no search word at all.
 */
export function searchTokens(raw: string | null | undefined): PreparedSearch {
  const words = foldSearchText(raw).split(TOKEN_SPLIT).filter((word) => HAS_LETTER_OR_DIGIT.test(word)).slice(0, SEARCH_MAX_TOKENS);
  const tokens = words.map((folded) => {
    const stem = stemSearchToken(folded);
    return { folded, stem, variants: searchTokenVariants(stem) };
  });
  return { folded: words.join(" "), stemmed: tokens.map((token) => token.stem).join(" "), tokens };
}

/** LIKE pattern escape (default ESCAPE '\'), same rule as lib/admin-audit-log.ts escapeLikePattern. */
export function escapeSearchLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
