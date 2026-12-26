/**
 * VARIANTS-UX-1 commit 4: what the "Rəng, ölçü və stok" block offers. Pure (no React, no database).
 *  - Size types (one visible at a time, owner D7, D9, D11): letters, shoes, kids by height, one size, no size. The
 *    category chooses the first one; the other types stay one tap away.
 *  - Spelling (owner rule: a saved value is never rewritten): only a value that is being ADDED goes through the SIZE-2
 *    rules (lib/size-values.ts). A saved "2XL" stays "2XL"; it is the same size as the chip XXL (the key of the buyer's
 *    size filter, lib/variant-option-keys.ts), so the chip shows it as chosen and nobody adds it twice.
 */
import { LETTER_SIZE_KEYS, ONE_SIZE_KEY } from "@/lib/catalog-sizes";
import { foldSearchText } from "@/lib/search-fold";
import { compareSizes, sortSizes } from "@/lib/size-order";
import { normaliseColourValue, normaliseSizeValue, ONE_SIZE_VALUE } from "@/lib/size-values";
import { sizeValueKey } from "@/lib/variant-option-keys";
import { suggestedVariantValues } from "@/lib/vendor-variant-suggestions";

export type SizeType = "letters" | "shoes" | "kids" | "one" | "none";
export const SIZE_TYPES: readonly SizeType[] = ["letters", "shoes", "kids", "one", "none"];

const numbers = (first: number, last: number, step = 1) => Array.from({ length: Math.floor((last - first) / step) + 1 }, (_, index) => String(first + index * step));
const LETTERS: readonly string[] = ["XS", "S", "M", "L", "XL", "XXL", "XXXL"];
const SHOES = numbers(35, 46);
const KIDS_SHOES = numbers(20, 35);
const KIDS = numbers(56, 164, 6);

/** The size type a category name asks for (null: the name says nothing about sizes). `kidsShoes`: shoe sizes 20-35. */
export function categorySizeType(categoryName: string): { type: "letters" | "shoes" | "kids"; kidsShoes: boolean } | null {
  const name = foldSearchText(categoryName);
  const kids = /usaq|korpe/.test(name);
  if (/ayaqqabi/.test(name)) return { type: "shoes", kidsShoes: kids };
  if (/geyim|paltar/.test(name)) return { type: kids ? "kids" : "letters", kidsShoes: false };
  return null;
}

export function sizesOfType(type: SizeType, kidsShoes = false): readonly string[] {
  if (type === "letters") return LETTERS;
  if (type === "shoes") return kidsShoes ? KIDS_SHOES : SHOES;
  if (type === "kids") return KIDS;
  return type === "one" ? [ONE_SIZE_VALUE] : [];
}

/** D9: the one-tap ranges (first and last size). */
export function sizeRanges(type: SizeType, kidsShoes = false): ReadonlyArray<readonly [string, string]> {
  if (type === "letters") return [["S", "XL"], ["XS", "XXXL"]];
  if (type === "shoes") return kidsShoes ? [] : [["36", "41"], ["40", "45"]];
  return type === "kids" ? [["92", "116"], ["122", "146"]] : [];
}

const sizeKey = (value: string) => sizeValueKey(value) ?? foldSearchText(value);
export const sameSize = (left: string, right: string) => sizeKey(left) === sizeKey(right);
export const sameColour = (left: string, right: string) => foldSearchText(left) === foldSearchText(right);
/** S before M, 38 before 40, whatever the tap order. The values themselves are not changed. */
export { sortSizes };

export type SizeKind = "letter" | "number" | "one" | "other";
export function sizeKind(value: string): SizeKind {
  const key = sizeKey(value);
  if (LETTER_SIZE_KEYS.includes(key)) return "letter";
  if (key === ONE_SIZE_KEY) return "one";
  return /^\d{1,3}$/.test(key) ? "number" : "other";
}

/** The type that is open for these sizes; without sizes the category decides. VARIANTS-FIX-4: saved numbers open a number row
 *  also in a clothing category (jeans 36, 37, 36.5), so the seller sees them where they belong. */
export function sizeTypeFor(sizes: readonly string[], categoryName: string, requiresSize: boolean): SizeType {
  const category = categorySizeType(categoryName);
  if (!sizes.length) return category?.type ?? (requiresSize ? "letters" : "none");
  const kinds = new Set(sizes.map(sizeKind));
  if (kinds.has("letter")) return "letters";
  if (kinds.has("one")) return kinds.size === 1 ? "one" : "letters";
  if (category && category.type !== "letters") return category.type;
  // "36.5" counts as 36: a half size belongs to the row of its whole number.
  const whole = sizes.map((size) => /^(\d{1,3})(?:[.,]\d{1,2})?$/.exec(sizeKey(size))?.[1]).filter((size) => size !== undefined);
  if (!whole.length) return "letters";
  return whole.every((size) => KIDS.includes(size!)) ? "kids" : "shoes";
}

export type Chip = { /** What the chip shows: the stored spelling when it is chosen. */ label: string; chosen: boolean };
function chips(offered: readonly string[], chosen: readonly string[], same: (left: string, right: string) => boolean): Chip[] {
  const used = new Set<string>();
  const list = offered.map((value) => {
    const stored = chosen.find((item) => same(item, value));
    if (stored !== undefined) used.add(stored);
    return { label: stored ?? value, chosen: stored !== undefined };
  });
  return [...list, ...chosen.filter((value) => !used.has(value)).map((label) => ({ label, chosen: true }))];
}
/** The chips of one size type, plus every chosen size that is not in it (so nothing chosen is ever hidden), in the one size order. */
export const sizeChips = (type: SizeType, chosen: readonly string[], kidsShoes = false) => chips(sizesOfType(type, kidsShoes), chosen, sameSize).sort((left, right) => compareSizes(left.label, right.label));
export const colourChips = (chosen: readonly string[]) => chips(suggestedVariantValues("Rəng"), chosen, sameColour);

export type AddResult =
  | { status: "empty" }
  | { status: "duplicate"; value: string }
  /** A letter next to numbers (or "Tək ölçü" next to anything): asks V25 first, then replaces the chosen sizes (D11). */
  | { status: "otherType"; value: string; known: boolean }
  | { status: "ok"; value: string; known: boolean };

export function addSize(chosen: readonly string[], raw: string): AddResult {
  const { value, known } = normaliseSizeValue(raw);
  if (!value) return { status: "empty" };
  const held = chosen.find((item) => sameSize(item, value));
  if (held !== undefined) return { status: "duplicate", value: held };
  const kind = sizeKind(value), kinds = new Set(chosen.map(sizeKind));
  const clash = kind === "one" ? chosen.length > 0 : kinds.has("one") || (kind === "letter" && kinds.has("number") && !kinds.has("letter")) || (kind === "number" && kinds.has("letter") && !kinds.has("number"));
  return { status: clash ? "otherType" : "ok", value, known };
}

/** VARIANTS-FIX-4: the chosen sizes that stay when `added` is chosen too. Only a real clash (D11) makes them go, never the open row. */
export const sizesKept = (chosen: readonly string[], added: string): readonly string[] => (addSize(chosen, added).status === "otherType" ? [] : chosen);

/** After `added` replaced sizes of another kind: does the open row stay (it offers that size), or does the row follow the size? */
export const rowFits = (open: SizeType, added: string, categoryName: string, requiresSize: boolean): boolean =>
  sizesOfType(open, categorySizeType(categoryName)?.kidsShoes).some((size) => sameSize(size, added)) || open === sizeTypeFor([added], categoryName, requiresSize);

export function addColour(chosen: readonly string[], raw: string): AddResult {
  const value = normaliseColourValue(raw);
  if (!value) return { status: "empty" };
  const held = chosen.find((item) => sameColour(item, value));
  return held !== undefined ? { status: "duplicate", value: held } : { status: "ok", value, known: true };
}

/** The range's sizes that are not chosen yet, added in order. */
export function withRange(chosen: readonly string[], type: SizeType, first: string, last: string, kidsShoes = false): string[] {
  const list = sizesOfType(type, kidsShoes);
  const wanted = list.slice(list.indexOf(first), list.indexOf(last) + 1);
  return [...chosen, ...wanted.filter((value) => !chosen.some((item) => sameSize(item, value)))];
}

/** V26: letter sizes in a shoe category (the category was changed after the sizes were chosen). */
export const wrongForShoes = (sizes: readonly string[], categoryName: string) => categorySizeType(categoryName)?.type === "shoes" && sizes.some((size) => sizeKind(size) === "letter");

// The dots are decoration; the word always stands next to them.
const DOTS: Readonly<Record<string, string>> = {
  Qara: "#1d1d1f", Ağ: "#ffffff", Mavi: "#2563c9", Qırmızı: "#cf2a2a", Yaşıl: "#2d8a4e", Sarı: "#f2c81e",
  Boz: "#8e9499", Qəhvəyi: "#7a4a2b", Bej: "#dcc7a1", Narıncı: "#ef7f1a", Bənövşəyi: "#7a3fb0", Çəhrayı: "#f29bb8",
};
/** The dot colour of a listed colour in any spelling; null for an own colour (the block shows a striped dot). */
export const colourDot = (value: string): string | null => DOTS[normaliseColourValue(value)] ?? null;
