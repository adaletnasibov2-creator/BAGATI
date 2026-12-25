/** VARIANTS-FIX-3: owner-approved texts N1-N3 (2026-12-25), word for word. Pinned by scripts/variants-fix-3-look.test.ts. */
export const VARIANTS_FIX_3_TEXT = {
  /** N1: title of an option group with a choice ("Rəng: Qara"); the value stands behind it in bold. */
  chosen: (axis: string) => `${axis}:`,
  /** N2: title of a group without a choice, and the hint beside the quantity and in the phone bar. */
  choose: (axis: string) => `${axis} seçin`,
  /** N3: the mark on the first card of the product form. */
  mainProduct: "Əsas məhsul",
} as const;
