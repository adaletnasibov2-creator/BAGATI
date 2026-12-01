/**
 * SELLER-UPLOAD-CHECK-1: strict reading of spreadsheet values for the bulk product import, the category suggestion and
 * the image-link rules, with the owner-approved texts (N1, N2, N6, N11, N12, N13). Pure (no database, no React).
 */

/** N1 */
export const IMPORT_PRICE_FORMAT_ERROR = "Qiyməti rəqəmlə yazın, məsələn 1250 və ya 12,50. Min ayırıcısı (1,250) qoymayın.";
/** N2 */
export const IMPORT_STOCK_FORMAT_ERROR = "Stoku tam ədədlə yazın, məsələn 1000.";
/** N11 (admin import: image links) */
export const ADMIN_IMPORT_IMAGE_ERROR = "Şəkil linki birbaşa şəkil faylına aparmalıdır (.jpg, .png, .webp). Google Drive və Instagram linkləri işləmir.";
/** N12 (seller import: image links) */
export const SELLER_IMPORT_IMAGE_ERROR = "Cədvələ başqa saytdan şəkil linki yazmayın. Şəkilləri ZIP arxivi ilə və ya sonra məhsulun səhifəsində yükləyin.";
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
 * A price cell -> number, or null when the format is not accepted (the caller shows N1). An optional trailing "₼" or
 * "AZN" is ignored. "1,250" (thousands with a comma), "1.250,50", "12.", "-5" and words are refused.
 * The value itself (0, too large) is checked by the caller, as before.
 */
export function parseImportPrice(raw: string): number | null {
  let text = spaces(raw);
  text = text.replace(/\s*(?:₼|azn)$/i, "");
  if (!text) return null;
  if (FLOAT_ARTEFACT.test(text)) {
    const value = Number(text);
    const rounded = Math.round(value * 100) / 100;
    return Number.isFinite(value) && Math.abs(value - rounded) < 1e-6 ? rounded : null;
  }
  if (!PRICE_PATTERN.test(text)) return null;
  return Number(text.replace(/ /g, "").replace(",", "."));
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
 */
export function suggestImportCategory(categories: ReadonlyArray<{ id: string; name: string; parentId?: string | null }>, value: string): string | null {
  const parts = value.split(">").map((part) => part.trim()).filter(Boolean);
  const wanted = normalised(parts.at(-1) ?? "");
  if (!wanted) return null;
  const byId = new Map(categories.map((category) => [category.id, category]));
  let best: { label: string; distance: number } | null = null;
  for (const category of categories) {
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
