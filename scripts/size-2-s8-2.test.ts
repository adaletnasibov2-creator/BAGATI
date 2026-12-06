import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { activePanelFilterCount, catalogClearFiltersHref, catalogFilterChips, catalogHref, catalogListIndexing, catalogSearchParamsWithoutCategory, CATALOG_SIZE_TEXTS, parseCatalogFilters, withCatalogSizes, type CatalogListState } from "@/lib/catalog-filters";
import { CATALOG_SIZE_MAX_LENGTH, CATALOG_SIZE_MAX_VALUES, compareSizeKeys, isOfferedSizeKey, parseCatalogSizes, sizeKeyLabel, sizesToSearch } from "@/lib/catalog-sizes";
import { loadOfferedSizes, sizeDistinctQuery, sizeFilterCategory, sizeProbeQuery, SIZE_FACET_CACHE_MAX_KEYS, SIZE_FACET_CACHE_TTL_MS } from "@/lib/catalog-size-facets";
import { categoryFilterHref } from "@/lib/category-filter-href";
import type { CategoryRow } from "@/lib/category-tree";
import { createPrismaPublicProductCatalogSelectClient, findPublicProductCatalogPage, publicProductCatalogCandidateWhere } from "@/lib/public-product-catalog";
import { countPublicProductsForApi } from "@/lib/public-products-api";
import { categoryRowSelect, toPublicTree } from "@/lib/public-category-tree";
import { suggestedVariantValues } from "@/lib/vendor-variant-suggestions";
import { sizeValueKey } from "@/lib/variant-option-keys";
import { catalogUrlHash, OLD_CATALOG_URLS } from "./size-2-s8-old-urls";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const NOW = new Date("2026-12-06T12:00:00Z");
const FIELDS = { inventory: { fields: { reserved: "RESERVED" } } } as never;

// ------------------------------------------------------------------------------------------------ old URLs: no change

/** Recorded with the code BEFORE S8-2 (commit 89cb625); see scripts/size-2-s8-old-urls.ts. */
const BEFORE: Record<string, string> = {
  "": "966931036b10", "city=baki": "de03a036c342", "city=yoxdur": "2c959bab2b25", "category=geyim": "672891c7aa57", "category=geyim&city=baki": "ad6201d30ae8",
  "category=kisi-geyimi&store=s1": "ab48a6acb0de", "store=s1": "e3f431a29a66", "q=k%C3%B6yn%C9%99k": "1bba27c4f480", "q=koynek&category=geyim&sort=newest": "2389d68f6b36",
  "q=koynek&sort=price_asc&cursor=abc": "5babdccf5101", "sort=price_desc": "b3bffc6e8a63", "sort=name&city=baki": "77f0a1b12670", "sort=bogus": "966931036b10",
  "minPrice=10": "7293454769ae", "maxPrice=12%2C5": "f87254fcda6c", "minPrice=50&maxPrice=10": "1e5699804642", "minPrice=abc&maxPrice=-5": "966931036b10", "stock=1": "e0541011999c", "stock=0": "966931036b10",
  "minPrice=5&maxPrice=90&stock=1&category=geyim&store=s1&city=baki&sort=price_asc": "8634feaa0f34", "category=geyim&minPrice=5": "f67e44736aca", "category=geyim&stock=1&cursor=xyz": "fbaaed6ea157",
  "cursor=xyz": "9dc043d70af4", "minPrice=&maxPrice=&q=&sort=": "966931036b10", "utm_source=x&category=geyim": "672891c7aa57", "colour=qara&category=geyim": "672891c7aa57",
};

test("REGRESSION: every old URL gives the same filters, links, chips, robots rule and database condition as before", () => {
  assert.deepEqual(Object.keys(BEFORE), [...OLD_CATALOG_URLS]);
  for (const url of OLD_CATALOG_URLS) assert.equal(catalogUrlHash(url), BEFORE[url], `/products?${url}`);
});

// --------------------------------------------------------------------------------------------------------------- parse

test("?size=: any spelling becomes the key, one or several, no repeats, one fixed order", () => {
  assert.deepEqual(parseCatalogSizes("XL"), ["xl"]);
  assert.deepEqual(parseCatalogSizes(["38", "xl", "S", "xL", "2XL", "Tək ölçü", "104", "one size"]), ["s", "xl", "xxl", "38", "104", "tek olcu"]);
  assert.deepEqual(parseCatalogSizes(["m", "s"]), parseCatalogSizes(["s", "m"]));
  for (const size of [...suggestedVariantValues("Ölçü"), "35", "46", "Tək ölçü"]) assert.deepEqual(parseCatalogSizes(size), [sizeValueKey(size)]);
});

test("invalid values are ignored; at most 10 values of at most 20 characters", () => {
  for (const bad of [undefined, null, "", "  ", "x".repeat(21), "<b>m</b>", "m'--", "%", "m&x=1", "\u0000", "-", [] as string[], [{} as never, 5 as never]]) assert.deepEqual(parseCatalogSizes(bad as never), [], String(bad));
  assert.deepEqual(parseCatalogSizes(["", "m", "<script>"]), ["m"]);
  assert.deepEqual(parseCatalogSizes("x".repeat(20)), ["x".repeat(20)]);
  const many = parseCatalogSizes(Array.from({ length: 300 }, (_, i) => String(i + 1)));
  assert.deepEqual([many.length, CATALOG_SIZE_MAX_VALUES, CATALOG_SIZE_MAX_LENGTH], [10, 10, 20]);
});

test("offered sizes: letters, 1-999 and one size; order and labels for buyers", () => {
  assert.deepEqual(["xs", "xxxl", "38", "999", "tek olcu"].map(isOfferedSizeKey), [true, true, true, true, true]);
  assert.deepEqual(["42-44", "s/m", "medium", "038", "0", "1000", "xxs", ""].map(isOfferedSizeKey), Array(8).fill(false));
  assert.deepEqual(["tek olcu", "104", "xxl", "9", "s", "42-44", "38", "xs"].sort(compareSizeKeys), ["xs", "s", "xxl", "9", "38", "104", "tek olcu", "42-44"]);
  assert.deepEqual(["xs", "xxl", "38", "tek olcu", "42-44"].map(sizeKeyLabel), ["XS", "XXL", "38", "Tək ölçü", "42-44"]);
});

test("which sizes are searched: only what the category offers; nothing offered = nothing matches; no filter there = undefined", () => {
  assert.equal(sizesToSearch([], ["m"]), undefined);
  assert.equal(sizesToSearch(["m"], null), undefined, "a category without the size filter ignores ?size=");
  assert.deepEqual(sizesToSearch(["m", "38"], ["s", "m"]), ["m"]);
  assert.deepEqual(sizesToSearch(["38"], ["s", "m"]), []);
  assert.deepEqual(sizesToSearch(["38"], []), []);
});

// ---------------------------------------------------------------------------------------------- links, chips, robots

const state = (over: Partial<CatalogListState> = {}): CatalogListState => ({ q: null, city: "baki", category: "geyim", store: "s1", sort: "price_asc", filters: parseCatalogFilters({ minPrice: "5", stock: "1", size: ["XL", "m"] }), ...over });

test("links: size after stock and before sort, repeated; chip F3 with the existing remove label; clear drops it", () => {
  const full = state();
  assert.equal(catalogHref(full, "CUR"), "/products?city=baki&category=geyim&store=s1&minPrice=5.00&stock=1&size=m&size=xl&sort=price_asc&cursor=CUR");
  const chips = catalogFilterChips(full);
  assert.deepEqual(chips.map((chip) => chip.key), ["price", "stock", "size"]);
  assert.deepEqual([chips[2].label, chips[2].removeLabel, chips[2].href], ["Ölçü: M, XL", "Ölçü: M, XL filtrini sil", "/products?city=baki&category=geyim&store=s1&minPrice=5.00&stock=1&sort=price_asc"]);
  assert.match(chips[0].href, /size=m&size=xl/, "removing the price keeps the sizes");
  assert.equal(catalogClearFiltersHref(full), "/products?city=baki&category=geyim&sort=price_asc");
  assert.equal(CATALOG_SIZE_TEXTS.chip("M"), "Ölçü: M");
  assert.equal(activePanelFilterCount(full.filters), 3);
  assert.equal(activePanelFilterCount(parseCatalogFilters({ size: ["m", "l", "xl"] })), 1, "all sizes are one filter");
});

test("category links keep every chosen size; 'all categories' drops them", () => {
  const link = { path: "/products", params: [...catalogSearchParamsWithoutCategory(state())] };
  assert.equal(categoryFilterHref(link, "ayaqqabi"), "/products?category=ayaqqabi&city=baki&store=s1&minPrice=5.00&stock=1&size=m&size=xl&sort=price_asc");
  assert.equal(categoryFilterHref(link, null), "/products?city=baki&store=s1&minPrice=5.00&stock=1&sort=price_asc");
});

test("D10: category + size is 'size' (noindex); a search stays 'search'; without a category a size changes nothing", () => {
  assert.equal(catalogListIndexing(state()), "size");
  assert.equal(catalogListIndexing(state({ q: "x" })), "search");
  const plain = { q: null, sort: "newest" as const, filters: parseCatalogFilters({ size: "m" }) };
  assert.equal(catalogListIndexing(plain), "plain");
  assert.equal(catalogListIndexing({ ...plain, category: "geyim", filters: withCatalogSizes(plain.filters, []) }), "category");
  const page = read("app/(customer)/products/(list)/page.tsx");
  assert.match(page, /if \(indexing === "size" && sizeFilterCategory\(data\.rows, params\.category\)\) return \{ \.\.\.categoryMetadata, \.\.\.CATALOG_NOINDEX \};/);
});

// --------------------------------------------------------------------------------------------------------- the query

test("database condition: one variant that is active, has a chosen size and has stock; added to every caller's filter", () => {
  const where = publicProductCatalogCandidateWhere({ categorySlug: "geyim", inStock: true, sizes: ["m", "xl"] }, NOW, FIELDS);
  assert.deepEqual((where.AND as unknown[]).at(-1), { variants: { some: { isActive: true, sizeKey: { in: ["m", "xl"] }, inventory: { some: { quantity: { gt: "RESERVED" } } } } } });
  assert.equal((where.AND as unknown[]).length, 1, "a chosen size already means in stock: the general stock condition is left out (1.8 s -> 60 ms at 100k products)");
  assert.deepEqual(where, publicProductCatalogCandidateWhere({ categorySlug: "geyim", sizes: ["m", "xl"] }, NOW, FIELDS));
  const { AND, ...base } = where;
  assert.deepEqual(base, publicProductCatalogCandidateWhere({ categorySlug: "geyim" }, NOW), "the rest of the filter is untouched");
  assert.ok(AND);
  assert.deepEqual(publicProductCatalogCandidateWhere({ sizes: [] }, NOW).AND, [{ id: { in: [] } }]);
  assert.deepEqual(publicProductCatalogCandidateWhere({ sizes: undefined }, NOW), publicProductCatalogCandidateWhere({}, NOW));
  assert.throws(() => publicProductCatalogCandidateWhere({ sizes: ["m"] }, NOW), /STOCK_FIELDS_MISSING/);
});

test("a size that is not offered: an empty page and a count of 0 without any database call", async () => {
  const explode = () => { throw new Error("no query expected"); };
  const client = { product: { findMany: explode, count: explode }, inventory: (FIELDS as { inventory: unknown }).inventory, $transaction: explode, $executeRawUnsafe: explode };
  const page = await findPublicProductCatalogPage(createPrismaPublicProductCatalogSelectClient(client as never, { id: true }), { categorySlug: "geyim", sizes: [] }, { sort: "newest", limit: 48, paginate: true });
  assert.deepEqual(page, { items: [], pageSize: 48, total: null, hasNext: false, hasPrevious: false, nextCursor: null, previousCursor: null });
  assert.equal(await countPublicProductsForApi(client as never, { sizes: [] }, NOW), 0);
});

// ------------------------------------------------------------------------------------------------------ offered sizes

const row = (id: string, parentId: string | null, extra: Partial<CategoryRow> = {}): CategoryRow => ({ id, name: id, slug: id, parentId, isActive: true, sortOrder: 0, iconKey: null, imageUrl: null, requiresSize: false, ...extra });
const rows = [row("geyim", null, { requiresSize: true }), row("kisi", "geyim"), row("qadin", "geyim"), row("gizli", "geyim", { isActive: false }), row("ev", null), row("xalat", "ev", { requiresSize: true }), row("kohne", null, { isActive: false, requiresSize: true })];

test("D9: the filter exists in a ticked category and below a ticked parent, nowhere else", () => {
  assert.deepEqual(sizeFilterCategory(rows, "geyim"), { id: "geyim", scopeIds: ["geyim", "kisi", "qadin"] });
  assert.deepEqual(sizeFilterCategory(rows, "kisi"), { id: "kisi", scopeIds: ["kisi"] });
  assert.deepEqual(sizeFilterCategory(rows, "xalat"), { id: "xalat", scopeIds: ["xalat"] });
  for (const slug of ["ev", "gizli", "kohne", "yoxdur", "", null, undefined]) assert.equal(sizeFilterCategory(rows, slug), null, String(slug));
  assert.equal(categoryRowSelect.requiresSize, true);
  assert.equal(JSON.stringify(toPublicTree(rows, new Map(), { showEmpty: true })).includes("requiresSize"), false, "the tree sent to the browser is unchanged");
});

test("offered sizes: quick probe for a main category with subcategories, simple query for one category; only known sizes, in order", async () => {
  const seen: string[] = [];
  const db = { store: { findMany: async () => [{ id: "s1" }] }, $queryRaw: async (query: { sql: string }) => { seen.push(query.sql.includes("CROSS JOIN LATERAL") ? "probe" : "distinct"); return [{ key: "38" }, { key: "42-44" }, { key: "xl" }, { key: "tek olcu" }, { key: "s" }]; } };
  assert.deepEqual(await loadOfferedSizes(db as never, ["geyim", "kisi"], null, NOW), ["s", "xl", "38", "tek olcu"]);
  assert.deepEqual(await loadOfferedSizes(db as never, ["kisi"], "baki", NOW), ["s", "xl", "38", "tek olcu"]);
  assert.deepEqual(seen, ["probe", "distinct"]);
  const nobody = { store: { findMany: async () => [] }, $queryRaw: () => { throw new Error("no store, no query"); } };
  assert.deepEqual(await loadOfferedSizes(nobody as never, ["kisi"], "yoxdur", NOW), []);
  assert.deepEqual([SIZE_FACET_CACHE_TTL_MS, SIZE_FACET_CACHE_MAX_KEYS], [60_000, 64]);
});

test("both queries: values only as parameters; active product, active variant, stock above reserved, category and store", () => {
  for (const query of [sizeProbeQuery(["c'1", "c2"], ["s'1"]), sizeDistinctQuery(["c'1"], ["s'1"])]) {
    assert.doesNotMatch(query.sql, /c'1|s'1/);
    for (const part of [/v\."isActive"/, /p\."status" = 'ACTIVE'::"ProductStatus"/, /p\."categoryId" = ANY/, /p\."storeId" = ANY/, /i\."quantity" > i\."reserved"/]) assert.match(query.sql, part);
  }
});

test("page and both APIs use the same rule; the typo fallback too; no size parameter costs nothing in the APIs", () => {
  const page = read("app/(customer)/products/(list)/page.tsx");
  assert.match(page, /onlyIds: chunk, minPrice: filters\.minPrice, maxPrice: filters\.maxPrice, inStock: filters\.inStock, sizes \}/);
  assert.match(page, /const chosenSizes = requested\.sizes && await offeredSizesRead \? requested\.sizes : \[\];/);
  assert.match(page, /const filters = withCatalogSizes\(requested, chosenSizes\);/);
  for (const path of ["app/api/products/route.ts", "app/api/products/cursor/route.ts"]) assert.match(read(path), /requestedCatalogSizes\(request\.nextUrl\.searchParams\.getAll\("size"\), category, city\)/);
  assert.match(read("lib/catalog-size-facets.ts"), /return chosen\.length \? sizesToSearch\(chosen, await offeredCatalogSizes\(categorySlug, citySlug\)\) : undefined;/);
});
