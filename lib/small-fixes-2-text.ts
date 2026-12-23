/**
 * SMALL-FIXES-2: the owner-approved new texts, word for word (2026-12-23). D1 = the import mode note (item D: an import
 * never changes the stock of an existing product). E1-E9 = the simpler import check and result texts (item E).
 * Pure constants, pinned in scripts/small-fixes-2-d.test.ts and scripts/small-fixes-2-e.test.ts.
 */
export const SMALL_FIXES_2_TEXT = {
  /** D1 */ stockNotChanged: "Mövcud məhsulların stoku idxalla dəyişmir. Stoku dəyişmək üçün “Stok və qiymət yenilə” səhifəsindən istifadə edin.",
} as const;
