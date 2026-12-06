/**
 * SIZE-2 S8-1: the size / colour key of a variant, as the database stores it in ProductVariant."sizeKey" / "colourKey"
 * (trigger of migration 20261206120000_variant_size_colour_keys; the app never writes the columns). The catalog filter
 * compares these keys, so it does not matter how a seller wrote the size ("XL", "xl") or the Azerbaijani letters.
 *
 * The same rules live in SQL (bagati_variant_option_key and the two functions on top of it). scripts/size-2-s8-1.test.ts
 * pins the names, the aliases and the length limit of the two sides to each other. Pure (no database, no React).
 */
import { foldSearchText } from "@/lib/search-fold";

/** Folded option names, first match wins (lib/variant-matrix.ts isSizeKey / isColourKey). */
export const SIZE_OPTION_NAMES: readonly string[] = ["olcu", "size", "ayaqqabi olcusu"];
export const COLOUR_OPTION_NAMES: readonly string[] = ["reng", "color", "colour"];
/** D3: two spellings of one size share a key (as lib/size-values.ts does for imported values). */
export const SIZE_KEY_ALIASES: Readonly<Record<string, string>> = { "2xl": "xxl", "3xl": "xxxl", "one size": "tek olcu" };
/** Longer values have no key (they are no size, and an index entry is limited). */
export const VARIANT_KEY_MAX_LENGTH = 40;

function optionKey(options: unknown, names: readonly string[]): string | null {
  if (!options || typeof options !== "object" || Array.isArray(options)) return null;
  const found = Object.entries(options as Record<string, unknown>)
    .filter(([, value]) => typeof value === "string" || typeof value === "number")
    .map(([key, value]) => ({ key, rank: names.indexOf(foldSearchText(key)), folded: foldSearchText(String(value)) }))
    .filter((entry) => entry.rank >= 0 && entry.folded && [...entry.folded].length <= VARIANT_KEY_MAX_LENGTH)
    .sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : 1));
  return found[0]?.folded ?? null;
}

/** The key of one size value ("2XL" -> "xxl"); null when it has none. */
export function sizeValueKey(value: unknown): string | null {
  return variantSizeKey({ size: value });
}

export function variantSizeKey(options: unknown): string | null {
  const key = optionKey(options, SIZE_OPTION_NAMES);
  return key === null ? null : Object.hasOwn(SIZE_KEY_ALIASES, key) ? SIZE_KEY_ALIASES[key] : key;
}

export function variantColourKey(options: unknown): string | null {
  return optionKey(options, COLOUR_OPTION_NAMES);
}
