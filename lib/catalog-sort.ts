/**
 * Product list sorts. SEARCH-FILTERS-1 adds the two price sorts on "listPrice" (the price without a campaign, kept by
 * a database trigger; see prisma/schema.prisma). A product in an active campaign is placed by that regular price.
 * Unknown values fall back to "newest".
 */
export type ProductCatalogSort = "newest" | "name" | "price_asc" | "price_desc";

export const PRODUCT_CATALOG_SORTS: readonly ProductCatalogSort[] = ["newest", "name", "price_asc", "price_desc"];

export function normalizeProductCatalogSort(value?: string): ProductCatalogSort {
  return value === "name" || value === "price_asc" || value === "price_desc" ? value : "newest";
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
  return [{ createdAt: "desc" }, { id: "desc" }];
}
