/**
 * VARIANTS-FIX-3 C: the ONE order of sizes, for every page, form and file. Pure (no React, no database).
 *
 *  XXS, XS, S, M, L, XL, XXL (2XL), XXXL (3XL), 4XL ... ; then numbers ascending (36, 36.5, 37; "42-44" and "98 sm" by
 *  their first number); then "Tək ölçü" / "One size"; then other words in the order they came; an empty size last.
 *
 * Only the ORDER is decided here: a saved size is never rewritten. Cyrillic letters that look like Latin ones ("ХL", "М")
 * are read as Latin for the order only.
 */
import { foldSearchText } from "@/lib/search-fold";
import { isSizeKey } from "@/lib/variant-matrix";

const CYRILLIC = "асекмохтѕ", LATIN = "acekmoxts";
const LETTER = "(?:\\d{1,2}x[sl]|x*s|m|x*l)";
const LETTERS = new RegExp(`^(${LETTER})(?:\\s?[-–/]\\s?(${LETTER}))?$`);
const NUMBERS = /^(\d{1,4}(?:[.,]\d{1,2})?)(?:\s?[-–/]\s?(\d{1,4}(?:[.,]\d{1,2})?))?(?![\d.,])/;
const ONE_SIZE: readonly string[] = ["tek olcu", "one size"];

/** S = -1, XS = -2, XXS = -3; M = 0; L = 1, XL = 2, 2XL = XXL = 3, 4XL = 5. */
function letterRank(text: string): number {
  if (text === "m") return 0;
  const count = /^\d/.test(text) ? Number.parseInt(text, 10) : text.length - 1;
  return text.endsWith("s") ? -1 - count : 1 + count;
}

const number = (text: string) => Number(text.replace(",", "."));

/** [group, first, second]: compared from left to right. */
function sizeRank(value: string): [number, number, number] {
  const text = [...foldSearchText(value)].map((char) => { const at = CYRILLIC.indexOf(char); return at < 0 ? char : LATIN[at]; }).join("");
  if (!text) return [4, 0, 0];
  const letters = LETTERS.exec(text);
  // "S/M" stands between S and M.
  if (letters) return [0, letterRank(letters[1]), letters[2] ? 1 + letterRank(letters[2]) + 100 : 0];
  if (ONE_SIZE.includes(text)) return [2, 0, 0];
  const numbers = NUMBERS.exec(text);
  if (numbers) return [1, number(numbers[1]), numbers[2] ? number(numbers[2]) : 0];
  return [3, 0, 0];
}

/** 0 for two sizes without an order between them (unknown words): a stable sort keeps their order. */
export function compareSizes(left: string, right: string): number {
  const a = sizeRank(left), b = sizeRank(right);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export const sortSizes = (values: readonly string[]): string[] => [...values].sort(compareSizes);

/**
 * The options (variants) of ONE product with their sizes in order. The other options keep their places: colours stay in the
 * order they came, each colour's sizes are sorted.
 */
export function sortBySize<T>(rows: readonly T[], optionsOf: (row: T) => unknown): T[] {
  const groups = new Map<string, number>();
  return rows.map((row) => {
    const options = optionsOf(row);
    const entries = options && typeof options === "object" && !Array.isArray(options) ? Object.entries(options as Record<string, unknown>) : [];
    const rest = JSON.stringify(entries.filter(([key]) => !isSizeKey(key)).map(([key, value]) => [key, String(value ?? "").trim()]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    if (!groups.has(rest)) groups.set(rest, groups.size);
    return { row, group: groups.get(rest)!, size: String(entries.find(([key]) => isSizeKey(key))?.[1] ?? "") };
  }).sort((a, b) => a.group - b.group || compareSizes(a.size, b.size)).map((entry) => entry.row);
}
