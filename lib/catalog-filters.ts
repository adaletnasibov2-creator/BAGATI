/**
 * SEARCH-FILTERS-1: the product list's URL filters (price range, in stock) and everything derived from them: parsing
 * and clamping, the links that keep or drop a filter, the chips, and the robots rule. Pure (no database, no React).
 *
 * URL parameters: minPrice, maxPrice (AZN, "12", "12.5" or "12,50"; at most 2 decimals; 0 to the price cap), stock=1.
 * Anything else is ignored (the filter is simply off); min > max are swapped. Values are normalised ("12,5" -> "12.50")
 * and only ever reach Prisma as parameters (lib/public-product-catalog.ts), never as SQL text.
 *
 * SIZE-2 S8-2: size=<key>, repeatable (lib/catalog-sizes.ts). `sizes` is present only when a size is chosen AND the category
 * has the size filter; the page removes it otherwise (withCatalogSizes), so every other URL keeps exactly its old result.
 */
import type { Metadata } from "next";
import { parseCatalogSizes, sizeKeyLabel } from "@/lib/catalog-sizes";
import { defaultCatalogSort, type ProductCatalogSort } from "@/lib/catalog-sort";

/** Same cap as product prices (lib/admin-store-product-publishing.ts MAX_PRICE, lib/product-import.ts). */
export const CATALOG_PRICE_MAX = 9_999_999_999.99;
const PRICE_PATTERN = /^\d{1,10}(?:\.\d{1,2})?$/;

/** Owner-approved texts (SEARCH-FILTERS-1 T1, T2, T4-T20). No other new visible text is added. */
export const CATALOG_FILTER_TEXTS = {
  sortPriceAsc: "Ucuzdan bahaya", // T1
  sortPriceDesc: "Bahadan ucuza", // T2
  panel: "Filtrlər", // T4
  panelWithCount: (count: number) => `Filtrlər (${count})`, // T5
  priceLegend: "Qiymət, ₼", // T6
  minLabel: "Ən az", // T7
  maxLabel: "Ən çox", // T8
  minPlaceholder: "0", // T9
  maxPlaceholder: "Limitsiz", // T10
  inStock: "Yalnız stokda olanlar", // T11
  apply: "Tətbiq et", // T12
  clear: "Filtrləri təmizlə", // T13
  priceBoth: (min: string, max: string) => `Qiymət: ${min}–${max} ₼`, // T14
  priceFrom: (min: string) => `Qiymət: ${min} ₼-dan`, // T15
  priceTo: (max: string) => `Qiymət: ${max} ₼-a qədər`, // T16
  stockChip: "Stokda var", // T17
  removeChip: (chip: string) => `${chip} filtrini sil`, // T18
  sortLabel: "Sıralama", // T19
  chipList: "Seçilmiş filtrlər", // T20
} as const;

/** Owner-approved texts of the size filter (SIZE-2 F1, F3, F5). */
export const CATALOG_SIZE_TEXTS = {
  legend: "Ölçü", // F1
  chip: (sizes: string) => `Ölçü: ${sizes}`, // F3
  hint: "Yalnız stokda olan ölçülər göstərilir.", // F5
} as const;

export type CatalogFilters = { minPrice: string | null; maxPrice: string | null; inStock: boolean; /** Size keys; absent = no size filter. */ sizes?: string[] };

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** "12" / "12.5" / "12,50" -> "12.50"; anything else (empty, letters, negative, 3 decimals, over the cap) -> null. */
export function parseCatalogPrice(value: string | string[] | undefined): string | null {
  const raw = first(value);
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(",", ".");
  if (!text || text.length > 13 || !PRICE_PATTERN.test(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0 || amount > CATALOG_PRICE_MAX) return null;
  return amount.toFixed(2);
}

/** The same filters with these sizes; an empty list leaves the size filter out. */
export function withCatalogSizes(filters: CatalogFilters, sizes: readonly string[]): CatalogFilters {
  const { minPrice, maxPrice, inStock } = filters;
  return { minPrice, maxPrice, inStock, ...(sizes.length ? { sizes: [...sizes] } : {}) };
}

export function parseCatalogFilters(params: { minPrice?: string | string[]; maxPrice?: string | string[]; stock?: string | string[]; size?: string | string[] }): CatalogFilters {
  let minPrice = parseCatalogPrice(params.minPrice);
  let maxPrice = parseCatalogPrice(params.maxPrice);
  if (minPrice !== null && maxPrice !== null && Number(minPrice) > Number(maxPrice)) [minPrice, maxPrice] = [maxPrice, minPrice];
  return withCatalogSizes({ minPrice, maxPrice, inStock: first(params.stock) === "1" }, parseCatalogSizes(params.size));
}

/** D5: whole amounts without ".00" ("10"), cents kept when present ("12.50"). */
export function formatChipAmount(value: string): string {
  return value.endsWith(".00") ? value.slice(0, -3) : value;
}

/** SEARCH-QUALITY-1 approved texts (owner, 2026-12-02): T1 sort option (only with a search word), T2 similar products. */
export const SEARCH_QUALITY_TEXTS = {
  sortRelevance: "Ən uyğun", // T1
  similarHeading: (q: string) => `“${q}” üçün dəqiq nəticə tapılmadı. Oxşar məhsullar:`, // T2
} as const;

export type CatalogListState = {
  q?: string | null;
  city?: string | null;
  category?: string | null;
  store?: string | null;
  sort: ProductCatalogSort;
  filters: CatalogFilters;
};

/** The /products query string in a fixed order; the default sort and empty values are left out. */
export function catalogSearchParams(state: CatalogListState, cursor?: string | null): URLSearchParams {
  const query = new URLSearchParams();
  if (state.q) query.set("q", state.q);
  if (state.city) query.set("city", state.city);
  if (state.category) query.set("category", state.category);
  if (state.store) query.set("store", state.store);
  if (state.filters.minPrice !== null) query.set("minPrice", state.filters.minPrice);
  if (state.filters.maxPrice !== null) query.set("maxPrice", state.filters.maxPrice);
  if (state.filters.inStock) query.set("stock", "1");
  for (const size of state.filters.sizes ?? []) query.append("size", size);
  // SEARCH-QUALITY-1: with a search word the default is "relevance", so "newest" is then written out.
  if (state.sort !== defaultCatalogSort(Boolean(state.q))) query.set("sort", state.sort);
  if (cursor) query.set("cursor", cursor);
  return query;
}

/** The same parameters without category and cursor, for the category tree links (which add their own category). */
export function catalogSearchParamsWithoutCategory(state: CatalogListState): Array<[string, string]> {
  return [...catalogSearchParams({ ...state, category: null })];
}

export function catalogHref(state: CatalogListState, cursor?: string | null): string {
  const query = catalogSearchParams(state, cursor);
  return `/products${query.size ? `?${query.toString()}` : ""}`;
}

/** Filters in the "Filtrlər" panel that are on (price counts once, sizes count once). */
export function activePanelFilterCount(filters: CatalogFilters): number {
  return (filters.minPrice !== null || filters.maxPrice !== null ? 1 : 0) + (filters.inStock ? 1 : 0) + (filters.sizes?.length ? 1 : 0);
}

export type CatalogChip = { key: "price" | "stock" | "size"; label: string; removeLabel: string; href: string };

/** Removable chips: price (one chip for the range), stock and size (one chip for all sizes). Each link drops only its own filter and the cursor. */
export function catalogFilterChips(state: CatalogListState): CatalogChip[] {
  const chips: CatalogChip[] = [];
  const { minPrice, maxPrice, inStock } = state.filters;
  if (minPrice !== null || maxPrice !== null) {
    const label = minPrice !== null && maxPrice !== null
      ? CATALOG_FILTER_TEXTS.priceBoth(formatChipAmount(minPrice), formatChipAmount(maxPrice))
      : minPrice !== null ? CATALOG_FILTER_TEXTS.priceFrom(formatChipAmount(minPrice)) : CATALOG_FILTER_TEXTS.priceTo(formatChipAmount(maxPrice!));
    chips.push({ key: "price", label, removeLabel: CATALOG_FILTER_TEXTS.removeChip(label), href: catalogHref({ ...state, filters: { ...state.filters, minPrice: null, maxPrice: null } }) });
  }
  if (inStock) {
    const label = CATALOG_FILTER_TEXTS.stockChip;
    chips.push({ key: "stock", label, removeLabel: CATALOG_FILTER_TEXTS.removeChip(label), href: catalogHref({ ...state, filters: { ...state.filters, inStock: false } }) });
  }
  if (state.filters.sizes?.length) {
    const label = CATALOG_SIZE_TEXTS.chip(state.filters.sizes.map(sizeKeyLabel).join(", "));
    chips.push({ key: "size", label, removeLabel: CATALOG_FILTER_TEXTS.removeChip(label), href: catalogHref({ ...state, filters: withCatalogSizes(state.filters, []) }) });
  }
  return chips;
}

/** "Filtrləri təmizlə": drops price, stock, size and store; keeps search, city, category and sort. */
export function catalogClearFiltersHref(state: CatalogListState): string {
  return catalogHref({ ...state, store: null, filters: { minPrice: null, maxPrice: null, inStock: false } });
}

/**
 * D4 robots rule for /products (category pages keep their own canonical, lib/category-seo.ts):
 * - "search": a search (q) -> noindex, follow, no canonical;
 * - "filtered": no category and any of store, price, stock, a non-default sort or a page cursor -> noindex, follow;
 * - "size" (SIZE-2 D10): a category with a chosen size -> noindex, follow; canonical stays the base category page;
 * - "category": a category without search -> the existing category metadata (canonical to the base category page);
 * - "plain": /products itself -> canonical /products.
 * `city` alone is NOT a filter here: the header city selector (components/city-selector.tsx) adds ?city=<default>
 * to every list URL in the browser, so counting it would turn plain /products into noindex after hydration.
 */
export function catalogListIndexing(state: CatalogListState & { cursor?: string | null }): "search" | "filtered" | "size" | "category" | "plain" {
  if (state.q) return "search";
  if (state.category) return state.filters.sizes?.length ? "size" : "category";
  const filtered = Boolean(state.store || state.cursor || state.sort !== "newest"
    || state.filters.minPrice !== null || state.filters.maxPrice !== null || state.filters.inStock);
  return filtered ? "filtered" : "plain";
}

export const CATALOG_NOINDEX: Pick<Metadata, "robots"> = { robots: { index: false, follow: true } };
