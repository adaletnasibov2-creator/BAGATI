/**
 * CUSTOMER-GALLERY-2 commit 2: customer product page UI. The colour row starts with the main-product card (main photo,
 * product name; selected on opening), the chosen colour can be tapped again to go back, and from 1024 px the gallery
 * stage follows the photo's shape within the screen height. No new visible text.
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ProductGallery from "../components/product-gallery";
import { changedFiles, git, read, showAt, visibleDiff } from "./admin-products-1-scan";

(globalThis as { React?: typeof React }).React = React;

const BASE = "f9d6ce9";
const commitOf = (prefix: string) => git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const HELPERS = commitOf("CUSTOMER-GALLERY-2 helpers:");
const TASK = commitOf("CUSTOMER-GALLERY-2 ui:");
const FROM = HELPERS ?? BASE;
const GALLERY = "components/product-gallery.tsx";
const BOX = "components/product-variant-purchase.tsx";
const at = (path: string) => (TASK ? showAt(TASK, path) : read(path));

test("gallery stage: square on phones; from 1024 px the photo's ratio within the screen height; smaller padding", () => {
  const markup = renderToStaticMarkup(h(ProductGallery, { images: ["/a.webp", "/b.webp"], name: "Üzük" }));
  assert.match(markup, /<div class="relative flex aspect-square max-h-\[680px\] [^"]* sm:w-full lg:aspect-\[4\/3\] lg:max-h-\[max\(20rem,calc\(100dvh_-_18rem\)\)\]"/, "DESIGN-PRO-1 phase 2: one fixed shape, so nothing moves when the photo loads");
  assert.match(markup, /class="object-contain"/); // DESIGN-PRO-1 phase 2: the photo fills the stage, no inner margin
  const source = at(GALLERY);
  assert.match(source, /onLoad=\{event => readRatio\(image, event\.currentTarget\)\}/);
  assert.match(source, /Math\.min\(2\.5, Math\.max\(0\.5, img\.naturalWidth \/ img\.naturalHeight\)\)/, "extreme shapes are bounded");
  // GALLERY-1 pieces kept.
  assert.match(markup, /cursor-zoom-in/);
  // PHOTOS-VIEW-1 stage C: the large view is the shared viewer, rendered only while it is open (f2-gallery-scroll.test.ts).
  assert.doesNotMatch(markup, /<dialog/);
  assert.match(source, /viewer\.current\.showModal\(\);/);
});

test("product box: main-product card first in the colour row, product name as its label, selection rules from the lib", () => {
  const box = at(BOX);
  assert.match(box, /const cards = axisIndex === 0 \? colourRow\(\{ variants, axes, selection, productImages \}\) : null;/);
  assert.match(box, /\{card\.kind === "main" \? name : card\.value\}<\/span>/, "photo card label: the product name (no new text)");
  assert.match(box, /optionChip\(axis\.name, card\.value, card, card\.kind === "main" \? name : card\.value\)/, "no main photo: a chip with the product name");
  assert.match(box, /useState<Record<string, string>>\(\(\) => initialSelection\(axes, initialVariant\)\)/);
  assert.match(box, /setSelection\(chooseOption\(\{ variants, axes, selection, axis, value \}\)\);/);
  assert.match(box, /buyerPicked: showsVariantPhotos\(axes, selection, pickedAny\)/);
  assert.doesNotMatch(box, /delete next\[other\.name\]/, "the choose rule lives in the lib (tested)");
  // GALLERY-1 pieces kept: struck sold-out values, sr-only Tükənib, buy bar to the missing group.
  assert.equal(box.match(/line-through decoration-2/g)?.length, 2);
  assert.equal(box.match(/<span className="sr-only"> · Tükənib<\/span>/g)?.length, 2);
  assert.match(box, /onClick=\{\(\) => missingAxis === null \? void add\(\) : goToMissingChoice\(missingAxis\)\} disabled=\{missingAxis === null && !canAdd\}/);
});

test("the add-to-cart request, login memory and messages are untouched", () => {
  const before = showAt(BASE, BOX), after = at(BOX);
  const slice = (text: string) => text.slice(text.indexOf("async function add() {"), text.indexOf("const canAdd ="));
  assert.equal(slice(after), slice(before));
  const tail = (text: string) => text.slice(text.indexOf("const canAdd ="), text.indexOf("/** CUSTOMER-GALLERY-1: one option button"));
  assert.equal(tail(after), tail(before), "canAdd, stock text, quantity and button label unchanged");
});

test("texts: nothing new is visible (plain words included)", () => {
  const { added, removed } = visibleDiff(FROM, TASK, [GALLERY, BOX]);
  // The stage's Tailwind class list (brackets / commas in max(...) are outside the scanner's class-token pattern).
  const stageClass = `${GALLERY}: relative flex aspect-square max-h-[680px] items-center justify-center overflow-hidden rounded-feature border border-line bg-surface-sunken text-sm text-fg-muted lg:aspect-[var(--photo-ratio)] lg:max-h-[max(20rem,calc(100dvh_-_18rem))]`;
  assert.deepEqual({ added: added.filter((entry) => entry !== stageClass), removed }, { added: [], removed: [] });
  const diff = TASK ? git("diff", "-U0", FROM, TASK, "--", GALLERY, BOX) : git("diff", "-U0", FROM, "--", GALLERY, BOX);
  const plus = diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));
  const attrs = plus.flatMap((line) => [...line.matchAll(/(?:aria-label|alt|title|placeholder)="([^"]*)"/g)].map((m) => m[1]));
  assert.deepEqual(attrs, [], "no new label");
  // Words between tags on changed lines: every one on a + line must also be on a - line (an edited line, same words).
  const words = (lines: string[]) => lines.flatMap((line) => [...line.replace(/className=\{?"[^"]*"/g, "").matchAll(/>([^<>{}]*[A-Za-zƏəĞğİıÖöÜüŞşÇç][^<>{}]*)</g)].map((m) => m[1].trim())).filter(Boolean);
  const minus = diff.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
  const left = words(minus);
  const fresh = words(plus).filter((word) => { const index = left.indexOf(word); if (index < 0) return true; left.splice(index, 1); return false; });
  assert.deepEqual(fresh, [], "no new words between tags");
});

test("scope: the two components and this test", () => {
  if (TASK) assert.deepEqual(changedFiles(FROM, TASK).sort(), [GALLERY, BOX, "scripts/customer-gallery-2-ui.test.ts"].sort());
});
