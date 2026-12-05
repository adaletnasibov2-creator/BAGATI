/**
 * VARIANTS-FIX-1: owner-approved texts (2026-12-05, D1, exactly as written). T3 is not used.
 */
export const VARIANTS_FIX_1_TEXT = {
  /** T1: confirmation when the product has saved switched-on variants and the box "fərqli rəngləri və ya ölçüləri" is unticked. */
  untickConfirm: "Bütün rəng və ölçü seçimləri saytdan gizlədiləcək. Köhnə sifarişlər dəyişməyəcək. Məhsul aşağıda yazdığınız stokla satılacaq. Davam edək?",
  /** T2: Anbar label on the stock row of a switched-off variant. */
  variantOff: "Seçim söndürülüb",
  /** T4: audit label of SELLER_PRODUCT_VARIANTS_OFF. */
  sellerVariantsOffAudit: "Satıcı məhsul seçimlərini söndürdü",
} as const;

/** F9: the audit action written when a seller's save switches variants off. */
export const SELLER_PRODUCT_VARIANTS_OFF = "SELLER_PRODUCT_VARIANTS_OFF";

/**
 * T1 is asked only when the product had saved switched-on variants (as loaded) and the form now sends "no variants".
 * Pure, for both the seller and the admin editor (they are the same component).
 */
export function needsUntickConfirm(savedVariants: ReadonlyArray<{ isActive?: boolean | null }>, variantsEnabled: boolean): boolean {
  return !variantsEnabled && savedVariants.some((variant) => variant.isActive !== false);
}
