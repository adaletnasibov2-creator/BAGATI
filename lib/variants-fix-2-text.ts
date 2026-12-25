/**
 * VARIANTS-FIX-2: owner-approved texts T1-T4 (2026-12-25), word for word. Pinned by scripts/variants-fix-2-form.test.ts.
 * T5 and T6 replace older words in lib/product-form-simple-text.ts.
 */
export const VARIANTS_FIX_2_TEXT = {
  /** T1: a colour card without any number. */
  colourWithoutStock: (colour: string) => `${colour}: say yazın və ya bu rəngi çıxarın.`,
  /** T2: other colours have sizes, this one has none. */
  colourWithoutSize: (colour: string) => `${colour} rənginin ölçüsü yoxdur. Ölçü əlavə edin. Ölçüsü yoxdursa, “Tək ölçü” seçin.`,
  /** T3: other options have a colour, this size has none. */
  sizeWithoutColour: (size: string) => `${size} ölçüsünün rəngi yoxdur. Rəng əlavə edin.`,
  /** T4: publishing with no piece to sell. */
  publishWithoutStock: "Stok 0-dır. Yayımlamaq üçün ən azı bir xanaya say yazın.",
} as const;
