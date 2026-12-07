/**
 * PHOTOS-VIEW-1 commit 2: the photo card (components/vendor-photo-tile.tsx), "Əsas şəkil et" and "Sil" in the viewer, and
 * the second photo grid of the admin page that is gone. Clicks and the focus are checked in a browser (stage A report).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PhotoViewer from "../components/photo-viewer";
import { PhotoTile } from "../components/vendor-photo-tile";
import VendorImageUploader from "../components/vendor-image-uploader";
import { PHOTOS_VIEW_TEXT } from "../lib/photos-view-text";

// tsx compiles the component's JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const nothing = () => {};
const tile = (more: { index?: number; asking?: boolean; busy?: boolean } = {}) => renderToStaticMarkup(createElement(PhotoTile, { url: "/b.jpg", index: 1, total: 3, busy: false, asking: false, onOpen: nothing, onMove: nothing, onAsk: nothing, onRemove: nothing, ...more }));
const button = (html: string, label: string) => (html.match(/<button [^>]*>/g) ?? []).find((tag) => tag.includes(`aria-label="${label}"`)) ?? "";

test("texts: exactly as approved (P4, P13b)", () => {
  assert.equal(PHOTOS_VIEW_TEXT.removeQuestion, "Bu şəkil silinsin?");
  assert.equal(PHOTOS_VIEW_TEXT.orderHint, "Birinci şəkil əsas şəkildir. Sıranı oxlarla dəyişin.");
  assert.match(read("components/vendor-product-create-form.tsx"), /<VendorFormSection title="Şəkillər" description=\{PHOTOS_VIEW_TEXT\.orderHint\}>/);
});

test("card: the photo is one button, nothing but the mark lies on it; \"Sil\" asks on the card", () => {
  const card = tile();
  assert.match(button(card, "Şəkil 2 / 3, böyük göstər"), /absolute inset-0 h-full w-full/);
  assert.doesNotMatch(card, /Əsas şəkil/, "neither the mark (first photo only) nor \"Əsas şəkil et\" (D2)");
  assert.match(tile({ index: 0 }), />Əsas şəkil<\/span>/);
  assert.doesNotMatch(card, /Bu şəkil silinsin|Ləğv et/);
  assert.match(button(card, "Şəkli sil"), /text-danger/);
  assert.doesNotMatch(button(card, "Şəkli sil"), /text-fg/, "one colour only: the later class in the CSS would win");
  const asking = tile({ asking: true });
  assert.match(asking, /<p role="alert"[^>]*>Bu şəkil silinsin\?<\/p>/);
  assert.match(asking, />Ləğv et<\/button>/);
  assert.equal(button(asking, "Şəkli sola çək"), "", "only the two answers");
  const source = read("components/vendor-photo-tile.tsx");
  assert.match(source, /onClick=\{\(\) => onAsk\(true\)\} className=\{cx\(danger, "ml-auto"\)\}>Sil/, "the first tap only asks");
  assert.equal(source.split("onClick={onRemove}").length - 1, 1, "one place removes: the answer");
});

test("card: the first photo has no left, the last no right; while uploading the list cannot change", () => {
  const off = (html: string, label: string) => / disabled=""/.test(button(html, label));
  assert.deepEqual([off(tile({ index: 0 }), "Şəkli sola çək"), off(tile({ index: 0 }), "Şəkli sağa çək")], [true, false]);
  assert.deepEqual([off(tile({ index: 2 }), "Şəkli sola çək"), off(tile({ index: 2 }), "Şəkli sağa çək")], [false, true]);
  for (const label of ["Şəkli sola çək", "Şəkli sağa çək", "Şəkli sil"]) assert.equal(off(tile({ busy: true }), label), true, label);
  assert.equal(off(tile({ busy: true }), "Şəkil 2 / 3, böyük göstər"), false, "looking is always possible");
});

test("viewer in a form: \"Əsas şəkil et\" and \"Sil\"; the first photo has the mark; without a form neither", () => {
  const view = (start: number, edit?: { busy: boolean }) => renderToStaticMarkup(createElement(PhotoViewer, { photos: ["/a.jpg", "/b.jpg"], start, label: "L", onClose: nothing, returnFocus: () => null, ...(edit ? { edit: { ...edit, makeMainLabel: "Əsas şəkil et", onMakeMain: nothing, onRemove: nothing } } : {}) }));
  assert.match(view(1, { busy: false }), />Əsas şəkil et<\/button><button type="button" aria-label="Şəkli sil"/);
  assert.match(view(0, { busy: false }), />Əsas şəkil<\/span><button type="button" aria-label="Şəkli sil"/);
  assert.equal(view(1, { busy: true }).match(/ disabled=""/g)?.length, 2, "off while uploading");
  assert.doesNotMatch(view(1), /Əsas şəkil|Şəkli sil|data-photo-actions/, "view only");
  const source = read("components/photo-viewer.tsx");
  assert.match(source, /onClick=\{ask\} className=\{danger\}>Sil/, "the first tap only asks");
  assert.equal(source.split("onClick={remove}").length - 1, 1);
  assert.match(source, /const go = \(step: number\) => \{ if \(many && step\) \{ setAsking\(false\);/, "the question is never answered for another photo");
});

test("colour line: a tap only opens the photo; the save format is unchanged", () => {
  const html = renderToStaticMarkup(createElement(VendorImageUploader, { storeId: "s", name: null, label: "Qara rəngin şəkilləri", initialUrls: ["/a.jpg", "/b.jpg"], lineTitle: "Qara" }));
  assert.doesNotMatch(html, /Şəkli sil|Əsas şəkil et/);
  const form = renderToStaticMarkup(createElement(VendorImageUploader, { storeId: "s", initialUrls: ["/a.jpg", "/b.jpg"], coverAction: true }));
  assert.match(form, /<input type="hidden" name="images" value="\/a\.jpg\n\/b\.jpg"\/>/);
});

test("admin product page: only the editor shows the photos (D1)", () => {
  const page = read("app/admin/_sections/product-detail.tsx");
  assert.doesNotMatch(page, /<img|product\.images/);
  assert.match(page, /<VendorProductEditor storeId=\{product\.storeId\} productId=\{product\.id\} admin=\{editor\}\/>/);
});
