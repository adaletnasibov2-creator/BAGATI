/**
 * REGION-ALL-PRODUCTS-1 (owner decision 2026-12-19): every visitor sees the products of every city; a city is only a store
 * filter the buyer chooses on purpose (/stores?city=...). Saved cities, defaults and old ?city= links narrow nothing.
 *
 * The real page functions run against a fake database with one store and one product in Bakı and in Qazax. The fake
 * EVALUATES the city, store and id conditions of every query, so a city filter anywhere really removes rows.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import * as React from "react";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { chosenStoreCity, storeCityHref } from "../lib/store-city-choice";
import { dealsCampaignHref } from "../lib/deals-campaigns";
import { CitySelector } from "../components/city-selector";
import { SearchForm } from "../components/search-form";

(globalThis as { React?: typeof React }).React = React; // classic JSX runtime under tsx

const source = (path: string) => readFileSync(path, "utf8");
const CITIES = [{ id: "c-baki", name: "Bakı", slug: "baki", isActive: true }, { id: "c-qazax", name: "Qazax", slug: "qazax", isActive: true }];
const DAY = 86_400_000;

// ------------------------------------------------------------------------------------------------------ fake database
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows of a fake database
type Row = Record<string, any>;
const store = (id: string, name: string, city: (typeof CITIES)[number]): Row => ({
  id, name, slug: id, description: null, logoUrl: null, latitude: null, longitude: null, openingTime: null, closingTime: null,
  status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: true, cityId: city.id, city,
  vendor: { voen: "1234567890", sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Satıcı", legalAddress: "Ünvan", user: { id: `u-${id}`, isActive: true } },
  subscription: null, complimentaryEntitlements: [],
});
const STORES = [store("s-baki", "Bakı Evi", CITIES[0]), store("s-qazax", "Qazax Evi", CITIES[1])];
const CATEGORY = { id: "cat", name: "Ev", slug: "ev", parentId: null, parent: null, isActive: true, sortOrder: 1, iconKey: null, imageUrl: null, requiresSize: false };
const product = (id: string, name: string, owner: Row): Row => ({
  id, name, storeId: owner.id, store: owner, categoryId: "cat", category: CATEGORY, status: "ACTIVE", sku: id, images: ["/images/categories/home.webp"],
  price: "20.00", discountPrice: "15.00", listPrice: "15.00", createdAt: new Date(Date.now() - DAY), updatedAt: new Date(Date.now() - DAY),
  inventory: [{ variantId: null, quantity: 5, reserved: 0, lowStockThreshold: 1 }], variants: [], promotionProducts: [],
});
const PRODUCTS = [product("p-baki", "Bakı çaynik", STORES[0]), product("p-qazax", "Qazax xalça", STORES[1])];
const PROMOTIONS = STORES.map((owner, index) => ({
  id: `promo-${owner.id}`, storeId: owner.id, name: `Kampaniya ${owner.city.name}`, startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + DAY),
  isActive: true, discountType: "PERCENT", discountValue: "10", store: owner, products: [{ product: PRODUCTS[index] }],
}));

/** Evaluates the conditions that could hide a city; every other condition is "true" (all fake rows are valid). */
function matches(row: Row, where: unknown): boolean {
  if (!where || typeof where !== "object") return true;
  return Object.entries(where as Row).every(([key, value]) => {
    if (key === "AND") return (Array.isArray(value) ? value : [value]).every((part) => matches(row, part));
    if (key === "id" || key === "storeId" || key === "cityId" || key === "slug") return typeof value === "string" ? row[key] === value : Array.isArray(value?.in) ? value.in.includes(row[key]) : true;
    if (key === "store" || key === "city" || key === "product") return row[key] ? matches(row[key], value?.is ?? value) : true;
    return true;
  });
}
const tables: Record<string, Row[]> = { store: STORES, product: PRODUCTS, promotion: PROMOTIONS, category: [CATEGORY], city: CITIES };
const fake: Row = new Proxy({} as Row, {
  get: (_target, model: string) => {
    if (model === "$transaction") return (run: (tx: unknown) => unknown) => run(fake);
    if (model === "$queryRaw" || model === "$queryRawUnsafe") return async () => [];
    if (typeof model !== "string" || model === "then") return undefined;
    const rows = tables[model] ?? [];
    return {
      fields: new Proxy({}, { get: (_t, field) => field }),
      findMany: async (args: Row = {}) => {
        const found = rows.filter((row) => matches(row, args.where));
        const distinct = args.distinct?.[0];
        const unique = distinct ? found.filter((row, index) => found.findIndex((other) => other[distinct] === row[distinct]) === index) : found;
        return unique.slice(0, args.take ?? unique.length);
      },
      findFirst: async (args: Row = {}) => rows.find((row) => matches(row, args.where)) ?? null,
      findUnique: async () => null,
      count: async (args: Row = {}) => rows.filter((row) => matches(row, args.where)).length,
      groupBy: async (args: Row = {}) => model !== "product" ? [] : rows.filter((row) => matches(row, args.where)).map((row) => ({ categoryId: row.categoryId, storeId: row.storeId, _count: { _all: 1 } })),
    };
  },
});

// Installed BEFORE anything that reaches lib/prisma is loaded (every such import below is a dynamic import()).
before(async () => {
  (globalThis as Row).prisma = fake;
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, fake, "no real Prisma client in this file");
});

const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
function html(element: ReactElement, path = "/", query = ""): string {
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never },
    createElement(PathnameContext.Provider, { value: path },
      createElement(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, element))));
}
type Page = (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactElement>;
const page = async (load: Promise<{ default: unknown }>, params: Record<string, string>) => html(await ((await load).default as Page)({ searchParams: Promise.resolve(params) }));
const BOTH = [/Bakı çaynik/, /Qazax xalça/];

// --------------------------------------------------------------------------------------------- products: always all cities
test("the fake database really applies a city filter (so the proofs below can fail)", async () => {
  const { publicProductVisibilityWhere } = await import("../lib/store-visibility");
  const { publicProductCatalogCandidateWhere } = await import("../lib/public-product-catalog");
  const names = async (where: unknown) => (await fake.product.findMany({ where })).map((row: Row) => row.id);
  assert.deepEqual(await names(publicProductVisibilityWhere({ city: { isActive: true, slug: "baki" } })), ["p-baki"]);
  assert.deepEqual(await names(publicProductCatalogCandidateWhere({ citySlug: "qazax" })), ["p-qazax"]);
  assert.deepEqual(await names(publicProductCatalogCandidateWhere({})), ["p-baki", "p-qazax"]);
});

for (const params of [{}, { city: "baki" }, { city: "qazax" }, { city: "yoxdur" }] as Record<string, string>[]) {
  const label = params.city ? `an old ?city=${params.city} link` : "no city";
  test(`${label}: /products, /new-products, /deals and /categories show products of Bakı and Qazax`, async () => {
    const pages: [string, string][] = [
      ["/products", await page(import("../app/(customer)/products/(list)/page"), params)],
      ["/products?category=ev", await page(import("../app/(customer)/products/(list)/page"), { ...params, category: "ev" })],
      ["/new-products", await page(import("../app/(customer)/new-products/page"), params)],
      ["/deals", await page(import("../app/(customer)/deals/page"), params)],
      ["/categories?category=ev", await page(import("../app/(customer)/categories/page"), { ...params, category: "ev" })],
    ];
    for (const [name, markup] of pages) {
      for (const text of BOTH) assert.match(markup, text, name);
      assert.doesNotMatch(markup, /city=|name="city"/, `${name}: no link or form passes a city on`);
    }
    for (const campaign of [/Kampaniya Bakı/, /Kampaniya Qazax/]) assert.match(pages[3][1], campaign);
  });
}

test("home: products, campaigns and stores of both cities, and the approved text", async () => {
  const markup = await page(import("../app/(customer)/(home)/page"), { city: "baki" });
  for (const text of [...BOTH, /Kampaniya Bakı/, /Kampaniya Qazax/, /href="\/stores\/s-baki"/, /href="\/stores\/s-qazax"/]) assert.match(markup, text);
  assert.match(markup, /Bütün mağazalar/);
  assert.match(markup, /<h2 id="stores-title"[^>]*>Mağazalar<\/h2>/);
  assert.doesNotMatch(markup, /Şəhərinə uyğun|Qazax mağazaları/);
});

test("home stores: every city first, then by name, no store twice, at most 12", async () => {
  const { HOME_STORES_LIMIT, mixStoreCities } = await import("../lib/home-page-data");
  const baku = Array.from({ length: 20 }, (_, index) => ({ id: `b${index}` }));
  const mixed = mixStoreCities([baku[0], { id: "q0" }], baku);
  assert.equal(HOME_STORES_LIMIT, 12);
  assert.equal(mixed.length, 12);
  assert.deepEqual(mixed.slice(0, 3).map((row) => row.id), ["b0", "q0", "b1"], "20 stores of one city do not push Qazax out");
  assert.equal(new Set(mixed.map((row) => row.id)).size, 12);
  assert.deepEqual(mixStoreCities([], []), []);
});

// ------------------------------------------------------------------------------------------------- stores: only by choice
test("/stores: every store without a choice, only that city's stores with one", async () => {
  const load = () => import("../app/(customer)/stores/page");
  const all = await page(load(), {});
  assert.match(all, /Bakı Evi/); assert.match(all, /Qazax Evi/);
  const baki = await page(load(), { city: "baki" });
  assert.match(baki, /Bakı Evi/); assert.doesNotMatch(baki, /Qazax Evi/);
  const qazax = await page(load(), { city: "qazax" });
  assert.match(qazax, /Qazax Evi/); assert.doesNotMatch(qazax, /Bakı Evi/);
  assert.match(qazax, /<input type="hidden" name="city" value="qazax"\/>/, "a store search stays inside the chosen city");
});

test("the choice lives only in the address of /stores; other pages have none", () => {
  const params = (query: string) => new URLSearchParams(query);
  assert.equal(chosenStoreCity("/stores", params(""), CITIES), null);
  assert.equal(chosenStoreCity("/stores", params("city=baki"), CITIES)?.name, "Bakı");
  assert.equal(chosenStoreCity("/stores", params("city=yoxdur"), CITIES), null);
  for (const path of ["/", "/products", "/deals", "/stores/s-baki", "/stores/map", null]) assert.equal(chosenStoreCity(path, params("city=baki"), CITIES), null, String(path));
  assert.equal(storeCityHref("/products", params("q=xalça&category=ev"), "qazax"), "/stores?city=qazax");
  assert.equal(storeCityHref("/stores", params("q=ev&city=baki&cursor=abc"), "qazax"), "/stores?q=ev&city=qazax");
  assert.equal(storeCityHref("/stores", params("q=ev&city=baki&cursor=abc"), null), "/stores?q=ev");
  assert.equal(storeCityHref("/", params("city=baki"), null), "/stores");
});

test("the city button: existing text without a choice, the city's name on /stores with one", () => {
  const button = (path: string, query: string) => html(createElement(CitySelector, { cities: CITIES }), path, query);
  assert.match(button("/", ""), /aria-label="Şəhər seçin"[\s\S]*Şəhər seçin/);
  assert.match(button("/products", "city=baki"), /aria-label="Şəhər seçin"/, "an old link on a product page is not a choice");
  assert.match(button("/stores", "city=baki"), /aria-label="Şəhər: Bakı"/);
});

test("a saved city is neither read nor written, and the button never changes the address by itself", () => {
  const selector = source("components/city-selector.tsx");
  assert.doesNotMatch(selector, /localStorage|sessionStorage|document\.cookie|geolocation|router\.replace/);
  assert.equal(selector.match(/router\.push\(/g)?.length, 1);
  assert.match(selector, /function chooseCity\(city: City \| null\) \{\r?\n\s*setOpen\(false\);\r?\n\s*router\.push\(storeCityHref\(pathname, params, city\?\.slug \?\? null\)\);\r?\n\s*\}/);
  assert.equal(selector.match(/chooseCity\(/g)?.length, 2, "defined once, called only by a menu item");
  assert.match(selector, /onClick=\{\(\) => chooseCity\(city\)\}/);
  assert.match(selector, /\{ id: "", name: "Bütün şəhərlər", city: null \},\r?\n\s*\.\.\.cities\.map/, "all cities is the first choice");
  for (const path of ["app/(customer)/layout.tsx", "components/header.tsx", "components/mobile-menu.tsx", "middleware.ts"]) assert.doesNotMatch(source(path), /bagati_city/, path);
});

test("header search, campaign links and product pages carry no city", () => {
  assert.doesNotMatch(html(createElement(SearchForm, {}), "/products", "city=baki&q=x"), /city/);
  assert.equal(dealsCampaignHref("cm1"), "/deals?campaign=cm1");
  for (const path of ["app/(customer)/products/(list)/page.tsx", "app/(customer)/categories/page.tsx", "app/(customer)/deals/page.tsx", "app/(customer)/new-products/page.tsx", "app/(customer)/(home)/page.tsx"]) {
    assert.doesNotMatch(source(path), /params\.city|citySlug|\bcity\?: string|cityId/, path);
  }
});

test("a product of any city opens and can be bought: page, cart and order compare no city with the buyer's", () => {
  assert.match(source("app/(customer)/products/[productId]/page.tsx"), /where: \{ id: productId, \.\.\.publicProductVisibilityWhere\(\) \},/);
  for (const path of ["app/api/cart/route.ts", "app/api/orders/route.ts"]) assert.doesNotMatch(source(path), /city(Id|Slug)?\s*(!==|===)|(!==|===)\s*[\w.]*city/i, path);
});

test("help page: the approved answer", async () => {
  const { CONTENT_PAGE_DEFAULTS } = await import("../lib/content-pages");
  assert.ok(CONTENT_PAGE_DEFAULTS.help.body.includes("Səhifənin yuxarı hissəsindəki şəhər seçicisindən şəhəri seçin: həmin şəhərin mağazaları açılacaq. Məhsullar isə həmişə bütün şəhərlərdən göstərilir."));
  assert.doesNotMatch(CONTENT_PAGE_DEFAULTS.help.body, /həmin şəhərə görə süzülür/);
});
