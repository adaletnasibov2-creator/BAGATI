/**
 * CUSTOMER-GALLERY-1 commit 2: customer product page UI (components/product-gallery.tsx and
 * components/product-variant-purchase.tsx): main photo first, full-screen viewer, colour cards, option groups above the
 * price, struck-through sold-out values, phone buy bar goes to the missing choice. No new visible text.
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PhotoViewer from "../components/photo-viewer";
import ProductGallery from "../components/product-gallery";
import { changedFiles, git, read, showAt, visibleDiff } from "./admin-products-1-scan";

(globalThis as { React?: typeof React }).React = React;

const BASE = "297f516";
const commitOf = (prefix: string) => git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const HELPERS = commitOf("CUSTOMER-GALLERY-1 helpers:");
const TASK = commitOf("CUSTOMER-GALLERY-1 ui:");
const FROM = HELPERS ?? BASE;
const GALLERY = "components/product-gallery.tsx";
const BOX = "components/product-variant-purchase.tsx";
const at = (path: string) => (TASK ? showAt(TASK, path) : read(path));
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

test("gallery: the main photo is a button that opens a modal viewer with close, previous / next and a counter", () => {
  const markup = renderToStaticMarkup(h(ProductGallery, { images: ["/a.webp", "/b.webp", "/c.webp"], name: "Üzük" }));
  assert.match(markup, /<button type="button" class="[^"]*cursor-zoom-in[^"]*"><img alt="Üzük, 1-ci şəkil"/, "the photo itself is the button (its name is the photo's alt)");
  // PHOTOS-VIEW-1 stage C: the gallery opens the shared viewer, which exists only while it is open.
  assert.doesNotMatch(markup, /<dialog/);
  const large = (photos: string[]) => renderToStaticMarkup(h(PhotoViewer, { photos, start: 0, label: "Üzük", onClose: () => {}, returnFocus: () => null }));
  const viewer = large(["/a.webp", "/b.webp", "/c.webp"]);
  assert.match(viewer, /<dialog [^>]*aria-label="Üzük" class="[^"]*h-\[100dvh\][^"]*">/);
  assert.equal(count(viewer, /aria-label="Bağla"/g), 1);
  assert.equal(count(viewer, /aria-label="Əvvəlki şəkil"/g), 1);
  assert.equal(count(viewer, /aria-label="Növbəti şəkil"/g), 1);
  assert.match(viewer, />1 \/ 3<\/span>/);
  // DESIGN-T6 pins still hold: one thumbnail in the tab order, roving tabindex, pressed state.
  assert.equal(count(markup, /tabindex="0"/g), 1);
  assert.equal(count(markup, /tabindex="-1"/g), 2);
  assert.equal(count(markup, /role="group" aria-label="Məhsul şəkilləri"/g), 1);

  const single = renderToStaticMarkup(h(ProductGallery, { images: ["/a.webp"], name: "Üzük" }));
  assert.match(single, /cursor-zoom-in/);
  assert.match(large(["/a.webp"]), /aria-label="Bağla"/);
  assert.doesNotMatch(large(["/a.webp"]), /Əvvəlki şəkil|Növbəti şəkil/, "one photo: no arrows in the viewer");
  assert.doesNotMatch(single, /Əvvəlki şəkil|Növbəti şəkil|role="group"/);

  const none = renderToStaticMarkup(h(ProductGallery, { images: [], name: "Üzük" }));
  assert.doesNotMatch(none, /cursor-zoom-in/, "no photo: nothing to open");
  assert.match(none, /Şəkil yoxdur/);
});

test("gallery source: native modal dialog (focus trap, Esc), arrows + swipe, focus back to the photo, readable focus ring", () => {
  const source = at(GALLERY);
  assert.match(source, /viewer\.current\.showModal\(\);/);
  assert.match(source, /onClose=\{onViewerClosed\}/);
  assert.match(source, /function onViewerClosed\(\) \{ document\.documentElement\.style\.overflow = ""; zoom\.current\?\.focus\(\); \}/);
  assert.match(source, /event\.key !== "ArrowLeft" && event\.key !== "ArrowRight"/);
  assert.match(source, /Math\.abs\(end - start\) < 50/, "a swipe of 50 px or more changes the photo");
  assert.match(source, /focusRingInverse\);/, "gold focus ring on the dark viewer");
  assert.doesNotMatch(source, /from "(?!react|next\/image|lucide-react|@\/components\/ui\/cx)[^"]+"/, "no new package or module");
});

test("product box: option groups under the name, above the price; colour cards; struck sold-out values", () => {
  const box = at(BOX);
  const groups = box.indexOf("hasVariants && axes.map((axis, axisIndex) =>");
  assert.ok(groups > box.indexOf('id="product-title"') && groups < box.indexOf('className="mt-5 border-y border-line py-5"'), "name -> options -> price");
  assert.ok(box.indexOf('className="mt-5 border-y border-line py-5"') < box.indexOf('id="product-quantity"'), "price -> quantity -> add");
  assert.equal(count(box, /<fieldset /g), 1, "one set of option groups (no duplicate colour control)");
  assert.match(box, /const cards = axisIndex === 0 \? colourCards\(\{ variants, axes, selection \}\) : null;/);
  assert.match(box, /chipState\(\{ variants, axes, axisIndex, value, selection \}\)/);
  assert.doesNotMatch(box, /const available = variants\.some\(/, "the inline rule now lives in chipState (same rule, tested in commit 1)");
  assert.equal(count(box, /line-through decoration-2/g), 2, "chips and colour cards");
  assert.equal(count(box, /<span className="sr-only"> · Tükənib<\/span>/g), 2, "Tükənib for screen readers only");
  assert.doesNotMatch(box, /" · Tükənib"/, "no visible Tükənib on the chips");
  assert.match(box, /disabled=\{state\.disabled\}/);
  assert.match(box, /disabled=\{card\.disabled\}/);
  assert.match(box, /"min-h-11 rounded-full border px-4 py-2 text-sm font-medium transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:border-dashed disabled:text-fg-muted disabled:opacity-60"/, "44 px chip kept");
  assert.match(box, /card\.selected \? "border-primary" : "border-line hover:border-brand-300"/);
});

test("product box: main photos until a colour is picked; buy bar goes to the missing group", () => {
  const box = at(BOX);
  assert.match(box, /const \[buyerPicked, setBuyerPicked\] = useState\(false\);/);
  assert.match(box, /galleryFor\(\{ variants, axes, selection, selectedVariant, productImages, buyerPicked \}\)/);
  assert.match(box, /if \(revealsVariantPhotos\(axes, axis\)\) setBuyerPicked\(true\);/);
  assert.match(box, /const missingAxis = hasVariants \? firstMissingAxis\(axes, selection\) : null;/);
  assert.match(box, /group\.scrollIntoView\(\{ behavior: reduce \? "auto" : "smooth", block: "center" \}\);/);
  assert.match(box, /group\.querySelector<HTMLButtonElement>\("button:not\(:disabled\)"\)\?\.focus\(\{ preventScroll: true \}\);/);
  assert.match(box, /onClick=\{\(\) => missingAxis === null \? void add\(\) : goToMissingChoice\(missingAxis\)\} disabled=\{missingAxis === null && !canAdd\}/);
  assert.match(box, /onClick=\{\(\) => void add\(\)\} disabled=\{!canAdd\} className=\{cx\(buttonClass\(\{ size: "lg" \}\), "min-w-0 flex-1"\)\}/, "the main button is unchanged");
});

test("texts: nothing new is visible; every added string or label already exists in the code at BASE", () => {
  const { added, removed } = visibleDiff(FROM, TASK, [GALLERY, BOX]);
  assert.deepEqual(removed, [], "no text removed");
  // Not texts: key names and a media query (code). "· Tükənib" is the existing word, now sr-only on chips and cards.
  const code = [`${GALLERY}: ArrowLeft`, `${GALLERY}: ArrowRight`, `${BOX}: (prefers-reduced-motion: reduce)`];
  assert.deepEqual(added, [...code, `${GALLERY}: Bağla`, `${GALLERY}: Növbəti şəkil`, `${GALLERY}: Əvvəlki şəkil`, `${BOX}: · Tükənib`].sort());
  for (const line of added.filter((entry) => !code.includes(entry))) {
    const text = line.slice(line.indexOf(": ") + 2);
    assert.ok(git("grep", "-l", "-F", text, BASE, "--", "app", "components").trim(), `${text} exists at BASE`);
  }
  // Plain words too: every attribute text (aria-label / alt / title / placeholder) on an added line is an existing one.
  const diff = TASK ? git("diff", "-U0", FROM, TASK, "--", GALLERY, BOX) : git("diff", "-U0", FROM, "--", GALLERY, BOX);
  const attrs = diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).flatMap((line) => [...line.matchAll(/(?:aria-label|alt|title|placeholder)="([^"]*)"/g)].map((m) => m[1]));
  for (const text of attrs) assert.ok(["", "Bağla", "Əvvəlki şəkil", "Növbəti şəkil"].includes(text), `unexpected label "${text}"`);
});

test("scope: the two components, the DESIGN-T6 pin update and this test", () => {
  const expected = [GALLERY, BOX, "scripts/customer-gallery-1-ui.test.ts", "scripts/design-t6.test.ts"].sort();
  const files = TASK ? changedFiles(FROM, TASK) : [];
  if (TASK) assert.deepEqual(files.sort(), expected);
});
