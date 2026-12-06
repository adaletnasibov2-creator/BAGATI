/**
 * SIZE-2 S8 fixture: /products URLs that existed BEFORE the size filter and everything the app derives from them (links,
 * chips, panel count, robots rule, database condition). scripts/size-2-s8-2.test.ts compares the results with hashes
 * recorded from the code before S8-2 (commit 89cb625). Never change a URL or a hash to make that test pass.
 */
import { createHash } from "node:crypto";
import { activePanelFilterCount, catalogClearFiltersHref, catalogFilterChips, catalogHref, catalogListIndexing, catalogSearchParamsWithoutCategory, parseCatalogFilters, type CatalogListState } from "@/lib/catalog-filters";
import { categoryFilterHref } from "@/lib/category-filter-href";
import { normalizeSearchCatalogSort } from "@/lib/catalog-sort";
import { publicProductCatalogCandidateWhere } from "@/lib/public-product-catalog";

export const OLD_CATALOG_URLS = [
  "", "city=baki", "city=yoxdur", "category=geyim", "category=geyim&city=baki", "category=kisi-geyimi&store=s1", "store=s1",
  "q=k%C3%B6yn%C9%99k", "q=koynek&category=geyim&sort=newest", "q=koynek&sort=price_asc&cursor=abc", "sort=price_desc", "sort=name&city=baki", "sort=bogus",
  "minPrice=10", "maxPrice=12%2C5", "minPrice=50&maxPrice=10", "minPrice=abc&maxPrice=-5", "stock=1", "stock=0", "minPrice=5&maxPrice=90&stock=1&category=geyim&store=s1&city=baki&sort=price_asc",
  "category=geyim&minPrice=5", "category=geyim&stock=1&cursor=xyz", "cursor=xyz", "minPrice=&maxPrice=&q=&sort=", "utm_source=x&category=geyim", "colour=qara&category=geyim",
] as const;

const NOW = new Date("2026-12-06T12:00:00.000Z");
const FIELDS = { inventory: { fields: { reserved: "RESERVED" } } } as never;

/** Everything derived from one URL, as plain JSON. */
export function describeCatalogUrl(query: string): unknown {
  const params: Record<string, string> = Object.fromEntries(new URLSearchParams(query));
  const filters = parseCatalogFilters(params);
  const q = params.q || null;
  const state: CatalogListState = { q, city: params.city, category: params.category, store: params.store, sort: normalizeSearchCatalogSort(params.sort, Boolean(q)), filters };
  const link = { path: "/products", params: [...catalogSearchParamsWithoutCategory(state)] };
  return {
    filters, href: catalogHref(state), next: catalogHref(state, "CURSOR"), clear: catalogClearFiltersHref(state), chips: catalogFilterChips(state), count: activePanelFilterCount(filters),
    indexing: catalogListIndexing({ ...state, cursor: params.cursor }), categoryLinks: [categoryFilterHref(link, null), categoryFilterHref(link, "geyim")],
    where: publicProductCatalogCandidateWhere({ citySlug: params.city, storeId: params.store, categorySlug: params.category, query: q, searchFields: "catalog", minPrice: filters.minPrice, maxPrice: filters.maxPrice, inStock: filters.inStock }, NOW, FIELDS),
    similar: publicProductCatalogCandidateWhere({ citySlug: params.city, storeId: params.store, categorySlug: params.category, onlyIds: ["a", "b"], minPrice: filters.minPrice, maxPrice: filters.maxPrice, inStock: filters.inStock }, NOW, FIELDS),
    api: publicProductCatalogCandidateWhere({ citySlug: params.city, categorySlug: params.category, query: q ?? undefined, searchFields: "name" }, NOW),
  };
}

export const catalogUrlHash = (query: string) => createHash("sha256").update(JSON.stringify(describeCatalogUrl(query))).digest("hex").slice(0, 12);
