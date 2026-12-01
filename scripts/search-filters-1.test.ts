/**
 * SEARCH-FILTERS-1 (unit, no database): URL filters (price range, in stock), the price sorts, the D4 robots rule,
 * chips (D5 number format), the approved texts only, and the listPrice migration file.
 * The catalog query itself: scripts/search-filters-1-catalog.test.ts. Real database: search-filters-1.integration.test.ts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  activePanelFilterCount,
  CATALOG_FILTER_TEXTS as T,
  CATALOG_PRICE_MAX,
  catalogClearFiltersHref,
  catalogFilterChips,
  catalogHref,
  catalogListIndexing,
  catalogSearchParamsWithoutCategory,
  formatChipAmount,
  parseCatalogFilters,
  parseCatalogPrice,
  type CatalogListState,
} from "../lib/catalog-filters";
import { isPriceSort, normalizeProductCatalogSort, productCatalogOrderBy } from "../lib/catalog-sort";

const BASE = "a704327";
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const atBase = (path: string) => execFileSync("git", ["show", `${BASE}:${path}`], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const none = { minPrice: null, maxPrice: null, inStock: false };
const state = (over: Partial<CatalogListState> = {}): CatalogListState => ({ sort: "newest", filters: none, ...over });

test("price parsing: accepted forms are normalised, everything else is ignored", () => {
  for (const [input, expected] of [
    ["12", "12.00"], ["12.5", "12.50"], ["12,50", "12.50"], [" 7 ", "7.00"], ["0", "0.00"], ["0,99", "0.99"],
    ["9999999999.99", "9999999999.99"],
  ] as const) assert.equal(parseCatalogPrice(input), expected, input);
  for (const input of ["", " ", "abc", "-1", "1.234", "1e3", "12.5.1", "1,2,3", "１２", "10000000000", "Infinity", "NaN", "0x10", "12 ₼", "<b>"]) {
    assert.equal(parseCatalogPrice(input), null, input);
  }
  assert.equal(parseCatalogPrice(undefined), null);
  assert.equal(parseCatalogPrice(["15", "99"]), "15.00", "first value of a repeated parameter");
  assert.equal(CATALOG_PRICE_MAX, 9_999_999_999.99);
});

test("filters: min > max are swapped, stock only with 1, nothing else turns a filter on", () => {
  assert.deepEqual(parseCatalogFilters({ minPrice: "50", maxPrice: "10" }), { minPrice: "10.00", maxPrice: "50.00", inStock: false });
  assert.deepEqual(parseCatalogFilters({ minPrice: "10", maxPrice: "abc", stock: "1" }), { minPrice: "10.00", maxPrice: null, inStock: true });
  for (const stock of ["0", "true", "yes", "", "11"]) assert.equal(parseCatalogFilters({ stock }).inStock, false, stock);
  assert.deepEqual(parseCatalogFilters({}), none);
  assert.equal(activePanelFilterCount(none), 0);
  assert.equal(activePanelFilterCount({ minPrice: "1.00", maxPrice: "2.00", inStock: true }), 2, "price counts once");
});

test("sorts: two price sorts on listPrice with id ties; unknown -> newest; relevance does not exist (D2)", () => {
  assert.equal(normalizeProductCatalogSort("price_asc"), "price_asc");
  assert.equal(normalizeProductCatalogSort("price_desc"), "price_desc");
  for (const value of [undefined, "", "price", "relevance", "PRICE_ASC", "price_asc "]) assert.equal(normalizeProductCatalogSort(value), "newest", String(value));
  assert.deepEqual(productCatalogOrderBy("price_asc"), [{ listPrice: "asc" }, { id: "asc" }]);
  assert.deepEqual(productCatalogOrderBy("price_desc"), [{ listPrice: "desc" }, { id: "desc" }]);
  assert.deepEqual(productCatalogOrderBy("newest"), [{ createdAt: "desc" }, { id: "desc" }]);
  assert.ok(isPriceSort("price_asc") && isPriceSort("price_desc") && !isPriceSort("name") && !isPriceSort("newest"));
});

test("links keep every selection in a fixed order and drop the default sort; tree links have no category or cursor", () => {
  const full = state({ q: "köynək", city: "baki", category: "geyim", store: "s1", sort: "price_asc", filters: { minPrice: "10.00", maxPrice: "50.50", inStock: true } });
  assert.equal(catalogHref(full, "CUR"), "/products?q=k%C3%B6yn%C9%99k&city=baki&category=geyim&store=s1&minPrice=10.00&maxPrice=50.50&stock=1&sort=price_asc&cursor=CUR");
  assert.equal(catalogHref(state()), "/products");
  assert.deepEqual(catalogSearchParamsWithoutCategory(full), [["q", "köynək"], ["city", "baki"], ["store", "s1"], ["minPrice", "10.00"], ["maxPrice", "50.50"], ["stock", "1"], ["sort", "price_asc"]]);
  assert.equal(catalogClearFiltersHref(full), "/products?q=k%C3%B6yn%C9%99k&city=baki&category=geyim&sort=price_asc", "clear drops price, stock and store only");
});

test("chips (D5): whole amounts without .00, cents kept; each chip removes only its own filter", () => {
  assert.equal(formatChipAmount("10.00"), "10");
  assert.equal(formatChipAmount("12.50"), "12.50");
  assert.equal(formatChipAmount("0.05"), "0.05");
  const both = catalogFilterChips(state({ category: "geyim", filters: { minPrice: "10.00", maxPrice: "50.00", inStock: true } }));
  assert.deepEqual(both.map((chip) => chip.label), ["Qiymət: 10–50 ₼", "Stokda var"]);
  assert.deepEqual(both.map((chip) => chip.removeLabel), ["Qiymət: 10–50 ₼ filtrini sil", "Stokda var filtrini sil"]);
  assert.equal(both[0].href, "/products?category=geyim&stock=1");
  assert.equal(both[1].href, "/products?category=geyim&minPrice=10.00&maxPrice=50.00");
  assert.deepEqual(catalogFilterChips(state({ filters: { ...none, minPrice: "12.50" } })).map((chip) => chip.label), ["Qiymət: 12.50 ₼-dan"]);
  assert.deepEqual(catalogFilterChips(state({ filters: { ...none, maxPrice: "99.00" } })).map((chip) => chip.label), ["Qiymət: 99 ₼-a qədər"]);
  assert.deepEqual(catalogFilterChips(state()), []);
});

test("D4 robots: search and filtered lists are noindex; category pages keep their canonical; plain /products canonical", () => {
  assert.equal(catalogListIndexing(state()), "plain");
  assert.equal(catalogListIndexing(state({ q: "x" })), "search");
  assert.equal(catalogListIndexing(state({ q: "x", category: "geyim" })), "search");
  assert.equal(catalogListIndexing(state({ category: "geyim", sort: "price_desc", filters: { minPrice: "1.00", maxPrice: null, inStock: true } })), "category");
  // The header city selector adds ?city=<default> to every list URL in the browser: city alone stays "plain".
  assert.equal(catalogListIndexing(state({ city: "baki" })), "plain");
  for (const over of [{ city: "baki", store: "s1" }, { store: "s1" }, { sort: "price_asc" as const }, { sort: "name" as const }, { filters: { ...none, maxPrice: "5.00" } }, { filters: { ...none, inStock: true } }]) {
    assert.equal(catalogListIndexing(state(over)), "filtered", JSON.stringify(over));
  }
  assert.equal(catalogListIndexing({ ...state(), cursor: "abc" }), "filtered");
  const page = read("app/(customer)/products/(list)/page.tsx");
  assert.match(page, /if \(indexing === "plain"\) return \{ title: "Məhsullar", \.\.\.canonicalMetadata\("\/products"\) \};/);
  assert.match(page, /if \(!params\.category\) return \{ title: "Məhsullar", \.\.\.CATALOG_NOINDEX \};/);
  assert.match(page, /return indexing === "search" \? \{ title: categoryMetadata\.title, \.\.\.CATALOG_NOINDEX \} : categoryMetadata;/);
  assert.equal(read("lib/structured-data.ts").includes("minPrice"), false, "robots.txt unchanged");
});

test("approved texts only (T1, T2, T4-T20); T3 and T21 are not added", () => {
  assert.deepEqual([T.sortPriceAsc, T.sortPriceDesc, T.panel, T.panelWithCount(2), T.priceLegend, T.minLabel, T.maxLabel, T.minPlaceholder, T.maxPlaceholder, T.inStock, T.apply, T.clear,
    T.priceBoth("10", "50"), T.priceFrom("10"), T.priceTo("50"), T.stockChip, T.removeChip("X"), T.sortLabel, T.chipList], [
    "Ucuzdan bahaya", "Bahadan ucuza", "Filtrlər", "Filtrlər (2)", "Qiymət, ₼", "Ən az", "Ən çox", "0", "Limitsiz", "Yalnız stokda olanlar", "Tətbiq et", "Filtrləri təmizlə",
    "Qiymət: 10–50 ₼", "Qiymət: 10 ₼-dan", "Qiymət: 50 ₼-a qədər", "Stokda var", "X filtrini sil", "Sıralama", "Seçilmiş filtrlər",
  ]);
  for (const path of ["lib/catalog-filters.ts", "app/(customer)/products/(list)/page.tsx", "app/(customer)/stores/[storeId]/page.tsx", "lib/catalog-sort.ts"]) {
    const source = read(path);
    // SEARCH-QUALITY-1 (owner, 2026-12-02): "Ən uyğun" (its T1) and the relevance sort are approved there; the rest stay banned.
    for (const banned of ["Uyğunluq", "Kampaniyadakı məhsullar", "pulsuz çatdırılma", "Pulsuz çatdırılma", "reytinq", "Reytinq", "onlayn ödəniş"]) {
      assert.equal(source.includes(banned), false, `${path}: ${banned}`);
    }
  }
});

/** Every quoted string / JSX text with a letter, from a source file (enough to spot an added visible word). */
function literals(source: string): Set<string> {
  const out = new Set<string>();
  for (const match of source.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|>([^<>{}\n]*[A-Za-zƏəÖöÜüĞğŞşÇçİı][^<>{}\n]*)</g)) {
    const text = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (/[A-Za-zƏəÖöÜüĞğŞşÇçİı]/.test(text)) out.add(text);
  }
  return out;
}

test("text scanner: the two pages add no literal string except code (class names, keys); visible words come from the approved constants", () => {
  const allowed = (text: string) => /^[a-z0-9_\-:[\]/().%,#&>=*!@ ]+$/i.test(text) && !/[ƏəÖöÜüĞğŞşÇçİı]/.test(text)
    && !/\b(Filtr|Qiym|stok|Tətbiq|Sırala|ucuz|baha)\b/i.test(text);
  for (const path of ["app/(customer)/products/(list)/page.tsx", "app/(customer)/stores/[storeId]/page.tsx"]) {
    const before = literals(atBase(path));
    // SEARCH-QUALITY-1: the store page's existing "too long" sentence now takes its number from the shared 120 limit
    // (owner-approved; same words, the number was a literal 80).
    before.add("Axtarış mətni ${MAX_STOREFRONT_SEARCH_LENGTH} simvoldan uzun ola bilməz; ilk ${MAX_STOREFRONT_SEARCH_LENGTH} simvol üzrə axtarılır.");
    const added = [...literals(read(path))].filter((text) => !before.has(text));
    const suspicious = added.filter((text) => !allowed(text));
    assert.deepEqual(suspicious, [], `${path}: new literal text`);
  }
});

test("store page: only the two price sorts are added (D3: no stock filter); the name chip stays name-only", () => {
  const page = read("app/(customer)/stores/[storeId]/page.tsx");
  assert.match(page, /<option value="price_asc">\{CATALOG_FILTER_TEXTS\.sortPriceAsc\}<\/option>/);
  assert.match(page, /<option value="price_desc">\{CATALOG_FILTER_TEXTS\.sortPriceDesc\}<\/option>/);
  assert.match(page, /\{sort === "name" && <span[^>]*>Çeşidləmə: ada görə<\/span>\}/);
  assert.match(page, /orderBy: productCatalogOrderBy\(sort\)/);
  assert.equal(/name="stock"|minPrice|maxPrice/.test(page), false);
});

test("products page: one GET form, native <details> panel, chips list, filters passed to the catalog", () => {
  const page = read("app/(customer)/products/(list)/page.tsx");
  assert.match(page, /<form action="\/products" data-products-search-form=""/);
  assert.match(page, /<details open=\{panelFilterCount > 0\} data-catalog-filter-panel=""/);
  assert.match(page, /<input name="minPrice" type="text" inputMode="decimal"/);
  assert.match(page, /<input name="maxPrice" type="text" inputMode="decimal"/);
  assert.match(page, /<input type="checkbox" name="stock" value="1" defaultChecked=\{filters\.inStock\}/);
  assert.match(page, /<ul aria-label=\{T\.chipList\}/);
  // Chip removal and "clear" are plain links (full page load; a Next <Link> within /products did not commit in the browser check).
  assert.match(page, /<a href=\{chip\.href\} aria-label=\{chip\.removeLabel\}/);
  assert.match(page, /<li><a href=\{catalogClearFiltersHref\(listState\)\}/);
  assert.match(page, /minPrice: filters\.minPrice,\s*maxPrice: filters\.maxPrice,\s*inStock: filters\.inStock,/);
  // SEARCH-QUALITY-1: + the relevance option (T1) before it, only with a search word; "newest" is "" without one.
  assert.match(page, /<option value=\{searchQuery \? "newest" : ""\}>Ən yenilər<\/option><option value="price_asc">\{T\.sortPriceAsc\}<\/option><option value="price_desc">\{T\.sortPriceDesc\}<\/option><option value="name">Ad: A–Z<\/option>/);
  assert.equal(/"use client"/.test(page), false, "server component: works without JavaScript");
  // A category with an active price/stock filter and no result is not the "empty category" message.
  assert.match(page, /selectedCategory && !searchQuery && !params\.store && panelFilterCount === 0 && !products\.hasPrevious/);
});

test("migration: §4.2 SQL, safe to run twice, schema field + index with the same name", () => {
  const path = "prisma/migrations/20261201200000_product_list_price/migration.sql";
  const sql = read(path);
  assert.match(sql, /ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "listPrice" DECIMAL\(12,2\);/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION bagati_product_list_price\(\) RETURNS trigger\s+LANGUAGE plpgsql AS \$\$/);
  assert.match(sql, /DROP TRIGGER IF EXISTS "Product_listPrice_trigger" ON "Product";\s+CREATE TRIGGER "Product_listPrice_trigger"\s+BEFORE INSERT OR UPDATE OF "price", "discountPrice", "listPrice" ON "Product"\s+FOR EACH ROW EXECUTE FUNCTION bagati_product_list_price\(\);/);
  assert.match(sql, /WHERE "listPrice" IS NULL;/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "Product_status_listPrice_id_idx" ON "Product"\("status", "listPrice", "id"\);/);
  assert.equal((sql.match(/\$\$/g) ?? []).length, 2, "one dollar-quoted body");
  for (const statement of sql.split(/;\s*\n/).map((part) => part.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
    assert.match(statement, /^(ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS|CREATE OR REPLACE FUNCTION|END|\$\$|DROP TRIGGER IF EXISTS|CREATE TRIGGER|UPDATE "Product" SET "listPrice"|CREATE INDEX IF NOT EXISTS|RETURN NEW|BEGIN)/, statement.slice(0, 60));
  }
  assert.doesNotMatch(sql, /\bDROP (TABLE|COLUMN|INDEX)\b|\bDELETE\b|\bTRUNCATE\b/);
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /listPrice\s+Decimal\?\s+@db\.Decimal\(12, 2\)/);
  assert.match(schema, /@@index\(\[status, listPrice, id\]\)/);
  assert.equal(createHash("sha256").update(readFileSync(resolve(process.cwd(), path))).digest("hex").length, 64);
});

test("SQL listPrice rule == the card price without a campaign (same CASE as calculateEffectivePrice's manual branch)", async () => {
  const { calculateEffectivePrice } = await import("../lib/promotion-pricing");
  // The CASE of the migration, in TypeScript (the integration test checks the trigger itself on Postgres).
  const sqlRule = (price: number, discount: number | null) => discount !== null && discount > 0 && discount < price ? discount : price;
  for (const [price, discount] of [[10, null], [10, 8], [10, 10], [10, 12], [10, 0], [10, -1], [0.5, 0.49], [9999999999.99, 1]] as const) {
    assert.equal(Number(calculateEffectivePrice(price, discount, []).unitPrice), sqlRule(price, discount), `${price}/${discount}`);
  }
  const sql = read("prisma/migrations/20261201200000_product_list_price/migration.sql");
  assert.ok(sql.includes(`WHEN NEW."discountPrice" IS NOT NULL AND NEW."discountPrice" > 0 AND NEW."discountPrice" < NEW."price"`));
  assert.ok(sql.includes(`WHEN "discountPrice" IS NOT NULL AND "discountPrice" > 0 AND "discountPrice" < "price" THEN "discountPrice"`));
});
