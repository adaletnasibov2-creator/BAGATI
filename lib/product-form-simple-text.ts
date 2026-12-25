/**
 * PRODUCT-FORM-SIMPLE-1: owner-approved texts of the "Rəng və ölçü" block (2026-12-16), word for word. Pinned by
 * scripts/product-form-simple-1.test.ts. The title and the link to the older form are V1 and V31 in lib/variants-ux-text.ts,
 * the publish message is Z3 in lib/size-requirement.ts (all three approved anew the same day).
 */
export const PRODUCT_FORM_SIMPLE_TEXT = {
  mainColour: "Məhsulun rəngi",
  /** The sizes of a product without a colour. */
  mainSizes: "Məhsulun ölçüləri",
  /** VARIANTS-FIX-2 T5 (owner, 2026-12-25): on every colour card. */
  colourSizes: "Bu rəngin ölçüləri",
  emptyIsFine: "Rəngi və ya ölçüsü yoxdursa, boş saxlayın.",
  /** VARIANTS-FIX-2 T6 (owner, 2026-12-25). */
  otherColours: "Başqa rəngi də varsa, əlavə edin. Hər rəngin öz ölçülərini seçin.",
  addColour: "+ Başqa rəng əlavə et",
  takeOut: "Bu rəngi çıxar",
} as const;
