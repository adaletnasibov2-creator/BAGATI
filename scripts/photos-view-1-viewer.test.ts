/**
 * PHOTOS-VIEW-1 commit 1: the shared large photo viewer (lib/photo-viewer.ts, components/photo-viewer.tsx) and its places
 * in the product forms. The real behaviour (dialog, Back, fingers) is checked in a browser; see the stage A report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PhotoViewer from "../components/photo-viewer";
import VendorImageUploader from "../components/vendor-image-uploader";
import { clampView, FIT, fittedSize, insidePhoto, MAX_SCALE, neighbours, swipeStep, TAP_SCALE, toggleZoom, wrapIndex, zoomAt, type Point, type View } from "../lib/photo-viewer";
import { PHOTOS_VIEW_TEXT } from "../lib/photos-view-text";

// tsx compiles the component's JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const stage = { width: 400, height: 800 };
const square = fittedSize({ width: 1600, height: 1600 }, stage);
/** Which part of the photo (in pixels of the whole, unzoomed photo) is under this point of the stage. */
const under = (point: Point, view: View) => ({ x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale });
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 0.001, `${what}: ${actual} instead of ${expected}`);

test("the whole photo fits in the stage, in its own shape", () => {
  assert.deepEqual(square, { width: 400, height: 400 });
  assert.deepEqual(fittedSize({ width: 1600, height: 800 }, stage), { width: 400, height: 200 });
  assert.deepEqual(fittedSize({ width: 100, height: 400 }, stage), { width: 200, height: 800 });
  assert.deepEqual(fittedSize(null, stage), stage, "not loaded yet");
});

test("zoom: 1 to 4; the part under the finger or mouse stays under it", () => {
  const point = { x: 60, y: -40 };
  const zoomed = zoomAt(FIT, 3, point, square, stage);
  assert.equal(zoomed.scale, 3);
  near(under(point, zoomed).x, 60, "x under the finger");
  // 400 px high at 3x = 1200 px in an 800 px stage: it can move by 200 px at most.
  assert.ok(Math.abs(zoomed.y) <= 200);
  assert.equal(zoomAt(FIT, 99, point, square, stage).scale, MAX_SCALE);
  assert.deepEqual(zoomAt(zoomed, 0.2, point, square, stage), FIT, "zoomed out = the whole photo in the middle");
});

test("pinch: the photo follows the middle of the two fingers", () => {
  const start = zoomAt(FIT, 3, { x: 0, y: 0 }, square, stage);
  const moved = zoomAt(start, 4, { x: 10, y: 5 }, square, stage, { x: 40, y: 25 });
  near(under({ x: 40, y: 25 }, moved).x, under({ x: 10, y: 5 }, start).x, "x");
  near(under({ x: 40, y: 25 }, moved).y, under({ x: 10, y: 5 }, start).y, "y");
});

test("a zoomed photo can be moved only to its own edges", () => {
  assert.deepEqual(clampView({ scale: 2, x: 5000, y: -5000 }, square, stage), { scale: 2, x: 200, y: -0 }, "800 px wide in 400; exactly as high as the stage");
  assert.deepEqual(clampView({ scale: 4, x: -5000, y: 5000 }, square, stage), { scale: 4, x: -600, y: 400 });
  assert.deepEqual(clampView({ scale: 1, x: 30, y: 30 }, square, stage), FIT);
});

test("double tap and click: close up at that point, again = the whole photo", () => {
  const close = toggleZoom(FIT, { x: 50, y: 0 }, square, stage);
  assert.equal(close.scale, TAP_SCALE);
  near(under({ x: 50, y: 0 }, close).x, 50, "x");
  assert.deepEqual(toggleZoom(close, { x: 0, y: 0 }, square, stage), FIT);
});

test("beside the photo, swipes, first and last photo, photos loaded in advance", () => {
  assert.equal(insidePhoto({ x: 0, y: 199 }, FIT, square), true);
  assert.equal(insidePhoto({ x: 0, y: 201 }, FIT, square), false);
  assert.equal(swipeStep({ x: -60, y: 10 }), 1, "to the left = next");
  assert.equal(swipeStep({ x: 60, y: 10 }), -1);
  assert.equal(swipeStep({ x: -49, y: 0 }), 0, "too short");
  assert.equal(swipeStep({ x: -60, y: 90 }), 0, "up or down is not a swipe");
  assert.deepEqual([wrapIndex(5, 5), wrapIndex(-1, 5), wrapIndex(2, 5), wrapIndex(0, 0)], [0, 4, 2, 0]);
  assert.deepEqual(neighbours(["a", "b", "c", "d"], 0), ["b", "d"], "only the two next to it");
  assert.deepEqual(neighbours(["a", "b"], 0), ["b"], "nothing twice");
  assert.deepEqual(neighbours(["a"], 0), []);
  assert.deepEqual(neighbours([], 0), []);
});

test("texts: exactly as approved (P1, P2, P3, P5)", () => {
  assert.equal(PHOTOS_VIEW_TEXT.open(2, 5), "Şəkil 2 / 5, böyük göstər");
  assert.equal(PHOTOS_VIEW_TEXT.position(2, 5), "Şəkil 2 / 5");
  assert.equal(PHOTOS_VIEW_TEXT.newTab, "Yeni pəncərədə aç");
  assert.deepEqual([PHOTOS_VIEW_TEXT.zoomIn, PHOTOS_VIEW_TEXT.zoomOut], ["Böyüt", "Kiçilt"]);
  assert.equal(PHOTOS_VIEW_TEXT.broken, "Şəkil açılmadı");
});

const viewer = (photos: string[], start = 0) => renderToStaticMarkup(createElement(PhotoViewer, { photos, start, label: "Məhsul şəkilləri", onClose: () => {}, returnFocus: () => null }));

test("viewer: the stored file, counter, named 44 px buttons that never send the form", () => {
  const url = "https://cdn.example.invalid/vendors/s/b.jpg", markup = viewer(["/a.jpg", url, "/c.jpg"], 1);
  assert.ok(markup.includes(`<img src="${url}" alt="Şəkil 2 / 3"`), "the file itself, not a resized copy");
  assert.match(markup, />2 \/ 3<\/span>/);
  assert.match(markup, /<dialog [^>]*aria-label="Məhsul şəkilləri"/);
  assert.ok(markup.includes(`href="${url}" target="_blank" rel="noopener noreferrer" aria-label="Yeni pəncərədə aç"`));
  for (const name of ["Bağla", "Böyüt", "Kiçilt", "Əvvəlki şəkil", "Növbəti şəkil"]) assert.match(markup, new RegExp(`<button type="button" aria-label="${name}"`), name);
  for (const tag of markup.match(/<button [^>]*>/g) ?? []) assert.ok(tag.includes('type="button"') && tag.includes("h-11 w-11"), tag);
  const single = viewer(["/a.jpg"]);
  assert.doesNotMatch(single, /Əvvəlki şəkil|Növbəti şəkil|1 \/ 1</, "one photo: no arrows, no counter");
});

test("viewer source: the page always scrolls again; Back closes the photo; no new package", () => {
  const source = read("components/photo-viewer.tsx");
  assert.match(source, /element\?\.showModal\(\);/);
  assert.match(source, /return \(\) => \{[^}]*removeEventListener\("popstate", onBack\);[\s\S]*?root\.style\.overflow = overflow;/, "in the clean-up, so also when the form around it goes away (F2)");
  assert.match(source, /window\.history\.pushState\(\{ photoViewer: entry \}, ""\)/);
  assert.match(source, /if \(added && isOurs\(\)\) window\.history\.back\(\);/);
  assert.match(source, /onClick=\{\(event\) => event\.stopPropagation\(\)\}/, "a click in the viewer is not an edit of the form");
  assert.match(source, /motion-reduce:transition-none/);
  assert.doesNotMatch(source, /from "(?!react"|lucide-react"|@\/)/);
});

test("every photo of the uploader and of the colour line opens large", () => {
  const photos = ["/a.jpg", "/b.jpg"], base = { storeId: "s", initialUrls: photos, label: "Qara rəngin şəkilləri", name: null };
  for (const [what, markup] of [["photo cards", renderToStaticMarkup(createElement(VendorImageUploader, base))], ["colour line", renderToStaticMarkup(createElement(VendorImageUploader, { ...base, lineTitle: "Qara" }))]]) {
    for (const [at, url] of photos.entries()) assert.match(markup, new RegExp(`data-photo-open="${url}" (data-photo-slot="" )?aria-label="Şəkil ${at + 1} / 2, böyük göstər"`), `${what} ${url}`);
    assert.ok(markup.includes('aria-label="Qara rəngin şəkilləri"'), `${what}: the group says which photos these are`);
    assert.equal(markup.match(/loading="lazy"/g)?.length, 2, what);
  }
});
