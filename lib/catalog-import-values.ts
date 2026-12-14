/**
 * SELLER-UPLOAD-CHECK-1: strict reading of spreadsheet values for the bulk product import, the category suggestion and
 * the image-link rules, with the owner-approved texts (N1, N2, N6, N11, N12, N13). Pure (no database, no React).
 */

/** PRODUCT-ENTRY-P1 E7 (owner-approved, replaces N1). */
export const IMPORT_PRICE_FORMAT_ERROR = "Qiyməti rəqəmlə yazın, məsələn 12,50 və ya 1250.";
/** PRODUCT-ENTRY-P1 E1: a number Excel turned into a date (price, discount, stock, low stock, code). Never repaired. */
export const importExcelDateError = (date: string) => `Excel bu rəqəmi tarixə çevirib (${date}). Rəqəmi vergüllə yazın, məsələn 12,50, və ya yeni şablonu yükləyin.`;
/** PRODUCT-ENTRY-P1 E3: the start of a row error that belongs to one cell ("D5", "Qiymət (AZN)"). */
export const importCellPrefix = (cell: string, column: string) => `${cell} xanası, “${column}”: `;
/** PRODUCT-ENTRY-P1 E4 (warning: the row is still imported) from this price up (owner: 10 000 AZN). */
export const importHighPriceWarning = (price: string) => `Qiymət çox yüksəkdir: ${price}. Düzdürsə, belə saxlayın.`;
export const IMPORT_HIGH_PRICE_FROM = 10_000;
/** PRODUCT-ENTRY-P1 E5 (warning): a number cell with more than 2 decimals (usually a formula result). */
export const importRoundedWarning = (value: string, price: string) => `${value} yuvarlaqlaşdırıldı: ${price}.`;
/** PRODUCT-ENTRY-P1 E8: the template's sample row left in the file. */
export const IMPORT_SAMPLE_ROW_ERROR = "Bu nümunə sətirdir. Silin və ya öz məhsulunuzla əvəz edin.";
/** The existing "repeated code in the file" text (now also used by the wizard's whole-file check). */
export const importFileDuplicateCodeError = (code: string) => `Faylda məhsul kodu təkrarlanır: ${code}`;
/** PRODUCT-ENTRY-P1 E14: an empty cell covered by a merged range. */
export const IMPORT_MERGED_CELL_ERROR = "Bu xana birləşdirilib və boşdur. Birləşdirməni ləğv edin və hər sətirdə dəyəri yazın.";
/** N2 */
export const IMPORT_STOCK_FORMAT_ERROR = "Stoku tam ədədlə yazın, məsələn 1000.";
/** The existing stock-range and warning-level texts (shared by plain rows and SIZE-2 groups). */
export const IMPORT_STOCK_RANGE_ERROR = "Stok sıfır və ya müsbət tam ədəd olmalıdır";
export const IMPORT_THRESHOLD_ERROR = "Az stok həddi mənfi olmayan tam ədəd olmalıdır";
/** N11 (admin import: image links) */
export const ADMIN_IMPORT_IMAGE_ERROR = "Şəkil linki birbaşa şəkil faylına aparmalıdır (.jpg, .png, .webp). Google Drive və Instagram linkləri işləmir.";
/** R13 of IMPORT-PHOTOS-2 (owner, 2026-12-15; replaces N12): seller import, a photo link to another site. The server never opens such links. */
export const SELLER_IMPORT_IMAGE_ERROR = "Başqa saytdakı şəkil linkləri (Google Drive, Instagram) qəbul edilmir. Linki silin, şəkilləri “Şəkilləri əlavə et” səhifəsində fayl kimi yükləyin.";
/** N13 (warning: the row is still imported) */
export const IMPORT_DUPLICATE_NAME_WARNING = "Bu adda məhsul faylda və ya mağazada artıq var. Təkrar yaradılacaq.";
/** N6 */
export const importCategorySuggestion = (value: string, suggestion: string) => `Kateqoriya tapılmadı: ${value}. Bəlkə: ${suggestion}?`;

/** Any whitespace (incl. Excel's no-break and narrow no-break spaces) becomes one plain space. */
const spaces = (value: string) => value.replace(/[\s  ]+/g, " ").trim();

/** "1250", "1 250", "12,5", "12.50", "1 250,50"; one decimal separator with 1-2 digits; spaces only as thousands. */
const PRICE_PATTERN = /^(?:\d{1,3}(?: \d{3})+|\d+)(?:[.,]\d{1,2})?$/;
/** Excel float artefacts of a numeric cell, e.g. "19.899999999999999": dot, 6+ decimals, no thousands. */
const FLOAT_ARTEFACT = /^\d+\.\d{6,}$/;

/**
 * PRODUCT-ENTRY-P1: "1.250,50" / "1.250.000,5": dot thousands (groups of exactly 3) AND a comma decimal (1-2 digits).
 * Not ambiguous: the comma comes last, so it is the decimal separator, and a dot before it can only group thousands
 * (no number format has two decimal separators). "1.250" alone (1.25 or 1250?) stays refused.
 */
const DOT_THOUSANDS_COMMA_DECIMAL = /^\d{1,3}(?:\.\d{3})+,\d{1,2}$/;

/**
 * A price cell -> number, or null when the format is not accepted (the caller shows E7). A "₼" or "AZN" before or
 * after the number is ignored (PRODUCT-ENTRY-P1: before too, "₼12", "AZN 12": a currency sign has no numeric meaning).
 * "1,250" (thousands with a comma), "1,250.50", "12.", "-5" and words are refused.
 * The value itself (0, too large) is checked by the caller, as before.
 */
export function parseImportPrice(raw: string): number | null {
  let text = spaces(raw);
  text = text.replace(/^(?:₼|azn)\s*/i, "").replace(/\s*(?:₼|azn)$/i, "");
  if (!text) return null;
  if (FLOAT_ARTEFACT.test(text)) {
    const value = Number(text);
    const rounded = Math.round(value * 100) / 100;
    return Number.isFinite(value) && Math.abs(value - rounded) < 1e-6 ? rounded : null;
  }
  if (DOT_THOUSANDS_COMMA_DECIMAL.test(text)) return Number(text.replace(/\./g, "").replace(",", "."));
  if (!PRICE_PATTERN.test(text)) return null;
  return Number(text.replace(/ /g, "").replace(",", "."));
}

/**
 * PRODUCT-ENTRY-P1: a cell Excel stored as a NUMBER (the reader's own text: "12.5", "17.991", "23.599999999999998",
 * "-5", "1.5E+3"). Exact; rounded to 2 decimals, `rounded` = the value really changed (float noise below 0.000001 is not
 * a change). Null when it is not a plain number.
 */
export function parseImportNumberCell(raw: string): { value: number; rounded: boolean } | null {
  const text = raw.trim();
  if (!/^-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value * 100) / 100;
  return { value: rounded, rounded: Math.abs(value - rounded) >= 1e-6 };
}

const CURRENCY_WORDS = new Set(["azn", "man", "manat"]);
/**
 * PRODUCT-ENTRY-P1: text that is a date as Excel writes it in a CSV ("12.05.2026", "12.may", "05.dek", "yan.15",
 * "05/12/2026"). Used for price, discount, stock and low stock only; "12.05" (a valid price) is NOT a date here.
 */
export function looksLikeDateText(raw: string): boolean {
  const text = spaces(raw).toLocaleLowerCase("az-AZ");
  if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(text)) return true;
  const dayMonth = /^\d{1,2}[./-](\p{L}{3,9})\.?(?:[./-]\d{2,4})?$/u.exec(text);
  const monthYear = /^(\p{L}{3,9})\.?[./-]\d{2,4}$/u.exec(text);
  const word = dayMonth?.[1] ?? monthYear?.[1];
  return Boolean(word && !CURRENCY_WORDS.has(word));
}

/** A whole-number cell (stock, stock warning level) -> number, or null: digits, spaces only as thousands ("1 000"). */
export function parseImportInteger(raw: string): number | null {
  const text = spaces(raw);
  // A numeric cell written as "5.0". Only ONE zero: "1.000" is a thousands group (1000) and is refused, never read as 1.
  if (/^\d+\.0$/.test(text)) return Number(text);
  if (!/^(?:\d{1,3}(?: \d{3})+|\d+)$/.test(text)) return null;
  return Number(text.replace(/ /g, ""));
}

/** Levenshtein distance (small strings only: category names). */
export function letterDistance(left: string, right: string): number {
  const a = [...left], b = [...right];
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return previous[b.length];
}

const normalised = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("az-AZ");

/**
 * The closest active category for an unknown value, written as the import expects it ("Üst > Alt" for a
 * subcategory, the name for a top level), or null when nothing is close (at most 2 letters different, 3 for names of
 * 8+ letters). For a path, its last part is compared.
 * PRODUCT-ENTRY-P2 H2: when the path's parent is a known top-level category (its name or slug), only that parent's
 * subcategories are suggested ("Kişi > Ayaqqabi" -> "Kişi > Ayaqqabı", never "Qadın > Ayaqqabı").
 */
export function suggestImportCategory(categories: ReadonlyArray<{ id: string; name: string; slug?: string; parentId?: string | null }>, value: string): string | null {
  const parts = value.split(">").map((part) => part.trim()).filter(Boolean);
  const wanted = normalised(parts.at(-1) ?? "");
  if (!wanted) return null;
  const byId = new Map(categories.map((category) => [category.id, category]));
  const parentKey = parts.length === 2 ? normalised(parts[0]) : "";
  const tops = categories.filter((category) => !category.parentId);
  const parent = parentKey ? tops.find((category) => normalised(category.name) === parentKey) ?? tops.find((category) => category.slug !== undefined && normalised(category.slug) === parentKey) : undefined;
  const candidates = parent ? categories.filter((category) => category.parentId === parent.id) : categories;
  let best: { label: string; distance: number } | null = null;
  for (const category of candidates) {
    const distance = letterDistance(wanted, normalised(category.name));
    const limit = [...wanted].length >= 8 ? 3 : 2;
    if (distance === 0 || distance > limit || (best && distance >= best.distance)) continue;
    const parent = category.parentId ? byId.get(category.parentId) : undefined;
    best = { label: parent ? `${parent.name} > ${category.name}` : category.name, distance };
  }
  return best?.label ?? null;
}

const DIRECT_IMAGE = /\.(?:jpe?g|png|webp)$/i;

/** S12: the admin import accepts a direct https link to an image file (.jpg/.jpeg/.png/.webp), or this store's uploads. */
export function isAdminImportImageUrl(value: string, isOwnUpload: (url: string) => boolean): boolean {
  if (value.startsWith("/")) return isOwnUpload(value);
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && DIRECT_IMAGE.test(url.pathname);
  } catch {
    return false;
  }
}

/** S16: indexes (0-based) of rows WITHOUT a product code whose name already appeared earlier in the file. */
export function repeatedNameRows(rows: ReadonlyArray<Record<string, string>>, nameColumn: string | undefined, skuColumn: string | undefined): Set<number> {
  const seen = new Set<string>();
  const repeated = new Set<number>();
  if (!nameColumn) return repeated;
  rows.forEach((row, index) => {
    const name = normalised(String(row[nameColumn] ?? ""));
    if (!name) return;
    const hasCode = Boolean(skuColumn && String(row[skuColumn] ?? "").trim());
    if (!hasCode && seen.has(name)) repeated.add(index);
    seen.add(name);
  });
  return repeated;
}

/** S16: the normalised form used to compare a row name with the store's existing product names. */
export const importNameKey = normalised;
