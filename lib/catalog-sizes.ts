/**
 * SIZE-2 S8-2: the ?size= values of the product list. Pure (no database, no React).
 *
 * A value is the size key the database stores (lib/variant-option-keys.ts): "xl", "38", "tek olcu". Several sizes are
 * several parameters (?size=m&size=xl) and mean "M or XL". Any spelling is accepted and normalised (?size=2XL -> xxl);
 * values that cannot be a key are ignored, like a wrong price.
 *
 * Offered to buyers (owner decision D8 and the Phase 0 design): letter sizes, whole numbers 1-999 and the one-size value.
 * Free texts of sellers ("42-44", "S/M") are not offered; their products are in the list without the filter.
 */
import { ONE_SIZE_VALUE } from "@/lib/size-values";
import { sizeValueKey } from "@/lib/variant-option-keys";

export const CATALOG_SIZE_MAX_VALUES = 10;
export const CATALOG_SIZE_MAX_LENGTH = 20;
/** Parameters looked at: more than that in one URL is not a person choosing sizes. */
const MAX_PARAMETERS = 50;
const KEY_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} .,/+-]*$/u;

/** Letter sizes from small to large. */
export const LETTER_SIZE_KEYS: readonly string[] = ["xs", "s", "m", "l", "xl", "xxl", "xxxl"];
export const ONE_SIZE_KEY = "tek olcu";
export const MAX_NUMBER_SIZE = 999;
const NUMBER_PATTERN = /^[1-9]\d{0,2}$/;

export function isOfferedSizeKey(key: string): boolean {
  return LETTER_SIZE_KEYS.includes(key) || key === ONE_SIZE_KEY || NUMBER_PATTERN.test(key);
}

/** XS ... XXXL, then numbers ascending, then the one-size value, then anything else by its letters. */
export function compareSizeKeys(left: string, right: string): number {
  const rank = (key: string): [number, number] => {
    const letter = LETTER_SIZE_KEYS.indexOf(key);
    if (letter >= 0) return [0, letter];
    if (NUMBER_PATTERN.test(key)) return [1, Number(key)];
    return key === ONE_SIZE_KEY ? [2, 0] : [3, 0];
  };
  const [a, b] = [rank(left), rank(right)];
  return a[0] - b[0] || a[1] - b[1] || (left < right ? -1 : left > right ? 1 : 0);
}

/** What the buyer reads: "xl" -> "XL", "tek olcu" -> "Tək ölçü", "38" -> "38". */
export function sizeKeyLabel(key: string): string {
  if (LETTER_SIZE_KEYS.includes(key)) return key.toUpperCase();
  return key === ONE_SIZE_KEY ? ONE_SIZE_VALUE : key;
}

/** The valid size keys of a URL, without repeats, at most 10, always in the same order (one URL per choice). */
export function parseCatalogSizes(value: string | readonly string[] | undefined | null): string[] {
  const raw = value === undefined || value === null ? [] : typeof value === "string" ? [value] : value.slice(0, MAX_PARAMETERS);
  const keys: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length > CATALOG_SIZE_MAX_LENGTH * 2) continue;
    const key = sizeValueKey(item);
    if (!key || key.length > CATALOG_SIZE_MAX_LENGTH || !KEY_PATTERN.test(key) || keys.includes(key)) continue;
    keys.push(key);
    if (keys.length === CATALOG_SIZE_MAX_VALUES) break;
  }
  return keys.sort(compareSizeKeys);
}

/**
 * The sizes to search for: undefined = no size filter (nothing chosen, or the category has none, D9); otherwise the
 * chosen sizes the category really offers. An empty list means "no product can match", and no query is needed.
 */
export function sizesToSearch(chosen: readonly string[], offered: readonly string[] | null): string[] | undefined {
  if (!chosen.length || !offered) return undefined;
  return chosen.filter((key) => offered.includes(key));
}
