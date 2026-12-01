import { assertUniqueVariantCombinations } from "@/lib/product-variants";
import { parseCategoryPath } from "@/lib/category-tree";
import { isWellFormedSku, normalizeSku } from "@/lib/sku-normalization";
import {
  IMPORT_DUPLICATE_NAME_WARNING,
  IMPORT_PRICE_FORMAT_ERROR,
  IMPORT_STOCK_FORMAT_ERROR,
  importCategorySuggestion,
  importNameKey,
  parseImportInteger,
  parseImportPrice,
  suggestImportCategory,
} from "@/lib/catalog-import-values";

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
  quantity: number | null;
  lowStockThreshold: number;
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
};

/** parentId: null/undefined = top-level. Pass parentId so "Üst > Alt" paths and the subcategory warning work. */
export type ImportCategory = { id: string; name: string; slug: string; parentId?: string | null };

export type ImportCategoryResolution =
  | { category: ImportCategory; warning: string | null }
  | { category: null; error: string };

/**
 * Maps the CSV category cell to a category (active categories only are passed in):
 * - "Üst > Alt" path (names or slugs on either side), or a single slug or name (slug first; slugs are unique).
 * - A name used by two categories is ambiguous and must be written as a path.
 * - A top-level that has subcategories is accepted with a warning (owner decision 2026-11-15).
 * - Unknown stays an error, as before.
 */
export function resolveImportCategory(categories: readonly ImportCategory[], value: string): ImportCategoryResolution {
  const raw = value.trim();
  const parts = parseCategoryPath(raw);
  if (!parts) return { category: null, error: `Kateqoriya yolu yanlışdır: ${raw} ("Üst > Alt" yazın)` };
  const matches = (item: ImportCategory, key: string) => AZ_LOWER(item.slug) === AZ_LOWER(key) || AZ_LOWER(item.name) === AZ_LOWER(key);
  const tops = categories.filter((item) => !item.parentId);
  let category: ImportCategory | null = null;
  if (parts.length === 2) {
    const parent = tops.find((item) => AZ_LOWER(item.slug) === AZ_LOWER(parts[0])) ?? tops.find((item) => matches(item, parts[0]));
    const children = parent ? categories.filter((item) => item.parentId === parent.id) : [];
    category = children.find((item) => AZ_LOWER(item.slug) === AZ_LOWER(parts[1])) ?? children.find((item) => matches(item, parts[1])) ?? null;
  } else {
    const bySlug = categories.find((item) => AZ_LOWER(item.slug) === AZ_LOWER(parts[0]));
    if (bySlug) category = bySlug;
    else {
      const byName = categories.filter((item) => AZ_LOWER(item.name) === AZ_LOWER(parts[0]));
      if (byName.length > 1) return { category: null, error: `Kateqoriya adı birmənalı deyil: ${raw} ("Üst > Alt" yazın)` };
      category = byName[0] ?? null;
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
export type ImportBrand = { id: string; name: string };
/** `name` (SELLER-UPLOAD-CHECK-1 S16) is passed where all of the store's products are loaded; otherwise omitted. */
export type ImportExistingProduct = { id: string; sku: string | null; name?: string | null; inventory?: { quantity: number; reserved: number } | null };

export class ImportInventoryReservationError extends Error {
  constructor() {
    super("IMPORT_STOCK_BELOW_RESERVED");
    this.name = "ImportInventoryReservationError";
  }
}

const AZ_LOWER = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("az-AZ");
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

/** Parse a variants cell (JSON string) into normalized variant drafts. */
export function parseImportVariants(raw: string): { variants: ImportVariant[]; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { variants: [], error: null };
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return { variants: [], error: "Variant məlumatlarının formatı yanlışdır" };
  }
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
    const get = (key: string) => {
      const column = mapping[key];
      return column ? String(row[column] ?? "").trim() : "";
    };

    const name = get("name");
    // SELLER-UPLOAD-CHECK-1 S1: strict formats (lib/catalog-import-values.ts); "1,250" is no longer read as 1.25.
    const priceRaw = get("price");
    const parsedPrice = priceRaw ? parseImportPrice(priceRaw) : null;
    const priceFormatBad = Boolean(priceRaw) && parsedPrice === null;
    const price = parsedPrice ?? (priceRaw ? Number.NaN : 0);
    const discountRaw = get("discountPrice");
    const parsedDiscount = discountRaw ? parseImportPrice(discountRaw) : null;
    const discountFormatBad = Boolean(discountRaw) && parsedDiscount === null;
    const discountPrice = discountRaw ? (parsedDiscount ?? Number.NaN) : null;
    const quantityRaw = mapping.quantity ? get("quantity") : "";
    const quantityParsed = quantityRaw ? parseImportInteger(quantityRaw) : null;
    const quantityFormatBad = Boolean(quantityRaw) && quantityParsed === null;
    const parsedQuantity = quantityRaw ? (quantityParsed ?? Number.NaN) : null;
    const thresholdRaw = get("lowStockThreshold");
    const lowStockThreshold = thresholdRaw ? (parseImportInteger(thresholdRaw) ?? Number.NaN) : 5;
    const rawSku = mapping.sku ? String(row[mapping.sku] ?? "") : "";
    const sku = normalizeSku(rawSku) ?? "";
    const categoryName = get("category");
    const brandName = get("brand");
    const description = get("description") || null;
    const images = get("images")
      ? get("images").split(/[\n,;|]/).map((url) => url.trim()).filter(Boolean).slice(0, 12)
      : [];

    const { variants, error: variantsError } = parseImportVariants(get("variants"));
    if (variantsError) errors.push(variantsError);

    const categoryResult = categoryName ? resolveImportCategory(categories, categoryName) : null;
    const category = categoryResult?.category ?? null;
    const brand = brandName ? brandMap.get(AZ_LOWER(brandName)) ?? null : null;

    if (!name) errors.push("Məhsul adı yoxdur");
    if (name.length > 160) errors.push("Məhsul adı 160 simvoldan çox ola bilməz");
    if (description && description.length > 5000) errors.push("Məhsul təsviri 5000 simvoldan çox ola bilməz");
    if (!isWellFormedSku(rawSku)) errors.push("Məhsul kodu yanlışdır");
    if (rawSku.length > 80 || sku.length > 80) errors.push("Məhsul kodu 80 simvoldan çox ola bilməz");
    if (priceFormatBad) errors.push(IMPORT_PRICE_FORMAT_ERROR);
    else if (!Number.isFinite(price) || price <= 0 || price > MAX_IMPORT_PRICE) errors.push("Qiymət müsbət və icazə verilən həddə olmalıdır");
    if (discountFormatBad) errors.push(IMPORT_PRICE_FORMAT_ERROR);
    else if (discountPrice !== null && (!Number.isFinite(discountPrice) || discountPrice <= 0 || discountPrice >= price || discountPrice > MAX_IMPORT_PRICE)) {
      errors.push("Endirimli qiymət əsas qiymətdən aşağı olmalıdır");
    }
    if (!categoryName) errors.push("Kateqoriya göstərilməyib");
    else if (categoryResult && "error" in categoryResult) errors.push(categoryResult.error);
    else if (categoryResult?.warning) warnings.push(categoryResult.warning);
    if (brandName && !brand) errors.push(`Brend tapılmadı: ${brandName}`);
    if (quantityFormatBad) errors.push(IMPORT_STOCK_FORMAT_ERROR);
    else if (parsedQuantity !== null && (!Number.isInteger(parsedQuantity) || parsedQuantity < 0 || parsedQuantity > 1_000_000)) errors.push("Stok sıfır və ya müsbət tam ədəd olmalıdır");
    if (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0) {
      errors.push("Az stok həddi mənfi olmayan tam ədəd olmalıdır");
    }

    if (variants.length > 50) errors.push("Bir məhsul üçün maksimum 50 variant qəbul edilir");
    if (variants.length) {
      for (const [variantIndex, variant] of variants.entries()) {
        if (!variant.name) errors.push(`Variant ${variantIndex + 1}: ad yoxdur`);
        if (variant.name.length > 100) errors.push(`Variant ${variantIndex + 1}: ad 100 simvoldan çox ola bilməz`);
        if ((variant.sku?.length ?? 0) > 80) errors.push(`Variant ${variantIndex + 1}: məhsul kodu 80 simvoldan çox ola bilməz`);
        const variantSkuKey = normalizeSku(variant.sku);
        if (variantSkuKey) {
          if (seenVariantSkus.has(variantSkuKey)) errors.push(`Variant ${variantIndex + 1}: məhsul kodu artıq mövcuddur və ya faylda təkrarlanır`);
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
      if (!errors.some((message) => message.startsWith("Variant"))) {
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
      errors.push("Məhsul üçün maksimum 12 və 500 simvoldan qısa şəkil ünvanı qəbul edilir");
    }
    if (images.some((url) => !isImageUrlAllowed(url))) {
      // SELLER-UPLOAD-CHECK-1 S12/S13: the routes pass their own text (admin N11, seller N12).
      errors.push(input.imageError ?? "Şəkil ünvanı təhlükəsiz deyil və ya mağazaya aid deyil");
    }

    let action: ImportAction = "create";
    let existingId: string | undefined;

    if (sku) {
      const key = normalizeSku(sku)!;
      if (seenSkus.has(key)) {
        errors.push(`Faylda məhsul kodu təkrarlanır: ${sku}`);
      }
      seenSkus.add(key);
      const match = existingBySku.get(key);
      if (mode === "create") {
        if (match) errors.push(`Məhsul kodu artıq mövcuddur: ${sku}`);
      } else if (mode === "update") {
        if (!match) errors.push(`Yeniləmək üçün məhsul kodu tapılmadı: ${sku}`);
        else {
          action = "update";
          existingId = match.id;
          if (match.inventory && parsedQuantity !== null && parsedQuantity < match.inventory.reserved) {
            errors.push("Yeni stok miqdarı rezerv edilmiş stokdan az ola bilməz");
          }
        }
      } else {
        if (match) {
          action = "update";
          existingId = match.id;
          if (match.inventory && parsedQuantity !== null && parsedQuantity < match.inventory.reserved) {
            errors.push("Yeni stok miqdarı rezerv edilmiş stokdan az ola bilməz");
          }
        }
      }
      if (action === "update" && variants.length) {
        errors.push("Mövcud məhsul variantları idxalla yenilənmir; məhsulun redaktə səhifəsindən istifadə edin");
      }
    } else {
      if (mode === "update") {
        errors.push("Yeniləmə rejimi SKU tələb edir (ad görə birləşdirmə edilmir)");
      } else if (mode === "mixed") {
        // SELLER-UPLOAD-CHECK-1 S4: no warning in "create" mode (the template says the code is optional).
        warnings.push("SKU qeyd edilməyib; yeni məhsul yaradılacaq");
      }
      // S16: a new product without a code whose name the store already has (the file's own repeats are marked in the
      // browser, where the whole file is known).
      if (mode !== "update" && name && existingNames.has(importNameKey(name))) warnings.push(IMPORT_DUPLICATE_NAME_WARNING);
    }

    const product: ImportProduct = {
      name,
      sku: sku || null,
      description,
      price,
      discountPrice,
      categoryId: category?.id ?? null,
      brandId: brand?.id ?? null,
      quantity: action === "update" ? parsedQuantity : (parsedQuantity ?? 0),
      lowStockThreshold,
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
    };
  });
}
