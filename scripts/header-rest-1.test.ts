/**
 * SMALL-FIXES-1 part A (2026-12-20): from 768 px the header row is 12 px lower once the page is scrolled. The page used to get 12 px
 * shorter with it, the scroll position moved back under the limit, the header grew again, and so on without end (a page resting 13-24 px
 * below the top). Now a margin takes over exactly those 12 px. Measured frame by frame in a browser: release-output/small-fixes-1-dec.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const css = read("app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");
const start = css.indexOf("@media (min-width: 768px) {\n  .bagati-sticky-header {"), wide = css.slice(start, css.indexOf("\n}\n", start));
const rule = (source: string, selector: string) => { const at = source.indexOf(`${selector} {`); assert.ok(at >= 0, selector); return source.slice(at, source.indexOf("}", at)); };
const px = (source: string, property: string) => Number(new RegExp(`\\b${property}: (\\d+)px;`).exec(source)?.[1]);

test("from 768 px the header always takes the same place: small row + margin = large row", () => {
  assert.ok(start > 0);
  const large = px(rule(wide, "\n  .storefront-header-main"), "min-height"), small = px(rule(wide, '.bagati-sticky-header[data-scrolled="true"] .storefront-header-main'), "min-height"), margin = px(rule(wide, '.bagati-sticky-header[data-scrolled="true"]'), "margin-bottom");
  assert.deepEqual([large, small, margin], [76, 64, 12], "the look at rest and when scrolled is the old one");
  assert.equal(small + margin, large);
});

test("row and margin move together, so the sum is right in every frame between the two", () => {
  // The row's transition is in its class list (Tailwind's default curve), the margin's in the style sheet.
  assert.match(read("components/header.tsx"), /className="storefront-header-main [^"]*transition-\[min-height\] duration-300 [^"]*motion-reduce:transition-none"/);
  assert.doesNotMatch(read("tailwind.config.ts"), /transitionTimingFunction/, "another default curve would pull them apart");
  // DESIGN-POLISH-2B: the shadow moved to the green layer (::before), so the header itself only moves its margin.
  assert.match(rule(wide, "\n  .bagati-sticky-header"), /transition: margin-bottom 300ms cubic-bezier\(0\.4, 0, 0\.2, 1\);/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.bagati-sticky-header \{ transition: none; \}/);
});

test("phones: the header never changes its size there, so it gets no margin", () => {
  const outside = css.slice(0, start) + css.slice(start + wide.length);
  assert.doesNotMatch(outside, /\.bagati-sticky-header[^{]*\{[^}]*margin/);
  assert.equal(px(rule(css, "\n.storefront-header-main"), "min-height"), 56);
});

test("the limit is the old one and the header still sticks to the top", () => {
  assert.match(read("components/sticky-header.tsx"), /const update = \(\) => setScrolled\(window\.scrollY > 12\);/);
  assert.match(rule(css, "\n.bagati-sticky-header"), /position: sticky;\n\s*top: 0;/);
});
