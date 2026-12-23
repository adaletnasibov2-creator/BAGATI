import { assertUniqueVariantCombinations } from "@/lib/product-variants";
import { parseCategoryPath } from "@/lib/category-tree";
import { isWellFormedSku, normalizeSku } from "@/lib/sku-normalization";
import {
  IMPORT_DUPLICATE_NAME_WARNING,
  IMPORT_HIGH_PRICE_FROM,
  IMPORT_MERGED_CELL_ERROR,
  IMPORT_PRICE_FORMAT_ERROR,
  IMPORT_SAMPLE_ROW_ERROR,
  IMPORT_STOCK_FORMAT_ERROR,
  IMPORT_STOCK_RANGE_ERROR,
  IMPORT_THRESHOLD_ERROR,
  importCategorySuggestion,
  importCellPrefix,
  importExcelDateError,
  importFileDuplicateCodeError,
  importHighPriceWarning,
  importNameKey,
  importRoundedWarning,
  looksLikeDateText,
  parseImportInteger,
  parseImportNumberCell,
  parseImportPrice,
  suggestImportCategory,
} from "@/lib/catalog-import-values";
import { CATALOG_TEMPLATE_SAMPLE_NAME } from "@/lib/catalog-import-template";
import { decodeRowCells, readCellMark, ROW_CELLS_KEY, type CellMark } from "@/lib/import-cell-marks";
import { formatPrice } from "@/lib/price";
import { PRODUCT_ENTRY_P2_TEXT } from "@/lib/product-entry-p2-text";
import { categoryIdRequiresSize, importRowMissingSize, SIZE_1_TEXT } from "@/lib/size-requirement";
import { readImportGroup, type ImportGroup } from "@/lib/import-variant-groups";
import { SMALL_FIXES_2_TEXT } from "@/lib/small-fixes-2-text";

const THRESHOLD_ERROR = IMPORT_THRESHOLD_ERROR;
/** SIZE-2 D5: an import never changes the variants of an existing product. */
const VARIANTS_NOT_UPDATED_ERROR = "Mövcud məhsul variantları idxalla yenilənmir; məhsulun redaktə səhifəsindən istifadə edin";
const codeExistsError = (sku: string) => `Məhsul kodu artıq mövcuddur: ${sku}`;
/** Variants one import row may create (SIZE-2 D14: stays 50; the editor allows 100). */
export const MAX_IMPORT_VARIANTS_PER_PRODUCT = 50;

export type ImportMode = "create" | "update" | "mixed";
export type ImportAction = "create" | "update";

export type ImportVariant = {
  name: string;
  options: Record<string, unknown>;
  sku?: string | null;
  quantity?: number;
  lowStockThreshold?: number;
  price?: number | null;
  discountPrice?: number | null;
  images?: string[];
};

export type ImportProduct = {
  name: string;
  sku: string | null;
  description: string | null;
  price: number;
  discountPrice: number | null;
  categoryId: string | null;
  brandId: string | null;
  /** Update rows: null = the stock cell is empty or not chosen -> the current stock is kept. */
  quantity: number | null;
  /**
   * New rows: the cell or 5. Update rows (PRODUCT-ENTRY-P2 H3): null = the cell is empty or not chosen -> the current
   * level is kept (before, an empty cell reset it to 5).
   */
  lowStockThreshold: number | null;
  variants: ImportVariant[];
  images: string[];
};

export type ImportRowCheck = {
  index: number;
  status: "VALID" | "WARNING" | "INVALID" | "SKIPPED";
  errors: string[];
  warnings: string[];
  action: ImportAction;
  product: ImportProduct;
  existingId?: string;
  /** PRODUCT-ENTRY-P1: the row number Excel shows (sent by the wizard); shown in the preview's row column. */
  excelRow?: number;
};

/** parentId: null/undefined = top-level. Pass parentId so "Üst > Alt" paths and the subcategory warning work. */
export type ImportCategory = { id: string; name: string; slug: string; parentId?: string | null; /** SIZE-1 S6 (Z7 warning). */ requiresSize?: boolean };

export type ImportCategoryResolution =
  | { category: ImportCategory; warning: string | null }
  | { category: null; error: string };

/**
 * Maps the CSV category cell to a category (active categories only are passed in):
 * - "Üst > Alt" path: the exact names first (PRODUCT-ENTRY-P2 H1), then names or slugs; the subcategory is always
 *   looked for among the children of the parent that was written, so a path never lands under another parent.
 * - A single value: the exact name first. A slug alone is accepted only for a TOP-level category (PRODUCT-ENTRY-P2 H1:
 *   the Latin-i spelling Ayaqqabi was the slug of the women shoes subcategory and silently picked it). A single value
 *   that is only the slug of a subcategory is refused: the existing ambiguous-name error when the name of that
 *   subcategory (dotless and dotted i, letter case ignored) is used by 2+ categories, else the existing suggestion
 *   error (N6) with its full path.
 * - A name used by two categories is ambiguous and must be written as a path.
 * - A top-level that has subcategories is accepted with a warning (owner decision 2026-11-15).
 * - Unknown stays an error, as before; the N6 suggestion respects a written parent (PRODUCT-ENTRY-P2 H2).
 */
export function resolveImportCategory(categories: readonly ImportCategory[], value: string): ImportCategoryResolution {
  const raw = value.trim();
  const parts = parseCategoryPath(raw);
  if (!parts) return { category: null, error: `Kateqoriya yolu yanlışdır: ${raw} ("Üst > Alt" yazın)` };
  const byName = (item: ImportCategory, key: string) => AZ_LOWER(item.name) === AZ_LOWER(key);
  const bySlug = (item: ImportCategory, key: string) => AZ_LOWER(item.slug) === AZ_LOWER(key);
  const ambiguous = { category: null, error: `Kateqoriya adı birmənalı deyil: ${raw} ("Üst > Alt" yazın)` } as const;
  const tops = categories.filter((item) => !item.parentId);
  let category: ImportCategory | null = null;
  if (parts.length === 2) {
    const parent = tops.find((item) => byName(item, parts[0])) ?? tops.find((item) => bySlug(item, parts[0]));
    const children = parent ? categories.filter((item) => item.parentId === parent.id) : [];
    category = children.find((item) => byName(item, parts[1])) ?? children.find((item) => bySlug(item, parts[1])) ?? null;
  } else {
    const named = categories.filter((item) => byName(item, parts[0]));
    if (named.length > 1) return ambiguous;
    category = named[0] ?? null;
    if (!category) {
      const slugMatch = categories.find((item) => bySlug(item, parts[0]));
      if (slugMatch && !slugMatch.parentId) category = slugMatch;
      else if (slugMatch) {
        const sameName = categories.filter((item) => FOLDED(item.name) === FOLDED(slugMatch.name));
        if (sameName.length > 1) return ambiguous;
        const parent = categories.find((item) => item.id === slugMatch.parentId);
        return { category: null, error: importCategorySuggestion(raw, parent ? `${parent.name} > ${slugMatch.name}` : slugMatch.name) };
      }
    }
  }
  if (!category) {
    // SELLER-UPLOAD-CHECK-1 S3: the closest active category, when one is close (text N6).
    const suggestion = suggestImportCategory(categories, raw);
    return { category: null, error: suggestion ? importCategorySuggestion(raw, suggestion) : `Kateqoriya tapılmadı: ${raw}` };
  }
  const hasChildren = !category.parentId && categories.some((item) => item.parentId === category!.id);
  return {
    category,
    warning: hasChildren ? `Alt kateqoriya seçilməyib: ${category.name}. Məhsul üst kateqoriyada qalacaq; "${category.name} > Alt" yazmaq tövsiyə olunur.` : null,
  };
}
/**
 * PRODUCT-ENTRY-P2 H3: the product fields an UPDATE row writes (Prisma `data` of the two one-request imports: seller
 * legacy route and admin route; the seller job writes the same rule in SQL with COALESCE). Name and price are always
 * filled (required by the row check); every other field is written only when its cell was filled. Amounts are decimal
 * strings (exactly what `new Prisma.Decimal(number)` stored before).
 */
export function importUpdateData(product: ImportProduct): {
  name: string; price: string; description?: string; discountPrice?: string; categoryId?: string; brandId?: string; images?: string[];
} {
  return {
    name: product.name,
    price: String(product.price),
    ...(product.description !== null ? { description: product.description } : {}),
    ...(product.discountPrice !== null ? { discountPrice: String(product.discountPrice) } : {}),
    ...(product.categoryId !== null ? { categoryId: product.categoryId } : {}),
    ...(product.brandId !== null ? { brandId: product.brandId } : {}),
    ...(product.images.length ? { images: product.images } : {}),
  };
}

export type ImportBrand = { id: string; name: string };
/**
 * `name` (SELLER-UPLOAD-CHECK-1 S16) is passed where all of the store's products are loaded; otherwise omitted.
 * `discountPrice` (PRODUCT-ENTRY-P2 H3): the current discount, kept when the discount cell is empty; a kept discount
 * that is not below the file's new price refuses the row (existing text) instead of saving a broken price.
 */
export type ImportExistingProduct = { id: string; sku: string | null; name?: string | null; discountPrice?: number | string | { toString(): string } | null; inventory?: { quantity: number; reserved: number } | null };

export class ImportInventoryReservationError extends Error {
  constructor() {
    super("IMPORT_STOCK_BELOW_RESERVED");
    this.name = "ImportInventoryReservationError";
  }
}

const AZ_LOWER = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("az-AZ");
/** PRODUCT-ENTRY-P2 H1: names compared with the dotless i (U+0131) and i as the same letter. */
const FOLDED = (value: string) => AZ_LOWER(value).replace(/ı/g, "i");
const MAX_IMPORT_PRICE = 9_999_999_999;

export function isSafeImportImageUrl(value: string): boolean {
  if (/^\/uploads\/vendors\/[a-zA-Z0-9_-]{1,80}\/[a-f0-9-]+\.(?:jpg|png|webp)$/i.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
// SELLER-UPLOAD-CHECK-1 S1: the loose parseNumber (spaces removed, first comma -> dot) is replaced by
// parseImportPrice / parseImportInteger in lib/catalog-import-values.ts.

/** VARIANT-CHECK-1 B5 (owner-approved text V1): every variant of one product must have the same option names. */
export const VARIANT_SAME_OPTION_KEYS_ERROR = "Bütün variantlarda eyni parametrlər olmalıdır.";

/**
 * VARIANT-CHECK-1 B4: option names and text values without surrounding spaces (the product page shows and matches
 * trimmed values). If trimming would merge two names (the same word with and without a trailing space), the options are returned unchanged so the
 * existing duplicate check refuses the row instead of silently dropping one value.
 */
function trimmedOptions(options: Record<string, unknown>): Record<string, unknown> {
  const entries = new Map<string, unknown>();
  for (const [key, value] of Object.entries(options)) {
    const name = key.trim();
    if (entries.has(name)) return options;
    entries.set(name, typeof value === "string" ? value.trim() : value);
  }
  return Object.fromEntries(entries);
}

/** The option names of one variant, for the same-names check (trimmed, order-independent). */
function optionNamesKey(options: Record<string, unknown>): string {
  return Object.keys(options).map((key) => key.trim()).sort().join("\u0000");
}

/**
 * Parse a variants cell (JSON string) into normalized variant drafts. Two forms: the JSON array of SIZE-2 D2 (unchanged;
 * no screen offers it), and the group the wizard builds from several rows (S7a-3, `group` = its messages and codes).
 */
export function parseImportVariants(raw: string): { variants: ImportVariant[]; error: string | null; group?: ImportGroup } {
  const trimmed = raw.trim();
  if (!trimmed) return { variants: [], error: null };
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return { variants: [], error: "Variant məlumatlarının formatı yanlışdır" };
  }
  const group = readImportGroup(data);
  if (group) return { variants: group.variants, error: null, group };
  if (!Array.isArray(data)) return { variants: [], error: "Variant məlumatları JSON massivi olmalıdır" };
  const variants: ImportVariant[] = [];
  for (const entry of data) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { variants: [], error: "Hər variant obyekt olmalıdır" };
    }
    const record = entry as Record<string, unknown>;
    if (!isWellFormedSku(record.sku)) return { variants: [], error: "Variant məhsul kodu yanlışdır" };
    const options = record.options && typeof record.options === "object" && !Array.isArray(record.options)
      ? trimmedOptions(record.options as Record<string, unknown>)
      : {};
    variants.push({
      name: String(record.name ?? "").trim(),
      options,
      sku: normalizeSku(record.sku),
      quantity: record.quantity == null || record.quantity === "" ? 0 : Number(record.quantity),
      lowStockThreshold: record.lowStockThreshold == null || record.lowStockThreshold === "" ? 5 : Number(record.lowStockThreshold),
      price: record.price == null || record.price === "" ? null : Number(record.price),
      discountPrice: record.discountPrice == null || record.discountPrice === "" ? null : Number(record.discountPrice),
      images: Array.isArray(record.images) ? record.images.map((url) => String(url)).filter(Boolean).slice(0, 12) : [],
    });
  }
  return { variants, error: null };
}

/**
 * Validate + plan every import row against the store's existing products.
 *
 * - SKU matches within the same store only (never merges by name alone).
 * - mode "create": existing SKU is rejected; new SKU (or no SKU) is created.
 * - mode "update": a SKU is required and must already exist to update.
 * - mode "mixed": existing SKU updates, new SKU creates (no SKU creates).
 * - Products never auto-publish: created rows are DRAFT; updated rows keep their status.
 * - Update rows (PRODUCT-ENTRY-P2 H3): an empty or unchosen cell KEEPS the current value (description, discount,
 *   brand, stock, low-stock level, photos): `null` / `[]` in the planned product means "keep", and every writer
 *   (seller job SQL, seller one-request import, admin import) leaves those fields alone. Only a filled cell changes a
 *   value. Name, price and category stay required (an empty one refuses the row, so nothing is written).
 */
export function checkImportRows(input: {
  rows: Record<string, unknown>[];
  mapping: Record<string, string>;
  mode: ImportMode;
  categories: ImportCategory[];
  brands: ImportBrand[];
  existing: ImportExistingProduct[];
  existingVariantSkuKeys?: ReadonlySet<string>;
  isImageUrlAllowed?: (url: string) => boolean;
  /** SELLER-UPLOAD-CHECK-1: the text for a refused image link (admin N11, seller N12); default the older generic text. */
  imageError?: string;
}): ImportRowCheck[] {
  const { rows, mapping, mode, categories, brands, existing } = input;
  const isImageUrlAllowed = input.isImageUrlAllowed ?? isSafeImportImageUrl;
  const existingNames = new Set(existing.flatMap((product) => (product.name ? [importNameKey(product.name)] : [])));
  const brandMap = new Map<string, ImportBrand>(brands.map((item) => [AZ_LOWER(item.name), item]));
  const existingBySku = new Map<string, ImportExistingProduct>();
  for (const product of existing) {
    const key = normalizeSku(product.sku);
    if (key) existingBySku.set(key, product);
  }
  const seenSkus = new Set<string>();
  const seenVariantSkus = new Set(input.existingVariantSkuKeys);

  return rows.map((row, index) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    // PRODUCT-ENTRY-P1: cell positions (E3 prefix) and marks set by the wizard (lib/import-cell-marks.ts).
    const rowCells = decodeRowCells(row[ROW_CELLS_KEY]);
    const fail = (field: string | null, message: string) => {
      const letter = field ? rowCells?.columns[field] : undefined;
      const column = field ? mapping[field] : undefined;
      errors.push(letter && column && rowCells ? `${importCellPrefix(`${letter}${rowCells.row}`, column)}${message}` : message);
    };
    const mergedFields = new Set<string>();
    const cellOf = (key: string): { text: string; mark: CellMark | null } => {
      const column = mapping[key];
      if (!column) return { text: "", mark: null };
      const mark = readCellMark(row[column]);
      return { text: mark ? "" : String(row[column] ?? "").trim(), mark };
    };
    const get = (key: string) => {
      const cell = cellOf(key);
      if (cell.mark?.kind === "merged") {
        if (!mergedFields.has(key)) { mergedFields.add(key); fail(key, IMPORT_MERGED_CELL_ERROR); }
        return "";
      }
      if (cell.mark?.kind === "date") return cell.mark.text;
      if (cell.mark?.kind === "number") return cell.mark.value;
      return cell.text;
    };
    /**
     * Price / discount: E14 merged, E1 date (mark or CSV date text), exact number cell (E5 when rounded), else the text
     * parser (E7). `reported` = an error was already given for this cell.
     */
    const readAmount = (key: "price" | "discountPrice"): { present: boolean; value: number; reported: boolean } => {
      const cell = cellOf(key);
      const bad = (message: string) => { fail(key, message); return { present: true, value: Number.NaN, reported: true }; };
      if (cell.mark?.kind === "merged") { mergedFields.add(key); return bad(IMPORT_MERGED_CELL_ERROR); }
      if (cell.mark?.kind === "date") return bad(importExcelDateError(cell.mark.text));
      if (cell.mark?.kind === "number") {
        const parsed = parseImportNumberCell(cell.mark.value);
        if (!parsed) return bad(IMPORT_PRICE_FORMAT_ERROR);
        if (parsed.rounded) warnings.push(importRoundedWarning(cell.mark.value.trim(), formatPrice(parsed.value)));
        return { present: true, value: parsed.value, reported: false };
      }
      if (!cell.text) return { present: false, value: Number.NaN, reported: false };
      if (looksLikeDateText(cell.text)) return bad(importExcelDateError(cell.text));
      const parsed = parseImportPrice(cell.text);
      return parsed === null ? bad(IMPORT_PRICE_FORMAT_ERROR) : { present: true, value: parsed, reported: false };
    };
    /** Stock / low stock: E14, E1, else the whole-number parser (`formatError`, as before). */
    const readWhole = (key: "quantity" | "lowStockThreshold", formatError: string): { present: boolean; value: number; reported: boolean } => {
      const cell = cellOf(key);
      const bad = (message: string) => { fail(key, message); return { present: true, value: Number.NaN, reported: true }; };
      if (cell.mark?.kind === "merged") { mergedFields.add(key); return bad(IMPORT_MERGED_CELL_ERROR); }
      if (cell.mark?.kind === "date") return bad(importExcelDateError(cell.mark.text));
      const text = cell.mark?.kind === "number" ? cell.mark.value : cell.text;
      if (!text) return { present: false, value: Number.NaN, reported: false };
      if (looksLikeDateText(text)) return bad(importExcelDateError(text));
      const parsed = parseImportInteger(text);
      return parsed === null ? bad(formatError) : { present: true, value: parsed, reported: false };
    };

    // PRODUCT-ENTRY-P2 (owner-approved "H1" text): a row hidden in Excel is refused, never imported unseen.
    if (rowCells?.hidden) fail("name", PRODUCT_ENTRY_P2_TEXT.hiddenRow);
    const name = get("name");
    // SELLER-UPLOAD-CHECK-1 S1: strict formats (lib/catalog-import-values.ts); "1,250" is no longer read as 1.25.
    const priceCell = readAmount("price");
    const price = priceCell.present ? priceCell.value : 0;
    const discountCell = readAmount("discountPrice");
    const discountPrice = discountCell.present ? discountCell.value : null;
    // SMALL-FIXES-2 (D, owner decision): an import never changes the stock of an EXISTING product (update and mixed
    // modes); the stock column is used only for new products. Stock changes go through the stock and price Excel page. The
    // messages about this cell are kept aside and dropped once the row turns out to be an update.
    const quantityErrors: string[] = [];
    const quantityErrorsFrom = errors.length;
    const quantityCell = mapping.quantity ? readWhole("quantity", IMPORT_STOCK_FORMAT_ERROR) : { present: false, value: Number.NaN, reported: false };
    quantityErrors.push(...errors.slice(quantityErrorsFrom));
    const parsedQuantity = quantityCell.present ? quantityCell.value : null;
    const thresholdCell = readWhole("lowStockThreshold", THRESHOLD_ERROR);
    const lowStockThreshold = thresholdCell.present ? thresholdCell.value : 5;
    // PRODUCT-ENTRY-P1: a code cell shown as a date (E1) or merged and empty (E14) is not a code.
    const skuCell = cellOf("sku");
    if (skuCell.mark?.kind === "date") fail("sku", importExcelDateError(skuCell.mark.text));
    if (skuCell.mark?.kind === "merged") fail("sku", IMPORT_MERGED_CELL_ERROR);
    const rawSku = mapping.sku && !skuCell.mark ? String(row[mapping.sku] ?? "") : "";
    const sku = normalizeSku(rawSku) ?? "";
    const categoryName = get("category");
    const brandName = get("brand");
    const description = get("description") || null;
    const images = get("images")
      ? get("images").split(/[\n,;|]/).map((url) => url.trim()).filter(Boolean).slice(0, 12)
      : [];

    const { variants, error: variantsError, group } = parseImportVariants(get("variants"));
    if (variantsError) errors.push(variantsError);
    // SIZE-2 S7a-3: the group's own messages (already with their cells).
    if (group) { errors.push(...group.errors); warnings.push(...group.warnings); }

    const categoryResult = categoryName ? resolveImportCategory(categories, categoryName) : null;
    const category = categoryResult?.category ?? null;
    const brand = brandName ? brandMap.get(AZ_LOWER(brandName)) ?? null : null;

    if (!name && !mergedFields.has("name")) fail("name", "Məhsul adı yoxdur");
    if (name.length > 160) fail("name", "Məhsul adı 160 simvoldan çox ola bilməz");
    // PRODUCT-ENTRY-P1 E8: the template's own sample row.
    if (name && importNameKey(name) === importNameKey(CATALOG_TEMPLATE_SAMPLE_NAME)) fail("name", IMPORT_SAMPLE_ROW_ERROR);
    if (description && description.length > 5000) fail("description", "Məhsul təsviri 5000 simvoldan çox ola bilməz");
    if (!isWellFormedSku(rawSku)) fail("sku", "Məhsul kodu yanlışdır");
    if (rawSku.length > 80 || sku.length > 80) fail("sku", "Məhsul kodu 80 simvoldan çox ola bilməz");
    if (!priceCell.reported && (!Number.isFinite(price) || price <= 0 || price > MAX_IMPORT_PRICE)) fail("price", "Qiymət müsbət və icazə verilən həddə olmalıdır");
    // PRODUCT-ENTRY-P1 E4: a warning only; the row is still imported.
    if (!priceCell.reported && Number.isFinite(price) && price >= IMPORT_HIGH_PRICE_FROM && price <= MAX_IMPORT_PRICE) warnings.push(importHighPriceWarning(formatPrice(price)));
    if (!discountCell.reported && discountPrice !== null && (!Number.isFinite(discountPrice) || discountPrice <= 0 || discountPrice >= price || discountPrice > MAX_IMPORT_PRICE)) {
      fail("discountPrice", "Endirimli qiymət əsas qiymətdən aşağı olmalıdır");
    }
    if (!categoryName) { if (!mergedFields.has("category")) fail("category", "Kateqoriya göstərilməyib"); }
    else if (categoryResult && "error" in categoryResult) fail("category", categoryResult.error);
    else if (categoryResult?.warning) warnings.push(categoryResult.warning);
    if (brandName && !brand) fail("brand", `Brend tapılmadı: ${brandName}`);
    if (!quantityCell.reported && parsedQuantity !== null && (!Number.isInteger(parsedQuantity) || parsedQuantity < 0 || parsedQuantity > 1_000_000)) {
      const from = errors.length;
      fail("quantity", IMPORT_STOCK_RANGE_ERROR);
      quantityErrors.push(...errors.slice(from));
    }
    if (!thresholdCell.reported && (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0)) {
      fail("lowStockThreshold", THRESHOLD_ERROR);
    }

    if (variants.length > MAX_IMPORT_VARIANTS_PER_PRODUCT) errors.push("Bir məhsul üçün maksimum 50 variant qəbul edilir");
    if (variants.length) {
      for (const [variantIndex, variant] of variants.entries()) {
        // A group names its variants itself; one without size and colour gets only the missing-options message below.
        if (!variant.name && !group) errors.push(`Variant ${variantIndex + 1}: ad yoxdur`);
        if (variant.name.length > 100) errors.push(`Variant ${variantIndex + 1}: ad 100 simvoldan çox ola bilməz`);
        if ((variant.sku?.length ?? 0) > 80) errors.push(`Variant ${variantIndex + 1}: məhsul kodu 80 simvoldan çox ola bilməz`);
        const variantSkuKey = normalizeSku(variant.sku);
        if (variantSkuKey) {
          // A code repeated inside the file is reported once for a group, with its cell (the codes check below).
          if ((group ? input.existingVariantSkuKeys?.has(variantSkuKey) : seenVariantSkus.has(variantSkuKey))) errors.push(`Variant ${variantIndex + 1}: məhsul kodu artıq mövcuddur və ya faylda təkrarlanır`);
          else seenVariantSkus.add(variantSkuKey);
        }
        if (!Object.keys(variant.options).length) errors.push(`Variant ${variantIndex + 1}: parametrlər yoxdur`);
        const vq = variant.quantity ?? 0;
        if (!Number.isInteger(vq) || vq < 0) errors.push(`Variant ${variantIndex + 1}: stok mənfi olmayan tam ədəd olmalıdır`);
        if (variant.price != null && (!Number.isFinite(variant.price) || (variant.price as number) <= 0 || (variant.price as number) > MAX_IMPORT_PRICE)) {
          errors.push(`Variant ${variantIndex + 1}: qiymət müsbət rəqəm olmalıdır`);
        }
        if (variant.discountPrice != null && (
          !Number.isFinite(variant.discountPrice)
          || variant.discountPrice <= 0
          || variant.discountPrice >= (variant.price ?? price)
          || variant.discountPrice > MAX_IMPORT_PRICE
        )) errors.push(`Variant ${variantIndex + 1}: endirimli qiymət əsas qiymətdən aşağı olmalıdır`);
        if ((variant.images?.length ?? 0) > 12 || (variant.images ?? []).some((url) => url.length > 500)) {
          errors.push(`Variant ${variantIndex + 1}: maksimum 12 və 500 simvoldan qısa şəkil ünvanı qəbul edilir`);
        }
        if ((variant.images ?? []).some((url) => !isImageUrlAllowed(url))) {
          errors.push(`Variant ${variantIndex + 1}: şəkil ünvanı təhlükəsiz deyil və ya mağazaya aid deyil`);
        }
      }
      if (!group && !errors.some((message) => message.startsWith("Variant"))) {
        try {
          assertUniqueVariantCombinations(variants);
        } catch {
          errors.push("Eyni variant kombinasiyası təkrarlanıb");
        }
      }
      // VARIANT-CHECK-1 B5: variants with different option names cannot all be chosen on the product page.
      if (new Set(variants.map((variant) => optionNamesKey(variant.options))).size > 1) errors.push(VARIANT_SAME_OPTION_KEYS_ERROR);
    }
    if (images.length > 12 || images.some((url) => url.length > 500)) {
      fail("images", "Məhsul üçün maksimum 12 və 500 simvoldan qısa şəkil ünvanı qəbul edilir");
    }
    if (images.some((url) => !isImageUrlAllowed(url))) {
      // SELLER-UPLOAD-CHECK-1 S12/S13: the routes pass their own text (admin N11, seller N12).
      fail("images", input.imageError ?? "Şəkil ünvanı təhlükəsiz deyil və ya mağazaya aid deyil");
    }

    let action: ImportAction = "create";
    let existingId: string | undefined;

    if (sku) {
      const key = normalizeSku(sku)!;
      if (seenSkus.has(key)) {
        fail("sku", importFileDuplicateCodeError(sku));
      }
      seenSkus.add(key);
      const match = existingBySku.get(key);
      if (mode === "create") {
        if (match) fail("sku", codeExistsError(sku));
      } else if (mode === "update") {
        if (!match) fail("sku", `Yeniləmək üçün məhsul kodu tapılmadı: ${sku}`);
        else {
          action = "update";
          existingId = match.id;
        }
      } else {
        if (match) {
          action = "update";
          existingId = match.id;
        }
      }
      if (action === "update") {
        // D: the stock cell of an existing product is not used, so its messages are not this row's errors.
        for (const message of quantityErrors) { const at = errors.indexOf(message); if (at >= 0) errors.splice(at, 1); }
      }
      if (action === "update" && variants.length) {
        errors.push(VARIANTS_NOT_UPDATED_ERROR);
      }
      // PRODUCT-ENTRY-P2 H3: an empty discount cell keeps the current discount; it must still be below the new price.
      const kept = action === "update" && discountPrice === null && !discountCell.reported && !priceCell.reported ? match?.discountPrice : null;
      if (kept !== null && kept !== undefined && Number.isFinite(price) && price > 0 && Number(String(kept)) >= price) {
        fail("discountPrice", "Endirimli qiymət əsas qiymətdən aşağı olmalıdır");
      }
    } else {
      // SIZE-2 S7a-3: a group's codes belong to its sizes. One that already is a code of this store or of an earlier row
      // refuses the group: a new product would be a copy of the existing one, and D5 forbids changing its variants.
      const codes = mode === "update" ? [] : group?.codes ?? [];
      for (const { code, prefix } of codes) {
        if (seenSkus.has(code)) errors.push(`${prefix}${importFileDuplicateCodeError(code)}`);
        seenSkus.add(code);
        if (existingBySku.has(code)) errors.push(prefix + (mode === "create" ? codeExistsError(code) : VARIANTS_NOT_UPDATED_ERROR));
      }
      if (mode === "update") {
        if (group) errors.push(VARIANTS_NOT_UPDATED_ERROR);
        else if (!skuCell.mark) fail("sku", SMALL_FIXES_2_TEXT.updateNeedsCode); // E4
      } else if (mode === "mixed" && !codes.length) {
        // SELLER-UPLOAD-CHECK-1 S4: no warning in "create" mode (the template says the code is optional).
        warnings.push(SMALL_FIXES_2_TEXT.noCodeNewProduct); // E5
      }
      // S16: a new product without a code whose name the store already has (the file's own repeats are marked in the
      // browser, where the whole file is known).
      if (mode !== "update" && name && existingNames.has(importNameKey(name))) warnings.push(IMPORT_DUPLICATE_NAME_WARNING);
    }
    // SIZE-1 S6 (Z7): a new product in a category that needs a size (it or its parent ticked) whose variants carry no
    // size. A warning only: the row is still imported, as a draft (publishing it needs the sizes, S3).
    if (category && importRowMissingSize({ action, requiresSize: categoryIdRequiresSize(categories, category.id), variants })) warnings.push(SIZE_1_TEXT.importWarning);

    const product: ImportProduct = {
      name,
      sku: sku || null,
      description,
      price,
      discountPrice,
      categoryId: category?.id ?? null,
      brandId: brand?.id ?? null,
      // D: null = the stock of an existing product stays as it is (every writer skips a null quantity).
      quantity: action === "update" ? null : (parsedQuantity ?? 0),
      // PRODUCT-ENTRY-P2 H3: an update row without a level keeps the current one (null).
      lowStockThreshold: action === "update" && !thresholdCell.present ? null : lowStockThreshold,
      variants,
      images,
    };

    return {
      index: index + 2,
      status: errors.length ? "INVALID" : warnings.length ? "WARNING" : "VALID",
      errors,
      warnings,
      action,
      product,
      existingId,
      ...(rowCells ? { excelRow: rowCells.row } : {}),
    };
  });
}
