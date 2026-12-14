/**
 * IMPORT-EASY-1: category texts of a seller's file that the import would refuse, with the closest existing categories.
 * Pure. Whether a text is understood is decided by the import's own rule (resolveImportCategory, unchanged), so the wizard
 * and the import can never disagree. Nothing is applied here and no category is created: the seller chooses.
 */
import { importCategoryPaths } from "@/lib/catalog-import-template";
import { letterDistance, suggestImportCategory } from "@/lib/catalog-import-values";
import { foldHeader } from "@/lib/import-header-aliases";
import { resolveImportCategory, type ImportCategory } from "@/lib/product-import";

/** A few at a time: each text is compared with every category (about 9 ms for a long unknown one). */
export const CATEGORY_MATCH_MAX_TEXTS = 50;
export const CATEGORY_MATCH_MAX_LENGTH = 200;
const MAX_SUGGESTIONS = 3;

export type UnknownCategory = { text: string; suggestions: string[] };

const SMALL_WORDS: readonly string[] = ["ve", "i", "ile", "ucun", "and", "the", "и", "для", "icin", "mehsullari", "mehsullar"];
const wordsOf = (text: string) => foldHeader(text).split(" ").filter((word) => word.length > 1 && !SMALL_WORDS.includes(word));

/** The same word, another ending ("ayaqqabilar" / "ayaqqabi"), or a typing mistake. */
function sameWord(left: string, right: string): boolean {
  if (left === right) return true;
  const short = Math.min(left.length, right.length);
  if (short >= 4 && (left.startsWith(right) || right.startsWith(left))) return true;
  const allowed = short >= 8 ? 2 : 1;
  return short >= 5 && Math.abs(left.length - right.length) <= allowed && letterDistance(left, right) <= allowed;
}

/** The categories a seller can choose, with their words (once per request, not per text). */
export type CategoryChoice = { path: string; own: string[]; parent: string[] };
export function categoryChoices(categories: readonly ImportCategory[]): CategoryChoice[] {
  return importCategoryPaths(categories.map((item) => ({ id: item.id, name: item.name, parentId: item.parentId ?? null })))
    .filter((path) => resolveImportCategory(categories, path).category)
    .map((path) => { const parts = path.split(" > "); return { path, own: wordsOf(parts.at(-1)!), parent: parts.length > 1 ? wordsOf(parts[0]) : [] }; });
}

/** At most three categories, best first; only those with every word of the category's own name in the text. */
export function closestCategories(categories: readonly ImportCategory[], text: string, paths: readonly CategoryChoice[]): string[] {
  const wanted = wordsOf(text);
  const scored = paths.map(({ path, own, parent }) => {
    if (!own.length || !own.every((word) => wanted.some((other) => sameWord(word, other)))) return { path, score: 0 };
    const parentFits = parent.filter((word) => wanted.some((other) => sameWord(word, other))).length;
    const extra = wanted.filter((word) => ![...own, ...parent].some((other) => sameWord(word, other))).length;
    return { path, score: 10 + own.length * 3 + parentFits * 3 - extra };
  }).filter((item) => item.score > 0).sort((left, right) => right.score - left.score);
  const best = scored.filter((item) => item.score === scored[0].score).map((item) => item.path);
  const typo = suggestImportCategory(categories, text);
  // A sure word match first; otherwise the import's own "Bəlkə: ..." suggestion.
  return (best.length ? best : typo && paths.some((item) => item.path === typo) ? [typo] : []).slice(0, MAX_SUGGESTIONS);
}

/** The texts the import would refuse, in the given order. Recognised ones are left out. */
export function unknownCategories(categories: readonly ImportCategory[], texts: readonly string[]): UnknownCategory[] {
  const paths = categoryChoices(categories);
  return texts.filter((text) => text.trim() && !resolveImportCategory(categories, text).category).map((text) => ({ text, suggestions: closestCategories(categories, text, paths) }));
}
