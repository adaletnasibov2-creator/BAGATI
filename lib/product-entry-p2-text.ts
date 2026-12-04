/**
 * PRODUCT-ENTRY-P2: owner-approved texts (PRODUCT-ENTRY-AUDIT-1 Phase 0 ids in the comments; the hidden-row text was
 * approved on 2026-12-04 as "H1"). Pure: used by the import checks, the photo-ZIP reader, the wizard, the publish rules
 * and the seller "undo this import" route. Pinned in scripts/product-entry-p2.test.ts.
 */
export const PRODUCT_ENTRY_P2_TEXT = {
  /** F3: import mode hint (update modes). */
  emptyCellsKeep: "Boş xanalar mövcud məlumatı silmir.",
  /** F5a: photo ZIP, the photos that match no product. */
  unmatchedPhotos: (files: string) => `Uyğun gəlməyən şəkillər: ${files}`,
  /** F5b: photo ZIP, more than 200 photos. */
  tooManyPhotos: "Bir ZIP-də ən çox 200 şəkil ola bilər. Şəkilləri bir neçə ZIP-ə bölün.",
  /** F5c: photo ZIP, another picture format (HEIC etc.). */
  photoFormat: (file: string) => `${file}: bu format qəbul edilmir. JPG, PNG və ya WebP istifadə edin.`,
  /** F5d: photo ZIP, the file name is not a product code. */
  photoName: (file: string) => `${file}: fayl adı məhsul kodu olmalıdır, məsələn K-1.jpg.`,
  /** F5e: photo ZIP, 13th or later photo of one product. */
  photoOrder: (file: string) => `${file}: bir məhsula ən çox 12 şəkil olar.`,
  /** F5f: photo ZIP, a photo over 5 MB. */
  photoSize: (file: string) => `${file}: şəkil 5 MB-dan böyükdür.`,
  /** F6a: seller import history button. */
  undoButton: "Bu idxalın qaralamalarını sil",
  /** F6b: its confirmation. */
  undoConfirm: (count: number) => `${count} qaralama silinəcək. Aktiv və satılmış məhsullara toxunulmur. Davam edilsin?`,
  /** F6c: its result. */
  undoDone: (count: number) => `${count} qaralama silindi.`,
  /** F7: admin import result link. */
  adminDraftsLink: "Mağazanın qaralamalarına bax",
  /** G4a: publish blocker and checklist item. */
  photoRequired: "Ən azı bir şəkil əlavə edin.",
  /** Hidden Excel row (approved 2026-12-04, "H1"): the row is refused. */
  hiddenRow: "Bu sətir Excel-də gizlədilib. Sətri göstərin və ya silin.",
} as const;
