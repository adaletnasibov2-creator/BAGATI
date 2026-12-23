/**
 * SMALL-FIXES-2: the owner-approved new texts, word for word (2026-12-23). D1 = the import mode note (item D: an import
 * never changes the stock of an existing product). E1-E9 = the simpler import check and result texts (item E).
 * Pure constants, pinned in scripts/small-fixes-2-d.test.ts and scripts/small-fixes-2-e.test.ts.
 */
export const SMALL_FIXES_2_TEXT = {
  /** D1 */ stockNotChanged: "Mövcud məhsulların stoku idxalla dəyişmir. Stoku dəyişmək üçün “Stok və qiymət yenilə” səhifəsindən istifadə edin.",
  /** E1 */ previewCounts: (created: number, updated: number, failed: number) => `${created} yeni məhsul · ${updated} yenilənəcək · ${failed} xətalı`,
  /** E2 */ failedRows: (failed: number) => `${failed} sətirdə xəta var, bu sətirlər yazılmadı.`,
  /** E3 */ failedRowsHeading: "Xətalı sətirlər (Excel-dəki sətir nömrəsi):",
  /** E4 */ updateNeedsCode: "Yeniləmək üçün məhsul kodu yazın.",
  /** E5 */ noCodeNewProduct: "Məhsul kodu yazılmayıb, yeni məhsul yaradılacaq.",
  /** E6 */ chunkFailed: "Bu hissədəki sətirlərdən birində xəta oldu, ona görə bu hissənin heç bir sətri yazılmadı. Xətanı düzəldin və yenidən yükləyin.",
  /** E7 */ importFailed: "İdxal alınmadı, heç bir məhsul dəyişmədi.",
  /** E8 */ codeUsedElsewhere: "Bu məhsul kodu artıq başqa məhsulda var, heç bir məhsul dəyişmədi.",
  /** E9 */ onlyValidWritten: "Yalnız “Uyğundur” və “Yoxlayın” sətirləri yazılır, “Xətalıdır” sətirləri yazılmır.",
} as const;
