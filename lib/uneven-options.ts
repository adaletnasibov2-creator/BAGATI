/**
 * VARIANTS-FIX-2 (owner decision 2026-12-25): the options of one product go together. When one colour has sizes, every colour
 * needs a size ("Tək ölçü" counts); when one size has a colour, every size needs a colour. One rule for the forms, the save and
 * the publish checks (the import has its own, older check: lib/product-import.ts). Pure. Switched-off options are not checked.
 */
import { isColourKey, isSizeKey, optionRecord } from "@/lib/variant-matrix";
import { VARIANTS_FIX_2_TEXT } from "@/lib/variants-fix-2-text";

export function unevenOptionErrors(variants: readonly { options?: unknown; isActive?: boolean | null }[]): string[] {
  const rows = variants.filter((variant) => variant.isActive !== false).map((variant) => {
    const entries = Object.entries(optionRecord(variant.options)), value = (is: (key: string) => boolean) => entries.find(([key]) => is(key))?.[1] ?? null;
    return { colour: value(isColourKey), size: value(isSizeKey) };
  });
  const anyColour = rows.some((row) => row.colour !== null), anySize = rows.some((row) => row.size !== null);
  return [...new Set(rows.flatMap(({ colour, size }) => {
    if (colour !== null && size === null && anySize) return [VARIANTS_FIX_2_TEXT.colourWithoutSize(colour)];
    return size !== null && colour === null && anyColour ? [VARIANTS_FIX_2_TEXT.sizeWithoutColour(size)] : [];
  }))];
}
