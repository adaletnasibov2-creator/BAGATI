/**
 * DESIGN-POLISH-3: product page. From 1024 px a 4:5 photo stage with the thumbnails at its left and a buy box that stays in view
 * only when all of it fits under the folded header; on phones the thumbnails stand above the buy bar; a shimmer while a photo
 * loads. Look and motion only. Real sizes were measured in a browser (the task's report).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ProductGallery from "../components/product-gallery";
import { buyBoxFits } from "../components/product-variant-purchase";
import { mount } from "./mount-component";

(globalThis as { React?: typeof React }).React = React;

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const css = read("app/globals.css");
const gallery = read("components/product-gallery.tsx");
const box = read("components/product-variant-purchase.tsx");
const part = css.slice(css.indexOf("/* DESIGN-POLISH-3"), css.search(/\r?\nbody \{/));
const render = (images: string[]) => renderToStaticMarkup(h(ProductGallery, { images, name: "Üzük" }));
const stageOf = (html: string) => /<div class="(relative flex aspect-square [^"]*)"/.exec(html)![1];

test("one fixed stage shape: square, 4:5 from 1024 px, the same for every number of photos and never set from the photo", () => {
  const stage = stageOf(render(["/a.webp"]));
  for (const photos of [[], ["/a.webp", "/b.webp"], ["/a.webp", "/b.webp", "/c.webp", "/d.webp", "/e.webp", "/f.webp"]]) assert.equal(stageOf(render(photos)), stage);
  for (const name of ["aspect-square", "max-h-[var(--gallery-max,680px)]", "max-sm:w-[calc(100%+28px)]", "max-sm:-mx-[14px]", "lg:aspect-[4/5]", "lg:max-h-none", "lg:ml-[var(--gallery-strip,0px)]"]) assert.ok(stage.split(" ").includes(name), name);
  assert.doesNotMatch(gallery, /style=\{/, "nothing about a loaded photo sets a size");
});

test("laptops: the thumbnails are a strip at the left that scrolls by itself; the selected one has the primary border", () => {
  const strip = /role="group" aria-label="Məhsul şəkilləri" class="([^"]*)"/.exec(render(["/a.webp", "/b.webp"]))![1].split(" ");
  for (const name of ["flex", "overflow-x-auto", "lg:absolute", "lg:-inset-y-1", "lg:-left-1", "lg:flex-col", "lg:overflow-y-auto", "lg:overflow-x-hidden"]) assert.ok(strip.includes(name), name);
  assert.match(gallery, /return <div className="relative min-w-0">/, "the strip is as high as the stage");
  assert.match(gallery, /selected === index \? "border-primary" : "border-transparent hover:border-brand-300"/);
  // 80 px thumbnails and 12 px between them and the photo.
  assert.match(gallery, /sm:h-20 sm:w-20/); assert.match(part, /\[data-product-columns="thumbnails"\] \{\r?\n {2}--gallery-strip: 92px;/);
  assert.match(part, /\[data-product-columns\] \{\r?\n {2}--gallery-strip: 0px;/, "one photo: no empty room at its left");
  assert.match(box, /const thumbnails = productImages\.length > 1 \|\| variants\.some\(variant => variant\.images\.length > 1\);/, "the same room for every colour");
});

test("keyboard: Left/Right everywhere; Up/Down only from 1024 px, where the strip is vertical", () => {
  const press = (key: string, wide: boolean) => {
    const matchMedia = (query: string) => ({ matches: wide && query === "(min-width: 1024px)" });
    Object.assign(globalThis, { window: { matchMedia, addEventListener() {}, removeEventListener() {} } });
    const view = mount(ProductGallery, { images: ["/a.webp", "/b.webp", "/c.webp"], name: "Üzük" });
    let stopped = false;
    view.all().find((item) => item.props.role === "group")!.props.onKeyDown({ key, preventDefault: () => { stopped = true; } });
    const selected = view.all().filter((item) => typeof item.props["aria-pressed"] === "boolean").findIndex((item) => item.props["aria-pressed"]);
    view.unmount();
    return [selected, stopped];
  };
  try {
    for (const wide of [true, false]) { assert.deepEqual(press("ArrowRight", wide), [1, true]); assert.deepEqual(press("ArrowLeft", wide), [2, true]); assert.deepEqual(press("End", wide), [2, true]); }
    assert.deepEqual(press("ArrowDown", true), [1, true]); assert.deepEqual(press("ArrowUp", true), [2, true]);
    assert.deepEqual(press("ArrowDown", false), [0, false], "phones: the key scrolls the page as before");
  } finally { delete (globalThis as { window?: unknown }).window; }
});

test("buy box: sticky only when all of it fits under the folded header, only from 1024 px, and never behind the header", () => {
  assert.equal(buyBoxFits(582, 768), true); assert.equal(buyBoxFits(1118, 1080), false);
  assert.equal(buyBoxFits(672, 768), true); assert.equal(buyBoxFits(673, 768), false, "64 + 16 + 672 + 16 = 768");
  assert.match(box, /box\.dataset\.buyBox = buyBoxFits\(box\.offsetHeight, window\.innerHeight\) \? "fits" : "tall";/);
  assert.match(box, /<div ref=\{buyBox\} data-buy-box="" /, "not sticky until it is measured");
  assert.match(box, /observer\.disconnect\(\); window\.removeEventListener\("resize", measure\);/);
  const laptop = part.slice(part.indexOf("@media (min-width: 1024px)"));
  assert.match(laptop, /\[data-buy-box="fits"\] \{\r?\n {4}position: sticky;\r?\n {4}top: 125px;/); // 109 + 16
  assert.match(laptop, /body:has\(\[data-fold="folded"\]\) \[data-buy-box="fits"\] \{\r?\n {4}top: 80px;/); // 64 + 16
  assert.equal(css.match(/position: sticky;/g)?.length, 2, "the header and this box");
  assert.doesNotMatch(css, /data-buy-box="tall"/); assert.doesNotMatch(box, /className="[^"]*\blg:sticky\b/);
});

test("phones: a photo with thumbnails is only as high as the first screen allows, so they are not behind the buy bar", () => {
  assert.match(part, /--gallery-max: max\(15rem, calc\(100svh - 25\.75rem\)\);/);
  assert.match(part, /@media \(min-width: 640px\) \{\r?\n {2}\[data-product-columns="thumbnails"\] \{\r?\n {4}--gallery-max: min\(680px, max\(20rem, calc\(100svh - 27\.5rem\)\)\);/);
  assert.match(part, /@media \(min-width: 768px\) \{\r?\n {2}\[data-product-columns="thumbnails"\] \{\r?\n {4}--gallery-max: min\(680px, max\(20rem, calc\(100svh - 26rem\)\)\);/);
  assert.match(box, /<div data-product-columns=\{thumbnails \? "thumbnails" : ""\} /, "one photo keeps the full square");
  assert.match(gallery, /"relative h-14 w-14 shrink-0 /, "56 px: over the 44 px of a touch target");
});

test("the selected thumbnail comes into view in its strip only; at once with reduced motion", () => {
  assert.match(gallery, /const reduce = window\.matchMedia\?\.\("\(prefers-reduced-motion: reduce\)"\)\.matches;\r?\n\s*strip\.scrollBy\(\{[^\n]*behavior: reduce \? "auto" : "smooth" \}\);\r?\n\s*\}, \[selected\]\);/);
  assert.doesNotMatch(gallery, /scrollIntoView/, "the page itself never moves");
});

test("reduced motion: the buy box and the shimmer stand still", () => {
  const calm = css.slice(css.search(/@media \(prefers-reduced-motion: reduce\) \{\r?\n {2}html/));
  assert.match(calm, /\[data-buy-box="fits"\] \{ transition: none; \}/); assert.match(calm, /\.bagati-skeleton \{ animation: none; \}/);
  assert.doesNotMatch(part, /animation|transform/);
});

test("shimmer behind the photo until it is there; the soft copy only for unusual shapes; no second zoom", () => {
  const shimmer = '<span aria-hidden="true" class="bagati-skeleton absolute inset-0"></span>';
  assert.ok(render(["/a.webp"]).includes(shimmer)); assert.ok(!render([]).includes("bagati-skeleton"), "no photo: the text, no shimmer");
  const view = mount(ProductGallery, { images: ["/a.webp"], name: "Üzük" });
  const has = (name: string) => view.all().some((item) => String(item.props.className ?? "").includes(name));
  const load = (naturalWidth: number, naturalHeight: number) => view.all().find((item) => item.props.alt === "Üzük" && item.props.onLoad)!.props.onLoad({ currentTarget: { naturalWidth, naturalHeight } });
  assert.ok(has("bagati-skeleton"));
  load(900, 1200); assert.ok(!has("bagati-skeleton")); assert.ok(has("lg:hidden"), "3:4: no soft copy from 1024 px");
  for (const [width, height] of [[1600, 900], [1000, 1000], [500, 1200]]) { load(width, height); assert.ok(!has("lg:hidden"), `${width}x${height}`); }
  view.unmount();
  assert.doesNotMatch(gallery, /hover:scale|group-hover:scale/);
  assert.equal(gallery.match(/cursor-zoom-in/g)?.length, 1);
});
