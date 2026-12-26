/**
 * DESIGN-POLISH-2B (owner, 2026-12-27): the header folds to one row on the way down and opens on the way up, the hero's text and
 * buttons are one group, and the footer's link groups fold on phones. Heights and movements are measured in a browser
 * (release-output/design-polish-2b).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CustomerFooter } from "../components/customer-footer";
import { HEADER_BAR, HEADER_FOLD_STEP, nextHeaderFold, type HeaderFold } from "../components/header-fold";

(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");
const css = read("app/globals.css"), sticky = read("components/sticky-header.tsx"), footer = read("components/customer-footer.tsx");
/** Walks through the scroll positions on a page that starts `under` px below the top; returns folded or not after each. */
const walk = (positions: number[], held = false, under = 112) => {
  let now: HeaderFold = { folded: false, turn: positions[0] };
  return positions.map((y) => (now = nextHeaderFold(now, { y, contentTop: under - y, held })).folded);
};

test("header: folds after 24 px down, opens after 24 px up", () => {
  assert.equal(HEADER_FOLD_STEP, 24);
  assert.deepEqual(walk([500, 523, 524]), [false, false, true]);
  assert.deepEqual(walk([500, 600, 577, 576]), [false, true, true, false]);
});

test("header: trembling less than 24 px never changes it, open or folded; slow steps in one direction add up", () => {
  const tremble = Array.from({ length: 40 }, (_, i) => 700 + (i % 2 ? 11 : -11));
  assert.ok(walk(tremble).every((folded) => !folded));
  assert.ok(walk([500, 700, ...tremble]).slice(1).every(Boolean));
  assert.equal(walk(Array.from({ length: 26 }, (_, i) => 500 + i)).at(-1), true);
  assert.equal(walk([500, 700, ...Array.from({ length: 26 }, (_, i) => 700 - i)]).at(-1), false);
});

test("header: always open near the top, where folding would show an empty strip, and after a jump to the top", () => {
  assert.equal(HEADER_BAR, 56);
  assert.deepEqual(walk([0, 30, 55]), [false, false, false]);
  assert.deepEqual(walk([500, 600, 0]), [false, true, false]);
  assert.deepEqual(walk([0, 20, 40, 55, 78, 79, 90]), [false, false, false, false, false, true, true], "24 px are counted from there");
});

test("header: an open menu, the search field or a keyboard focus keeps it open", () => {
  assert.ok(walk([500, 600, 900], true).every((folded) => !folded));
  assert.match(sticky, /"details\[open\], \[aria-expanded='true'\], input:focus, select:focus, :focus-visible"/);
  assert.match(sticky, /header\.addEventListener\("focusin", updateFold\);/);
  assert.match(sticky, /Math\.max\(0, Math\.min\(window\.scrollY, end\)\)/, "the rubber band of iPhones is no direction");
});

test("header: folding never changes its box, so the page cannot move; the hidden row stays in the Tab order", () => {
  const folded = [...css.matchAll(/\.bagati-sticky-header\[data-fold="folded"\][^{]*\{([^}]*)\}/g)].map(([, body]) => body).join(" ");
  assert.match(folded, /transform: translateY\(calc\(-1 \* var\(--header-fold\)\)\);/); assert.match(folded, /opacity: 0;/);
  assert.doesNotMatch(folded, /height|margin|padding|display|visibility|top:/);
  assert.match(css, /\.bagati-sticky-header \{\r?\n {2}--header-fold: 56px;/); assert.match(css, /@media \(min-width: 768px\) \{\r?\n {2}\.bagati-sticky-header \{\r?\n {4}--header-fold: 45px;/);
  // 56 = the phone search field and its space below; 45 = the section row and its line. The rows must keep these heights.
  assert.match(read("components/search-form.tsx"), /mobile \? "h-\[46px\] /); assert.match(read("components/header.tsx"), /<div className="flex items-center gap-2 pb-2\.5 md:hidden">/);
});

test("reduced motion: header, hidden row and footer arrow change without a movement", () => {
  const calm = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n  html".replace("\n", css.includes("\r\n") ? "\r\n" : "\n")));
  assert.match(calm, /\.bagati-sticky-header::before, \.bagati-sticky-header \.storefront-header-main ~ \* \{ transition: none; \}/);
  assert.match(footer, /<ChevronDown [^>]*transition-transform [^>]*motion-reduce:transition-none/);
});

test("footer: four closed <details> groups on phones, plain titles from 640 px, no client code, the year is printed", () => {
  assert.doesNotMatch(footer, /["']use client["']/); assert.doesNotMatch(footer, /\bon[A-Z]\w+=\{|useState|useEffect/);
  assert.match(footer, /© \{new Date\(\)\.getFullYear\(\)\} \{settings\.siteName\}/);
  const html = renderToStaticMarkup(createElement(CustomerFooter, { settings: { siteName: "BAGATI", logoUrl: null, contactPhone: null, contactEmail: null, instagramUrl: null, facebookUrl: null, tiktokUrl: null } }));
  assert.ok(html.includes(`© ${new Date().getFullYear()} BAGATI`));
  const groups = [...html.matchAll(/<details class="([^"]*)"><summary class="([^"]*)"><h2 [^>]*>([^<]+)<\/h2><svg[^>]*>.*?<\/svg><\/summary><\/details><h2 class="[^"]*max-sm:hidden">([^<]+)<\/h2><ul class="([^"]*)">/g)];
  assert.deepEqual(groups.map((group) => group[3]), ["Alış-veriş", "Mağazalar və satıcılar", "Yardım və dəstək", "Hüquqi məlumat"]);
  for (const [, details, summary, button, title, list] of groups) {
    assert.equal(button, title); assert.match(details, /\bpeer\b.*sm:hidden/); assert.match(summary, /\bmin-h-12\b/);
    assert.match(list, /^hidden peer-open:grid .*sm:grid$/);
  }
});
