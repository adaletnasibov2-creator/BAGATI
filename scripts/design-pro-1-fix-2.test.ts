/**
 * DESIGN-PRO-1-FIX-2 (owner, 2026-12-20): on laptops the photo panel followed each photo's own shape (37%, 44% or 63% of the
 * banner), so the slides looked uneven. From 1024 px every slide has the same two parts: the text on the left 40%, the photo
 * panel on the right 60%. Positions are measured in a browser (release-output/design-pro-1-fix-2).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { HERO_PANEL } from "../components/home/hero-box";
import { HeroCarousel } from "../components/home/hero-carousel";

(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const render = (imageUrl: string | null) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never },
  h(HeroCarousel, { banners: imageUrl ? [{ id: "b", title: "Başlıq", description: "Mətn", imageUrl, buttonLabel: "Bax", href: "/deals" }] : [] })));

test("the panel is one fixed share of the banner, and the text has exactly the rest", () => {
  assert.equal(HERO_PANEL, "lg:left-[40%] lg:aspect-auto lg:h-full lg:w-[60%]");
  const carousel = read("components/home/hero-carousel.tsx");
  assert.match(carousel, /className="relative z-10 grid h-full [^"]*lg:w-\[40%\]/);
  assert.doesNotMatch(carousel, /xl:w-\[/, "no other width on larger laptops");
});

test("an uploaded and a built-in photo stand in the same panel, whole, on a blurred copy of the same file", () => {
  for (const html of [render("/b.webp"), render(null)]) {
    const images = html.match(/<img [^>]*>/g) ?? [];
    assert.equal(images.length, 2);
    const [copy, photo] = images;
    assert.equal(/ src="([^"]+)"/.exec(copy)?.[1], / src="([^"]+)"/.exec(photo)?.[1], "one download");
    assert.match(copy, /alt=""/); assert.match(copy, /object-cover blur-xl/);
    assert.ok(photo.includes(HERO_PANEL) && photo.includes("lg:object-contain lg:object-center"));
    assert.equal(html.split(HERO_PANEL).length - 1, 2, "the copy's frame and the photo");
  }
});

// DESIGN-POLISH-2B (owner): text and buttons are one group in the middle, no gap between them. The buttons still keep their place
// from slide to slide: the text always has the room of a two-line title and stands at the bottom of that room.
test("text and buttons: one group in the middle, and the buttons keep their place, one or two title lines", () => {
  const carousel = read("components/home/hero-carousel.tsx");
  assert.match(carousel, /lg:flex-col lg:items-start lg:justify-center /);
  assert.match(carousel, /<div key=\{slide\.id\} className="contents lg:flex lg:min-h-20 [^"]*lg:justify-end xl:min-h-\[152px\]">/);
  assert.match(carousel, /sm:max-w-none lg:mt-4 min-\[1360px\]:mt-5">/);
  assert.doesNotMatch(carousel, /lg:mt-auto/);
});

test("the loading picture shows the same panel", () => {
  assert.match(read("app/(customer)/(home)/loading.tsx"), /className=\{`absolute inset-x-0 top-0 aspect-\[4\/1\] \$\{HERO_PANEL\}`\}/);
});
