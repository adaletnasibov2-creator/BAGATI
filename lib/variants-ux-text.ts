/**
 * VARIANTS-UX-1: owner-approved texts V1-V31 (2026-12-06, D13, exactly as written in release-output/variants-ux-1-phase0.md
 * section 6; the examples' values are filled in). Do not add a text here without the owner's approval.
 */
export const VARIANTS_UX_TEXT = {
  /** V1: title of the block (also in the advanced form; owner, 2026-12-07). */
  title: "Rəng, ölçü və stok",
  /** V2 + V3: the first question. */
  question: "Bu məhsulun bir neçə rəngi və ya ölçüsü var?",
  yes: "Bəli",
  no: "Xeyr",
  /** V4: the stock of a product without options; also the title of step 3. */
  howMany: "Neçə ədəd var?",
  /** V5 */
  sizesTitle: "Hansı ölçülər var?",
  /** V6 */
  sizeTypes: { letters: "S, M, L", shoes: "Ayaqqabı", kids: "Uşaq", one: "Tək ölçü", none: "Ölçü yoxdur" },
  /** V7 */
  range: (first: string, last: string) => `${first}–${last} hamısı`,
  /** V8 */
  otherSize: "+ Başqa ölçü",
  writeSize: "Ölçünü yazın",
  add: "Əlavə et",
  /** V9 */
  coloursTitle: "Hansı rənglər var?",
  /** V10 */
  otherColour: "+ Başqa rəng",
  writeColour: "Rəngi yazın",
  /** V11 */
  noColourHint: "Rəngi vacib deyilsə, boş saxlayın.",
  /** V12 */
  addPhoto: "Şəkil əlavə et",
  addMorePhotos: "Yenə",
  /** V13 */
  sameStock: "Hər birindən neçə ədəd var?",
  /** V14 */
  sameStockHint: "Fərqli olanı aşağıda dəyişin. Bitibsə, 0 yazın.",
  /** V15 */
  pickMissing: "Olmayanı seç",
  pickDone: "Hazırdır",
  missing: "yoxdur",
  /** V16 */
  extras: "Fərqli qiymət və ya kod yaz",
  extrasClose: "Bağla",
  allPrice: (price: string) => `Hamısı ${price} ₼`,
  /** V17 */
  summary: (count: number) => `${count} seçim:`,
  summaryTotal: (total: number) => `cəmi ${total} ədəd`,
  nothingChosen: "Hələ heç nə seçilməyib",
  /** V18 */
  withoutPhoto: (colours: string) => `Şəkli yoxdur: ${colours}`,
  /** V19 */
  sizeNeeded: "Ən azı bir ölçü seçin. Ölçüsü yoxdursa, “Tək ölçü” seçin.",
  /** V20 */
  stockNeeded: "Qırmızı xanalara neçə ədəd olduğunu yazın. Bitibsə, 0 yazın.",
  /** V21: a stock the person changed was changed by someone else (a sale) after the page was opened; nothing is saved. */
  stockChanged: "Siz səhifədə olanda stok dəyişib (bəlkə satış olub). Səhifəni yeniləyin və stoku yenidən yazın.",
  /** V22 */
  allZeroConfirm: "Bütün seçimlərin stoku 0-dır. Müştərilər bu məhsulu ala bilməyəcək. Yenə də yayımlayaq?",
  /** V23 */
  duplicate: (value: string) => `${value} artıq seçilib.`,
  /** V24 */
  unusualSize: (value: string) => `Bu ölçü siyahıda yoxdur: ${value}. Düzgündürsə, belə qala bilər.`,
  /** V25 */
  otherTypeConfirm: "Seçdiyiniz ölçülər silinəcək. Davam edək?",
  /** V26 */
  notForShoes: "Bu ölçülər ayaqqabı üçün deyil. Yoxlayın.",
  /** V27 */
  tooMany: (axis: "colour" | "size", total: number) => `Bir məhsulda ən çox 100 seçim ola bilər. ${axis === "colour" ? "Bu rənglə" : "Bu ölçü ilə"} ${total} olur.`,
  /** V28 */
  planLeft: (count: number) => `Paketinizdə daha ${count} seçim yeri qalıb.`,
  /** V29 */
  uploading: "Şəkil yüklənir, gözləyin…",
  /** V30 */
  writeToAll: "Hamısına yaz",
  writeToAllConfirm: (stock: string) => `Saxlanmış bütün stoklar ${stock} olacaq. Davam edək?`,
  /** V31 */
  toAdvanced: "Başqa seçim lazımdır (yaddaş, material)",
  toSimple: "Sadə formaya qayıt",
} as const;
