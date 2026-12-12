/**
 * FIRST-DAY-1: the owner-approved texts D1-D8 (release-output/seller-ease-audit-1.md, "Part 2" table), word for word.
 * Pinned by scripts/first-day-1-text.test.ts. Plain strings without imports, so server and browser code can share them.
 */
export const FIRST_DAY_TEXT = {
  /** D1: link in the store approval e-mail. */
  openPanel: "Satıcı panelini aç",
  /** D2: line of the store approval e-mail when the store opened with the admin's free grant. */
  openedFree: "Mağazanız ödənişsiz satış ilə açıldı.",
  /** D3: checklist tags and title. */
  required: "Məcburi",
  optional: "İstəyə bağlı",
  neededForReview: "Yoxlamaya göndərmək üçün lazım olanlar",
  /** D4: title over the points only the administrator can finish. */
  adminChecks: "Administrator yoxlayır",
  /** D5: product checklist before the store is approved. */
  productReady: "Məhsul hazırdır. Mağaza təsdiqləndikdən sonra yayımlana bilər.",
  /** D6: drafts go live at approval. */
  draftsGoLive: "Mağaza təsdiqlənəndə yayıma hazır qaralamalar avtomatik yayımlanacaq.",
  /** D7: bulk import before approval. */
  importLater: "Toplu idxal mağaza təsdiqləndikdən sonra açılır.",
  /** D8: empty catalogue. */
  firstProduct: "İlk məhsulunuzu 3 addımda əlavə edin: şəkil, qiymət, kateqoriya.",
  addProduct: "Məhsul əlavə et",
} as const;
