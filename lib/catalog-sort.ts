/**
 * Product list sorts. SEARCH-FILTERS-1 adds the two price sorts on "listPrice" (the price without a campaign, kept by
 * a database trigger; see prisma/schema.prisma). A product in an active campaign is placed by that regular price.
 * Unknown values fall back to "newest".
 *
 * SEARCH-QUALITY-1: "relevance" ("Ən uyğun") exists only on /products with a search word, where it is the default
 * (normalizeSearchCatalogSort). normalizeProductCatalogSort (store page, APIs) never returns it.
 */
export type ProductCatalogSort = "newest" | "name" | "price_asc" | "price_desc" | "relevance";

export const PRODUCT_CATALOG_SORTS: readonly ProductCatalogSort[] = ["newest", "name", "price_asc", "price_desc"];

export function normalizeProductCatalogSort(value?: string): ProductCatalogSort {
  return value === "name" || value === "price_asc" || value === "price_desc" ? value : "newest";
}

/** /products: with a search word the default (and any unknown value) is "relevance"; without one, as before. */
export function normalizeSearchCatalogSort(value: string | undefined, hasSearch: boolean): ProductCatalogSort {
  if (!hasSearch) return normalizeProductCatalogSort(value);
  return value === "newest" || value === "name" || value === "price_asc" || value === "price_desc" ? value : "relevance";
}

/** The sort a /products URL leaves out (lib/catalog-filters.ts): "relevance" with a search word, else "newest". */
export function defaultCatalogSort(hasSearch: boolean): ProductCatalogSort {
  return hasSearch ? "relevance" : "newest";
}

export function isPriceSort(sort: ProductCatalogSort): sort is "price_asc" | "price_desc" {
  return sort === "price_asc" || sort === "price_desc";
}

export type ProductCatalogOrderBy =
  | [{ name: "asc" | "desc" }, { id: "asc" | "desc" }]
  | [{ createdAt: "asc" | "desc" }, { id: "asc" | "desc" }]
  | [{ listPrice: "asc" | "desc" }, { id: "asc" | "desc" }];

export function productCatalogOrderBy(sort: "name"): [{ name: "asc" }, { id: "asc" }];
export function productCatalogOrderBy(sort: "newest"): [{ createdAt: "desc" }, { id: "desc" }];
export function productCatalogOrderBy(sort: ProductCatalogSort): ProductCatalogOrderBy;
export function productCatalogOrderBy(sort: ProductCatalogSort): ProductCatalogOrderBy {
  if (sort === "name") return [{ name: "asc" }, { id: "asc" }];
  if (sort === "price_asc") return [{ listPrice: "asc" }, { id: "asc" }];
  if (sort === "price_desc") return [{ listPrice: "desc" }, { id: "desc" }];
  // "relevance": inside one bucket the newest first (lib/public-product-catalog.ts walks the buckets).
  return [{ createdAt: "desc" }, { id: "desc" }];
}
