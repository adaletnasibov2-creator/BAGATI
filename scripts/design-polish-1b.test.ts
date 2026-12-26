/**
 * DESIGN-POLISH-1B (2026-12-27): product cards and home shelves. Even cards with one compact block under the name, muted
 * sold-out cards that stand last on the home shelves, no arrows when every card fits, calm hover and press that respect
 * prefers-reduced-motion, a second photo only on the first mouse hover, a shimmer while a photo loads.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { before } from "node:test";
import * as React from "react";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { HomeSectionHeading } from "../components/home/section-heading";
import { ProductShelf, shelfArrowsClass } from "../components/home/product-shelf";
import { StoreStrip } from "../components/home/store-strip";
import { ProductCard } from "../components/product-card";
import { PRODUCT_SHELF_TRACK_CLASS } from "../components/product-layout";

(globalThis as { React?: typeof React }).React = React; // classic JSX runtime under tsx
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const html = (element: ReactElement) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: "/" }, element)));

// lib/home-page-data imports modules that reach lib/prisma: a fake client first, then the import.
let home: typeof import("../lib/home-page-data");
before(async () => {
  const fake = {};
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  assert.equal((await import("../lib/prisma")).prisma as unknown, fake, "no real database client");
  home = await import("../lib/home-page-data");
});

const CARD = { id: "p1", name: "Köynək", price: "20.00", store: "Gəncə Moda", storeHref: "/stores/s1", image: "/a.webp", secondaryImage: "/b.webp", stock: 5 };

test("card text: two name lines at most, no reserved gap, one block with a fixed minimum height", () => {
  const card = read("components/product-card.tsx");
  assert.match(card, /className=\{cx\("mt-0\.5 line-clamp-2 rounded-sm text-sm leading-5 /);
  assert.doesNotMatch(card, /min-h-10/);
  assert.match(card, /\{name\}\r?\n\s+<\/Link>\r?\n(?:\s+(?:\{\/\*|is these)[^\n]*\r?\n)+\s+<div className="mt-0\.5 flex min-h-\[2\.625rem\] flex-wrap content-start /, "the block follows the name directly");
  const full = html(h(ProductCard, { ...CARD, rating: { average: "4.6", count: 3 }, variantCount: 3, stock: 2, lowStockThreshold: 3 }));
  const block = full.slice(full.indexOf("min-h-[2.625rem]"));
  for (const part of ["★", "Gəncə Moda", "3 variant seçimi", "Az sayda qalıb"]) assert.ok(block.includes(part), part);
});

test("sold out: muted photo and name, a disabled button in the neutral colour; a product in stock is as before", () => {
  for (const stock of [0, -1]) {
    const soldOut = html(h(ProductCard, { ...CARD, stock }));
    assert.match(soldOut, /<a [^>]*class="relative block aspect-square [^"]* opacity-60"/);
    assert.match(soldOut, /<a class="mt-0\.5 line-clamp-2 [^"]* text-fg-muted [^"]*"[^>]*>Köynək<\/a>/);
    assert.match(soldOut, /<button type="button" disabled="" class="[^"]*cursor-not-allowed[^"]*bg-surface-sunken[^"]*text-fg-muted[^"]*">Stokda yoxdur<\/button>/);
    assert.doesNotMatch(soldOut, /Səbətə əlavə et/);
  }
  for (const stock of [5, undefined]) assert.doesNotMatch(html(h(ProductCard, { ...CARD, stock })), /opacity-60"|Stokda yoxdur/);
});

test("home shelves: sold-out products last, the rest of the order and the products themselves unchanged", () => {
  const row = (quantity: number, reserved = 0, variantId: string | null = null) => ({ variantId, quantity, reserved, lowStockThreshold: 1 });
  const product = (id: string, inventory: ReturnType<typeof row>[], variants: { isActive: boolean; inventory: ReturnType<typeof row>[] }[] = []) => ({ id, inventory, variants });
  const products = [
    product("sold-1", [row(0)]), product("in-1", [row(3)]), product("all-reserved", [row(2, 2)]),
    product("in-variant", [row(0)], [{ isActive: true, inventory: [row(0), row(1)] }]),
    product("sold-variant", [row(9)], [{ isActive: true, inventory: [row(0)] }]), product("in-2", [row(1)]),
  ];
  assert.deepEqual(home.soldOutLast(products).map(({ id }) => id), ["in-1", "in-variant", "in-2", "sold-1", "all-reserved", "sold-variant"]);
  assert.equal(products[0].id, "sold-1", "the list it gets stays as it is");
  assert.deepEqual(home.soldOutLast([]), []);
  const data = read("lib/home-page-data.ts");
  for (const shelf of ["popular", "newestVisible", "discounted"]) assert.match(data, new RegExp(`\\r?\\n    ${shelf}: soldOutLast\\(${shelf}\\),\\r?\\n`), shelf);
  assert.match(data, /\r?\n    featuredProducts,\r?\n/, "the admin's own order stays");
});

test("shelf arrows: none when every card fits, already in the first HTML", () => {
  const shelf = read("components/home/product-shelf.tsx");
  assert.match(shelf, /const overflows = more\.before \|\| more\.after;\r?\n/);
  assert.match(shelf, /\{overflows && <div className=\{`\$\{shelfArrowsClass\(count\)\} items-center gap-1\.5`\}>/);
  // The limits are the columns of the track.
  for (const part of ["sm:auto-cols-[calc((100%_-_2rem)/2.15)]", "md:auto-cols-[calc((100%_-_2rem)/3)]", "lg:auto-cols-[calc((100%_-_3rem)/4)]", "xl:auto-cols-[calc((100%_-_5rem)/6)]"]) assert.ok(PRODUCT_SHELF_TRACK_CLASS.includes(part), part);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, undefined].map((count) => shelfArrowsClass(count)), [
    "hidden", "hidden", "hidden sm:flex md:hidden", "hidden sm:flex lg:hidden", "hidden sm:flex xl:hidden", "hidden sm:flex xl:hidden", "hidden sm:flex", "hidden sm:flex",
  ]);
  const page = read("app/(customer)/(home)/page.tsx");
  assert.equal(page.match(/<ProductShelf /g)?.length, page.match(/<ProductShelf [^\n]* count=\{/g)?.length, "every home shelf gives its number of cards");
  assert.match(html(h(ProductShelf, { id: "x", eyebrow: "E", title: "T", href: "/", actionLabel: "A", count: 2, children: null })), /<div class="hidden items-center gap-1\.5">/);
  assert.match(shelf, /snap-x snap-mandatory /, "swipe with snap stays");
});

test("motion: every movement of the card stands inside a reduced-motion guard; zoom at most 1.03; hover only for a mouse", () => {
  const css = read("app/globals.css");
  const part = css.slice(css.indexOf("DESIGN-POLISH-1B"), css.search(/\r?\nbody \{/));
  const guarded = [...part.matchAll(/@media ([^{]*prefers-reduced-motion: no-preference\)) \{([\s\S]*?)\r?\n\}/g)];
  assert.deepEqual(guarded.map(([, query]) => query), ["(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)", "(hover: none) and (prefers-reduced-motion: no-preference)"]);
  const moves = (source: string) => source.match(/transform: [^;]+;/g) ?? [];
  assert.deepEqual(guarded.flatMap(([, , body]) => moves(body)), ["transform: translateY(-3px);", "transform: scale(1.03);", "transform: scale(0.98);"]);
  assert.equal(moves(part).length, 3, "no movement outside the guards");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.bagati-skeleton \{ animation: none; \}\r?\n[^\n]*transition: none !important;/);
  for (const path of ["components/home/product-shelf.tsx", "components/home/section-heading.tsx", "components/product-card.tsx", "components/quick-add-to-cart.tsx", "app/(customer)/(home)/page.tsx"]) {
    for (const [name] of read(path).matchAll(/[\w:/-]*(?:active|hover)[\w/-]*:-?(?:scale|translate)/g)) assert.match(name, /^motion-safe:/, `${path}: ${name}`);
  }
});

test("photos: the second one is not in the first HTML and waits for a mouse; the shimmer lies behind the first", () => {
  const markup = html(h(ProductCard, CARD));
  assert.doesNotMatch(markup, /b\.webp|data-card-second/);
  assert.match(markup, /<span aria-hidden="true" class="bagati-skeleton absolute inset-0"><\/span><img (?=[^>]*alt="Köynək")(?=[^>]*loading="lazy")/);
  assert.match(read("components/product-card.tsx"), /onPointerEnter=\{\(event\) => \{ if \(event\.pointerType === "mouse"\) setHovered\(true\); \}\}/);
  assert.match(html(h(ProductCard, { ...CARD, image: null })), /b\.webp/, "without a first photo the second takes its place, as before");
});

test("alt text: the product's or the store's name where it was empty", () => {
  assert.match(html(h(StoreStrip, { stores: [{ id: "s", name: "Ev Dünyası", logoUrl: "/l.webp", city: { name: "Bakı" } }] })), /<img alt="Ev Dünyası"/);
  assert.match(read("components/interactive-map-surface.tsx"), /<img src=\{marker\.logoUrl\} alt=\{marker\.name\}/);
  assert.match(read("components/product-gallery.tsx"), /<Image src=\{url\} alt=\{name\} fill sizes="80px"/);
  assert.doesNotMatch(read("components/product-card-image.tsx"), /alt=""/);
});

test("stores heading: on phones the link and the map button go under a long title together", () => {
  const page = read("app/(customer)/(home)/page.tsx");
  assert.match(page, /<HomeSectionHeading id="stores-title" [^\n]* wrapOnPhone>/);
  const heading = (wrapOnPhone?: boolean) => html(h(HomeSectionHeading, { id: "x", eyebrow: "E", title: "T", href: "/stores", wrapOnPhone }));
  assert.match(heading(true), /^<div class="[^"]*max-sm:flex-wrap/);
  assert.doesNotMatch(heading(), /max-sm:/, "the other headings are as before");
});
