/**
 * IMPORT-PHOTOS-2: the owner-approved texts P1-P28 and R1-R12 (2026-12-15), word for word. Pinned by
 * scripts/import-photos-2.test.ts. R13 is SELLER_IMPORT_IMAGE_ERROR in lib/catalog-import-values.ts.
 */
export const PHOTO_BATCH_TEXT = {
  title: "Şəkilləri əlavə et", // P1
  intro: "Bir neçə məhsulun şəkillərini birlikdə yükləyin. Faylın adı məhsulun kodu olmalıdır.", // P2
  example: "Nümunə: KOD.jpg, KOD_2.jpg, KOD (3).jpg", // P3
  limits: "Ən çoxu 300 şəkil: JPG, PNG və ya WebP. Böyük şəkillər avtomatik kiçildilir.", // P4
  choose: "Şəkilləri və ya ZIP faylını seç", // P5
  checking: (done: number, total: number) => `Şəkillər yoxlanılır: ${done} / ${total}`, // P6
  previewTitle: "Yoxlayın: hansı şəkil hansı məhsula", // P7
  nothingYet: "Hələ heç nə saxlanılmayıb.", // P8
  counts: { added: "Əlavə olunacaq", products: "Məhsul", unmatched: "Uyğun gəlmədi" }, // P9
  filters: { matched: "Uyğun gələnlər", unmatched: "Uyğun gəlməyənlər" }, // P10
  hasPhotos: (photos: number) => `İndi ${photos} şəkli var`, // P11
  noPhoto: "Şəkli yoxdur", // P11
  existingTitle: "Artıq şəkli olan məhsullar", // P12
  add: "Yeni şəkilləri sona əlavə et", // P13
  replace: "Köhnə şəkilləri yeniləri ilə əvəz et", // P14
  replaceWarning: (products: number) => `${products} məhsulun indiki şəkilləri yeniləri ilə əvəz olunacaq.`, // P15
  stillWithout: (products: number) => `Şəkilsiz qalacaq məhsullar: ${products}`, // P16
  save: (photos: number) => `${photos} şəkli yadda saxla`, // P17
  confirm: (photos: number, products: number) => `${photos} şəkil ${products} məhsula əlavə olunacaq. Davam edilsin?`, // P18
  confirmYes: "Bəli, yadda saxla", // P19
  back: "Geri", // P19
  cancel: "Ləğv et", // P20
  uploading: (done: number, total: number) => `Yüklənir: ${done} / ${total}. Səhifəni bağlamayın.`, // P21
  done: (photos: number, products: number) => `Hazırdır. ${photos} şəkil ${products} məhsula əlavə olundu.`, // P22
  notAdded: "Əlavə olunmayan şəkillər", // P23
  again: "Yenidən şəkil seç", // P24
  toProducts: "Məhsullarıma bax", // P24
  allHavePhotos: "Bütün məhsulların şəkli var.", // P25
  withoutPhoto: (products: number) => `Şəkli olmayan məhsullar: ${products}`, // P26
  afterImport: "Bu məhsullara şəkil əlavə et", // P27
  audit: "Satıcı məhsullara toplu şəkil əlavə etdi", // P28
} as const;

export const PHOTO_BATCH_REASONS = {
  NOT_FOUND: "Bu kodla məhsul tapılmadı.", // R1
  AMBIGUOUS: "Bu kod iki məhsulda var. Şəkli məhsulun səhifəsində əlavə edin.", // R2
  ARCHIVED: "Məhsul arxivdədir.", // R3
  TOO_MANY: "Bir məhsulda ən çox 12 şəkil ola bilər.", // R4
  DUPLICATE: "Bu şəkil iki dəfə seçilib.", // R5
  HEIC: "Bu HEIC şəklidir. Onu JPG kimi saxlayın.", // R6
  NOT_PHOTO: "Bu fayl JPG, PNG və ya WebP şəkli deyil.", // R7
  BROKEN: "Şəkil açılmadı. Fayl zədəli ola bilər.", // R8
  TOO_BIG: "Şəkil 30 MB-dan böyükdür.", // R9
  CHANGED: "Məhsul dəyişib. Şəklə yenidən baxın.", // R12
} as const;
export type PhotoReason = keyof typeof PHOTO_BATCH_REASONS;

export const PHOTO_BATCH_ERRORS = {
  tooManyFiles: "Ən çoxu 300 şəkil seçin.", // R10
  zip: "ZIP faylı açılmadı. Şəkilləri zədəsiz, şifrəsiz ZIP-ə yığın.", // R11
} as const;

/** Texts that already exist in the seller panel, repeated word for word (the test compares them with their source). */
export const PHOTO_BATCH_EXISTING = {
  failed: "Əməliyyat alınmadı.",
  network: "Bağlantı xətası. Yenidən cəhd edin.",
  noAccess: "Mağazaya giriş icazəsi yoxdur",
  noProducts: "Hələ məhsul yoxdur.",
  previous: "Əvvəlki",
  next: "Növbəti",
} as const;

export const PHOTO_BATCH_AUDIT = "SELLER_PRODUCT_PHOTOS_BATCH";
