/**
 * REVIEWS-1: public stars (product page, product cards) and the seller panel's average, only from real reviews and never
 * rounded up. No database: a fake groupBy, rendered components and source checks.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { loadProductRatings, ratingSummary } from "../lib/product-ratings";
import { ProductCard } from "../components/product-card";
import { ReviewStars } from "../components/review-stars";
import { ProductGrid, type DisplayProduct } from "../components/product-grid";

(globalThis as { React?: typeof React }).React = React;
const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const render = (node: React.ReactElement) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: { refresh() {}, push() {}, replace() {}, prefetch() {}, back() {}, forward() {} } as never }, node));
const filesUnder = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => (statSync(join(root, dir, name)).isDirectory() ? filesUnder(`${dir}/${name}`) : name.endsWith(".tsx") ? [`${dir}/${name}`] : []));

test("average: from the real sum, cut to one decimal, never rounded up; nothing without a review", () => {
  assert.deepEqual(ratingSummary(496, 100), { average: "4.9", count: 100 }, "4.96 is not 5.0");
  assert.deepEqual(ratingSummary(14, 3), { average: "4.6", count: 3 }, "4.666");
  assert.deepEqual(ratingSummary(41, 10), { average: "4.1", count: 10 });
  assert.deepEqual([ratingSummary(5, 1)?.average, ratingSummary(1, 1)?.average, ratingSummary(9, 2)?.average], ["5.0", "1.0", "4.5"]);
  for (const [sum, count] of [[0, 0], [5, 0], [0, 1], [NaN, 1], [4.5, 1]]) assert.equal(ratingSummary(sum, count), null);
  for (let count = 1; count <= 60; count++) for (let sum = count; sum <= 5 * count; sum++) {
    const shown = Number(ratingSummary(sum, count)!.average), exact = sum / count;
    assert.ok(shown <= exact + 1e-9 && shown > exact - 0.1 - 1e-9, `${sum}/${count}`);
  }
});

test("ratings read: one grouped query, unique ids; no ids = no query; a failing read only hides the stars", async () => {
  const queries: unknown[] = [];
  const db = { review: { groupBy: async (args: unknown) => { queries.push(args); return [{ productId: "a", _sum: { rating: 9 }, _count: { _all: 2 } }]; } } } as never;
  const ratings = await loadProductRatings(db, ["a", "b", "a"]);
  assert.deepEqual([...ratings], [["a", { average: "4.5", count: 2 }]]);
  assert.deepEqual(queries, [{ by: ["productId"], where: { productId: { in: ["a", "b"] } }, _sum: { rating: true }, _count: { _all: true } }]);
  assert.equal((await loadProductRatings(db, [])).size, 0);
  assert.equal(queries.length, 1);
  const error = console.error, logged: string[] = [];
  console.error = (line: string) => { logged.push(line); };
  try { assert.equal((await loadProductRatings({ review: { groupBy: async () => { throw new Error("private detail"); } } } as never, ["a"])).size, 0); } finally { console.error = error; }
  assert.deepEqual(logged, ['{"event":"product_ratings.failed","error":"Error"}']);
});

test("card: stars only with a rating; without one nothing is shown for them", () => {
  const card = { id: "p1", name: "Köynək", price: "20.00", store: "Mağaza", stock: 5 };
  const without = render(h(ProductCard, card));
  assert.equal(render(h(ProductCard, { ...card, rating: null })), without);
  assert.doesNotMatch(without, /★|rəy/);
  const html = render(h(ProductCard, { ...card, rating: { average: "4.6", count: 12 }, variantCount: 3 }));
  assert.match(html, /<span role="img" aria-label="5 ulduzdan 4\.6, 12 rəy"[^>]*><span class="text-gold-700">★<\/span> 4\.6 \(12\)<\/span><p [^>]*>Mağaza<\/p><\/div><p [^>]*>3 variant seçimi<\/p>/);
  const row = { id: "p1", name: "A", price: 10, discountPrice: null, images: [], store: { name: "M" } } as DisplayProduct;
  const grid = render(h(ProductGrid, { products: [row, { ...row, id: "p2", name: "B" }], ratings: new Map([["p2", { average: "3.0", count: 1 }]]) }));
  assert.equal(grid.match(/★/g)?.length, 1, "only the product with a review");
});

test("stars: whole stars cut down, always five, one label", () => {
  const filled = (value: number) => render(h(ReviewStars, { value, label: "x" })).match(/aria-label="x"[^>]*>(★*)<span[^>]*>(★*)</)!.slice(1).map((part) => part.length);
  assert.deepEqual([filled(5), filled(4.9), filled(1), filled(0), filled(9)], [[5, 0], [4, 1], [1, 4], [0, 5], [5, 0]]);
});

test("every page with product cards reads the ratings and passes them on", () => {
  for (const path of ["app/(customer)/products/(list)/page.tsx", "app/(customer)/products/[productId]/page.tsx", "app/(customer)/categories/page.tsx", "app/(customer)/deals/page.tsx", "app/(customer)/new-products/page.tsx", "app/(customer)/stores/[storeId]/page.tsx", "lib/home-page-data.ts", "app/api/products/route.ts"]) assert.match(read(path), /await loadProductRatings\((prisma|db), /, path);
  for (const path of [...filesUnder("app/(customer)"), "components/store-more-products.tsx", "components/favorites-client.tsx"]) {
    const source = read(path);
    const count = (pattern: RegExp) => [...source.matchAll(pattern)].length;
    assert.equal(count(/<ProductGrid\b[^<]*?ratings=\{ratings\}/g), count(/<ProductGrid\b/g), `${path}: every grid gets the ratings`);
    assert.equal(count(/ rating=\{/g), count(/<ProductCard\b/g), `${path}: every card gets its rating`);
  }
  const page = read("app/(customer)/products/[productId]/page.tsx");
  assert.match(page, /\{rating && <p data-product-rating=""/);
  assert.match(page, /\{product\._count\.reviews > product\.reviews\.length && <p[^>]*>\{REVIEW_TEXT\.newestOnly\}<\/p>\}/);
});

test("seller panel: the true sentence only while the store has no review; the same average as the public pages", () => {
  const panel = read("components/vendor-reviews.tsx");
  assert.match(panel, /\{summary\?\.total === 0 && <span className="mt-1 block">\{REVIEW_TEXT\.sellerNoReviewsYet\}<\/span>\}/);
  assert.match(panel, /const average = summary \? ratingSummary\(/);
  assert.doesNotMatch(panel, /toFixed/);
});
