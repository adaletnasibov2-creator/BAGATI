/**
 * DESIGN-PRO-1-FIX-1 (owner, 2026-12-20): 16 categories wrapped onto two rows on laptops and pushed the banner off the first
 * screen. From 1024 px: the banner first (4:1, photo whole), then ONE row of 72 px circles with arrows; phones as approved.
 * Positions and sizes are measured in a browser (release-output/design-pro-1-fix-1).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CategoryStrip } from "../components/home/category-strip";
import { HERO_BOX } from "../components/home/hero-box";
import { BANNER_RATIO } from "../lib/banner-crop";

(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const page = read("app/(customer)/(home)/page.tsx"), loading = read("app/(customer)/(home)/loading.tsx"), strip = read("components/home/category-strip.tsx");

test("laptops: the banner comes before the categories, on the page and on its loading picture; phones keep the order", () => {
  assert.match(page, /<div className="flex flex-col">\n\s*\{categories\.length > 0 && <section className="container [^"]*lg:order-2" aria-labelledby="categories-title">/);
  assert.match(page, /<section className="container [^"]*lg:order-1">\n\s*<HeroCarousel/);
  assert.ok(loading.indexOf("lg:order-2") > 0 && loading.indexOf("lg:order-2") < loading.indexOf("lg:order-1"));
  assert.ok(loading.indexOf("lg:order-1") < loading.indexOf("<div className={HERO_BOX}>"));
});

test("banner box: exactly the shape of the crop tool's 2000 x 500 picture from 1024 px, a 4:1 strip plus the text below", () => {
  // STORE-COVER-1: the store tool now makes 2400 x 1000 (2.4:1) store covers; home banners have their own tool
  // (lib/home-banner-crop.ts), and this home box keeps its 4:1 shape (the classes below are unchanged).
  assert.equal(BANNER_RATIO, 2.4);
  for (const part of ["h-[max(168px,calc((100vw-28px)/4+76px))]", "sm:h-[calc((100vw-56px)/4+176px)]", "lg:aspect-[4/1]", "lg:h-auto"]) assert.ok(HERO_BOX.split(" ").includes(part), part);
});

test("categories: one scrolling row that can never wrap, 72 px circles, two name lines, no word broken in the middle", () => {
  const html = renderToStaticMarkup(h(CategoryStrip, { label: "Məhsul kateqoriyaları", children: h("a", { href: "/x" }, "Supermarket") }));
  assert.match(html, /<nav aria-label="Məhsul kateqoriyaları" class="[^"]*\bflex\b[^"]*overflow-x-auto/);
  assert.doesNotMatch(strip + page.slice(page.indexOf("<CategoryStrip"), page.indexOf("</CategoryStrip>")), /flex-wrap|lg:grid-cols|break-words|overflow-wrap|break-all/);
  const tile = page.slice(page.indexOf("<CategoryStrip"), page.indexOf("</CategoryStrip>"));
  assert.match(tile, /min-w-min shrink-0/); assert.match(tile, /lg:flex-\[1_0_5rem\]/); assert.match(tile, /lg:h-\[72px\] lg:w-\[72px\]/);
  assert.match(tile, /<span className="line-clamp-2 /);
  assert.doesNotMatch(html, /<button/, "no arrows before the browser has seen that the row does not fit");
});

test("category arrows: named for screen readers, only from 1024 px, focus is kept at the end, reduced motion respected", () => {
  assert.match(strip, /"Əvvəlki kateqoriyalar" : "Növbəti kateqoriyalar"/);
  assert.match(strip, /"absolute [^"]*\bhidden\b[^"]*lg:grid"/);
  assert.match(strip, /aria-disabled=\{!available\}/); assert.doesNotMatch(strip, /\sdisabled=/);
  assert.match(strip, /prefers-reduced-motion: reduce/);
});

test("shelf arrows are greyed out when there is nothing more to show", () => {
  const shelf = read("components/home/product-shelf.tsx");
  assert.equal(shelf.match(/aria-disabled=\{!more\.(before|after)\}/g)?.length, 2); assert.equal(shelf.match(/aria-disabled:opacity-40/g)?.length, 1); assert.equal(shelf.match(/className=\{ARROW\}/g)?.length, 2, "one class for both arrows (DESIGN-POLISH-1B)");
});

test("other pages: the filter fields are one row from 1024 px (DESIGN-PRO-1 phase 4; before, two rows)", () => {
  const list = read("app/(customer)/products/(list)/page.tsx"), store = read("components/store-filter-select.tsx");
  assert.match(list, /lg:grid-cols-12 lg:items-start /); assert.match(list, /cx\(controlClass\(\), "col-span-2 lg:col-span-3"\)/);
  assert.match(store, /"contents lg:col-span-5 lg:grid lg:min-w-0 /);
});
