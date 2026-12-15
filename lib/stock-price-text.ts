/**
 * STOCK-PRICE-EXCEL-1: every visible text of "Stok və qiymət yenilə", word for word as the owner approved them on
 * 2026-12-14 (A1-A28, B1-B24, C1-C21), and the reason of a refused or skipped row. Pinned by
 * scripts/stock-price-excel-1.test.ts. The existing texts reused here keep their own source. Pure (no React, no database).
 * SMALL-FOLLOWUPS-1: the owner approved a new C8 on 2026-12-15.
 */
import { IMPORT_MERGED_CELL_ERROR, IMPORT_PRICE_FORMAT_ERROR, IMPORT_STOCK_FORMAT_ERROR, importExcelDateError } from "@/lib/catalog-import-values";
import { VARIANTS_FIX_1_TEXT } from "@/lib/variants-fix-text";

export const STOCK_PRICE_TEXT = {
  title: "Stok və qiymət yenilə", // A1
  intro: "Məhsullarınızın stokunu və qiymətini Excel və ya CSV faylı ilə yeniləyin. Yeni məhsul yaranmır, heç nə silinmir.", // A2
  step1: "1. Siyahını endirin", // A3
  step1Help: "Faylda arxivdəkilərdən başqa bütün məhsullarınız olacaq.", // A4
  downloadExcel: "Excel faylını endir", // A5
  downloadCsv: "CSV faylını endir",
  step2: "2. Stoku və qiyməti dəyişin", // A6
  emptyCell: "Boş xana heç nəyi dəyişmir. Stok üçün 0 yazsanız, məhsul stokda olmayacaq.", // A7
  stockMeaning: "Anbar qalığı indi satmağa hazır olan saydır.", // A8
  removeDiscount: "Endirimi silmək üçün endirim xanasına 0 yazın.", // A9
  keepId: "“BAGATI ID” sütununu dəyişməyin.", // A10
  step3: "3. Hazır faylı seçin", // A11
  ownFile: "Öz proqramınızın faylı da olar: məhsul kodu və dəyişən sütunlar kifayətdir. Ən çoxu 10 MB və 15 000 sətir.", // A12
  chooseFile: "Fayl seç", // A13
  columnsTitle: "Sütunları yoxlayın", // A14
  fields: { code: "Məhsul kodu", price: "Qiymət", discount: "Endirimli qiymət", stock: "Anbar qalığı" }, // A15
  noColumn: "Bu sütun yoxdur", // A16
  continue: "Davam et", // A17, C5
  otherFile: "Başqa fayl seç", // A17
  checking: (done: number, total: number) => `Fayl yoxlanılır: ${done} / ${total}. Səhifəni bağlamayın.`, // A18
  noCodeColumn: "Faylda məhsul kodu sütunu tapılmadı.", // A19
  noValueColumn: "Faylda qiymət, endirimli qiymət və ya anbar qalığı sütunu tapılmadı.", // A20
  macroFile: "Makrolu Excel faylı qəbul edilmir. Faylı “.xlsx” formatında saxlayın.", // A21
  wrongType: "Yalnız Excel (.xlsx) və CSV faylı qəbul edilir.", // A22
  tooManyRows: "Faylda 15 000-dən çox sətir var. Faylı hissələrə bölün.", // A23
  noRows: "Faylda məhsul sətri yoxdur.", // A24
  listTooBig: "Siyahı Excel üçün çox böyükdür. CSV faylını endirin.", // A25
  openBatch: "Yarımçıq yeniləmə var. Əvvəlcə onu bitirin və ya dayandırın.", // A26
  batchOver: "Bu yeniləmə artıq bitib. Səhifəni yeniləyin.", // A27
  noProducts: "Hələ məhsul yoxdur.", // A28

  previewTitle: "Yoxlayın: nə dəyişəcək", // B1
  nothingYet: "Hələ heç nə dəyişməyib.", // B2
  counts: { change: "Dəyişəcək", unchanged: "Eyni qalır", notFound: "Tapılmadı", refused: "Qəbul edilmədi" }, // B3
  filters: { changes: "Dəyişənlər", problems: "Problemlilər" }, // B4
  columns: { row: "Sətir", code: "Kod", product: "Məhsul", price: "Qiymət", discount: "Endirim", stock: "Stok", reason: "Səbəb" }, // B5
  openOrders: (units: number) => `Açıq sifarişlərdə: ${units}`, // B6
  noChanges: "Faylda yeni dəyişiklik yoxdur.", // B7
  apply: (rows: number) => `Dəyişiklikləri tətbiq et (${rows})`, // B8
  applyConfirm: (rows: number) => `${rows} sətir dəyişəcək. Davam edilsin?`, // B9
  applyYes: "Bəli, tətbiq et", // B10
  back: "Geri", // B10, C9
  cancel: "Ləğv et", // B11

  applying: (done: number, total: number) => `Tətbiq edilir: ${done} / ${total}. Səhifəni bağlamayın.`, // C1
  applied: (changed: number, untouched: number) => `Hazırdır. Dəyişdi: ${changed}. Toxunulmadı: ${untouched}.`, // C2
  untouchedRows: "Toxunulmayan sətirlər", // C3
  unfinished: "Yarımçıq yeniləmə var.", // C4
  stop: "Dayandır", // C5
  undo: "Son yeniləməni geri qaytar", // C6
  undoUntil: (time: string) => `${time} tarixinədək geri qaytara bilərsiniz.`, // C7
  undoConfirm: "Bu faylla dəyişən qiymət və stok əvvəlki halına qayıdacaq. Onlar sonradan yenə dəyişibsə, toxunulmayacaq. Davam edilsin?", // C8
  undoYes: "Bəli, geri qaytar", // C9
  undoing: (done: number, total: number) => `Geri qaytarılır: ${done} / ${total}. Səhifəni bağlamayın.`, // C10
  undone: (restored: number, untouched: number) => `Geri qaytarıldı: ${restored}. Toxunulmadı: ${untouched}.`, // C11
  undoTooLate: "Geri qaytarmaq üçün verilən 24 saat keçib.", // C13
  historyTitle: "Son yeniləmələr", // C14
  historyColumns: { date: "Tarix", file: "Fayl", changed: "Dəyişdi", untouched: "Toxunulmadı", state: "Vəziyyət" }, // C15
  states: { applied: "Tətbiq edildi", undone: "Geri qaytarıldı", unfinished: "Yarımçıq" }, // C16
  headers: ["Məhsul kodu", "Məhsulun adı", "Ölçü / rəng", "Qiymət (AZN)", "Endirimli qiymət (AZN)", "Anbar qalığı", "BAGATI ID (dəyişməyin)"], // C17
  sheetName: "Stok və qiymət", // C18
  fileName: (day: string, extension: "xlsx" | "csv") => `bagati-stok-qiymet-${day}.${extension}`, // C18
  stockReason: (code: string) => `Faylla yeniləndi (№ ${code})`, // C19
  undoStockReason: (code: string) => `Fayl yeniləməsi geri qaytarıldı (№ ${code})`, // C20
  auditApplied: "Satıcı stok və qiyməti faylla yenilədi", // C21
  auditUndone: "Satıcı fayl yeniləməsini geri qaytardı", // C21
} as const;

/** Texts that already exist elsewhere in the panel, repeated here word for word (the test compares them with their source). */
export const STOCK_PRICE_EXISTING_TEXT = {
  fileTooBig: "Fayl 10 MB-dan böyük olmamalıdır.",
  failed: "Əməliyyat alınmadı.",
  noAccess: "Mağazaya giriş icazəsi yoxdur",
  previous: "Əvvəlki",
  next: "Növbəti",
  discountNotLower: "Endirimli qiymət əsas qiymətdən aşağı olmalıdır",
  stockRange: "Stok miqdarı 0 və 1000000 arasında tam ədəd olmalıdır",
  stockReserved: "Yeni stok rezerv edilmiş miqdardan az ola bilməz",
} as const;

export const STOCK_PRICE_AUDIT = { applied: "SELLER_STOCK_PRICE_APPLY", undone: "SELLER_STOCK_PRICE_UNDO" } as const;

/** Reason codes saved with a row (StockPriceBatchRow.reason, at most 40 characters) and their texts. */
export const STOCK_PRICE_REASONS = {
  NOT_FOUND: "Bu kodla məhsul tapılmadı.", // B12
  AMBIGUOUS: "Bu kod iki yerdə var. Siyahını bu səhifədən endirin və onu doldurun.", // B13
  NO_CODE: "Bu sətirdə məhsul kodu yoxdur.", // B14
  ID_MISMATCH: "“BAGATI ID” və məhsul kodu bir-birinə uyğun deyil. Siyahını yenidən endirin.", // B15
  DUPLICATE: "Bu məhsul faylda bir neçə dəfə yazılıb.", // B16
  ARCHIVED: "Məhsul arxivdədir.", // B17
  VARIANT_OFF: VARIANTS_FIX_1_TEXT.variantOff, // B18 (existing)
  HAS_VARIANTS: "Bu məhsulun ölçü və ya rəngləri var. Stoku hər biri üçün ayrıca yazın.", // B19
  PRICE_ON_VARIANTS: "Bu məhsulun ölçü və ya rəngləri faylda ayrıca var. Qiyməti onların sətrində yazın.", // B20
  VARIANT_DISCOUNT: "Yeni qiymət bu məhsulun ölçü və ya rənglərindən birinin endirimli qiymətindən yuxarı olmalıdır.", // B21
  FORMULA: "Bu xanada düstur var. Rəqəmi özünüz yazın.", // B22
  CHANGED: "Yoxlamadan sonra bu məhsul dəyişib (məsələn, satılıb). Ona toxunulmadı.", // B23
  STOPPED: "Yeniləmə dayandırıldı.", // B24
  CHANGED_AFTER: "Yeniləmədən sonra bu məhsul dəyişib. Ona toxunulmadı.", // C12
  PRICE_FORMAT: IMPORT_PRICE_FORMAT_ERROR,
  DISCOUNT_NOT_LOWER: STOCK_PRICE_EXISTING_TEXT.discountNotLower,
  STOCK_FORMAT: IMPORT_STOCK_FORMAT_ERROR,
  STOCK_RANGE: STOCK_PRICE_EXISTING_TEXT.stockRange,
  STOCK_RESERVED: STOCK_PRICE_EXISTING_TEXT.stockReserved,
  MERGED: IMPORT_MERGED_CELL_ERROR,
} as const;
export type StockPriceReason = keyof typeof STOCK_PRICE_REASONS | `EXCEL_DATE:${string}`;

/** The seller's text of a saved reason; "" for none or an unknown code. */
export function stockPriceReasonText(reason: string | null | undefined): string {
  if (!reason) return "";
  if (reason.startsWith("EXCEL_DATE:")) return importExcelDateError(reason.slice("EXCEL_DATE:".length));
  return STOCK_PRICE_REASONS[reason as keyof typeof STOCK_PRICE_REASONS] ?? "";
}
