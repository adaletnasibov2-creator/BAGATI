/**
 * PHOTOS-VIEW-1 stage B, commit 4: shrinking (lib/photo-shrink.ts), the small-photo note, the same photo twice, the hint. The
 * drawing itself (turned phone photos, transparent PNG) needs a real browser; see the stage B report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PhotoTile } from "../components/vendor-photo-tile";
import VendorImageUploader from "../components/vendor-image-uploader";
import { isSameFile, isSmallPhoto, preparePhoto, shrunkSize, takesShrunk, type PreparedPhoto } from "../lib/photo-shrink";
import { PhotoQueue, type SendResult } from "../lib/photo-upload";
import { PHOTOS_VIEW_TEXT } from "../lib/photos-view-text";
import { STORE_IMAGE_MAX_PIXELS } from "../lib/storage/store-assets";

// tsx compiles the component's JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;

const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve)); };
const file = (content: string, name: string, type = "image/jpeg") => new File([content], name, { type });

test("texts: exactly as approved (P9, P11, P12)", () => {
  assert.equal(PHOTOS_VIEW_TEXT.hint, "Böyük görmək üçün şəklə toxunun. JPEG, PNG və ya WebP, ən çox 12 şəkil.");
  assert.equal(PHOTOS_VIEW_TEXT.small, "Bu şəkil kiçikdir. Müştəri onu aydın görməyə bilər.");
  assert.equal(PHOTOS_VIEW_TEXT.duplicate("foto.jpg"), "Bu şəkil artıq əlavə olunub: foto.jpg");
  const html = renderToStaticMarkup(createElement(VendorImageUploader, { storeId: "s" }));
  assert.ok(html.includes(`>${PHOTOS_VIEW_TEXT.hint}</p>`) && !html.includes("5 MB"));
});

test("shrinking: the longest side becomes 2400, in the same shape; a photo is never made bigger", () => {
  assert.deepEqual(shrunkSize({ width: 4000, height: 3000 }), { width: 2400, height: 1800 });
  assert.deepEqual(shrunkSize({ width: 3000, height: 4000 }), { width: 1800, height: 2400 });
  assert.deepEqual(shrunkSize({ width: 8064, height: 6048 }), { width: 2400, height: 1800 }, "48 megapixels");
  assert.deepEqual(shrunkSize({ width: 30000, height: 5 }), { width: 2400, height: 1 });
  for (const same of [{ width: 2400, height: 2400 }, { width: 2400, height: 100 }, { width: 800, height: 600 }, { width: 1, height: 1 }, { width: 0, height: 5000 }]) assert.equal(shrunkSize(same), null, JSON.stringify(same));
});

test("the smaller picture is used only with the same type and fewer bytes (or when the file would be refused)", () => {
  const jpeg = { type: "image/jpeg", size: 3_000_000 };
  assert.equal(takesShrunk(jpeg, { type: "image/jpeg", size: 900_000 }), true);
  assert.equal(takesShrunk(jpeg, { type: "image/jpeg", size: 3_100_000 }), false);
  assert.equal(takesShrunk({ type: "image/webp", size: 3_000_000 }, { type: "image/png", size: 900_000 }), false, "a browser that cannot write WebP");
  assert.equal(takesShrunk({ type: "image/png", size: 6_000_000 }, { type: "image/png", size: 6_100_000 }), true, "refused anyway");
  assert.equal(takesShrunk(jpeg, { type: "image/jpeg", size: 3_100_000 }, 8064 * 6048), true, "48 megapixels would be refused");
  assert.equal(takesShrunk(jpeg, { type: "image/jpeg", size: 3_100_000 }, STORE_IMAGE_MAX_PIXELS), false, "the route's own limit");
  assert.equal(takesShrunk(jpeg, null), false);
});

test("anything uncertain: the chosen file itself is sent (no picture support here, an old browser)", async () => {
  const chosen = file("x", "a.jpg");
  assert.deepEqual(await preparePhoto(chosen), { file: chosen, longest: null });
  const source = readFileSync(join(process.cwd(), "lib/photo-shrink.ts"), "utf8");
  assert.match(source, /if \(!size \|\| !CSS\.supports\("image-orientation", "from-image"\)\) return \{ file, longest \};/, "a browser that does not turn photos itself never draws one");
});

test("small: under 800 px on the longest side; not readable = no note", () => {
  assert.deepEqual([799, 800, 2400, null].map(isSmallPhoto), [true, false, false, false]);
  const tile = (small: boolean) => renderToStaticMarkup(createElement(PhotoTile, { url: "/a", src: "/a", small, index: 0, total: 1, asking: false, onOpen() {}, onMove() {}, onAsk() {}, onRemove() {} }));
  assert.ok(tile(true).includes(PHOTOS_VIEW_TEXT.small));
  assert.ok(!tile(false).includes(PHOTOS_VIEW_TEXT.small));
});

test("the same picture: the same bytes, whatever the name", async () => {
  assert.equal(await isSameFile(file("abc", "1.jpg"), file("abc", "2.jpg")), true);
  assert.equal(await isSameFile(file("abc", "1.jpg"), file("abd", "1.jpg")), false);
  assert.equal(await isSameFile(file("abc", "1.jpg"), file("abcd", "1.jpg")), false);
});

function start(photos: string[] = [], prepare: (chosen: File) => Promise<PreparedPhoto> = async (chosen) => ({ file: chosen, longest: 1600 })) {
  const sends: { file: File; end: (result?: SendResult) => void }[] = [], busy: number[] = [], previews = new Set<string>(), prepared: string[] = [];
  let next = 0;
  const queue = new PhotoQueue(photos, {
    prepare: (chosen) => { prepared.push(chosen.name); return prepare(chosen); },
    send: (sent, _percent, signal) => new Promise((resolve) => { const url = `/stored/${sends.length}`; signal.addEventListener("abort", () => resolve({ ok: false, reason: "", canRetry: true })); sends.push({ file: sent, end: (result = { ok: true, url }) => resolve(result) }); }),
    makePreview: () => { const preview = `blob:${next++}`; previews.add(preview); return preview; },
    releasePreview: (preview) => { assert.ok(previews.delete(preview), `released twice: ${preview}`); },
    onPhotos: () => {}, onBusy: (change) => { busy.push(change); },
  });
  return { queue, sends, busy, previews, prepared, state: () => queue.getState() };
}
const broken: SendResult = { ok: false, reason: "R", canRetry: true };

test("queue: the smaller file is sent and shown; a retry does not shrink again; the note follows the chosen photo", async () => {
  const smaller = file("small", "a.jpg");
  const { queue, sends, previews, prepared, state } = start([], async (chosen) => (chosen.name === "a.jpg" ? { file: smaller, longest: 4000 } : { file: chosen, longest: 300 }));
  queue.add([file("a big phone photo", "a.jpg"), file("tiny one", "b.jpg")]); await settle();
  assert.equal(sends[0].file, smaller);
  assert.equal(previews.size, 2, "the big preview is released");
  sends[0].end(broken); await settle(); sends[1].end(); await settle();
  assert.equal(queue.isSmall("/stored/1"), true);
  queue.retry(state().items[0].id); await settle();
  assert.equal(sends[2].file, smaller);
  assert.deepEqual(prepared, ["a.jpg", "b.jpg"]);
  sends[2].end(); await settle();
  assert.equal(queue.isSmall("/stored/2"), false, "4000 px before shrinking");
  assert.equal(queue.isSmall("/old.jpg"), false);
});

test("queue: cancelled while it is made smaller: never sent; shrinking that breaks: the chosen file is sent", async () => {
  let finish!: (value: PreparedPhoto) => void;
  const { queue, sends, busy, previews, state } = start([], (chosen) => (chosen.name === "a.jpg" ? new Promise((resolve) => { finish = resolve; }) : Promise.reject(new Error("no"))));
  const b = file("bbb", "b.jpg");
  queue.add([file("a", "a.jpg"), b]); await settle();
  queue.cancel(state().items[0].id);
  finish({ file: file("s", "a.jpg"), longest: 4000 }); await settle();
  assert.deepEqual(sends.map((send) => send.file), [b]);
  sends[0].end(); await settle();
  assert.deepEqual([busy, previews.size], [[1, -1], 1]);
});

test("queue: the same photo twice is added once (P12), in one choice, while it is on its way and when it is stored", async () => {
  const { queue, sends, busy, state } = start();
  queue.add([file("one", "1.jpg"), file("one", "again.jpg"), file("two", "2.jpg")]); await settle();
  assert.deepEqual(state().items.map((item) => item.name), ["1.jpg", "2.jpg"], "another photo of the same length is not a duplicate");
  assert.deepEqual(state().notices, ["Bu şəkil artıq əlavə olunub: again.jpg"]);
  queue.add([file("two", "2.jpg")]); await settle();
  assert.deepEqual(state().notices, ["Bu şəkil artıq əlavə olunub: 2.jpg"]);
  sends[0].end(); await settle(); sends[1].end(); await settle();
  queue.add([file("one", "1.jpg")]); await settle();
  assert.deepEqual([state().photos, state().items.length, sends.length], [["/stored/0", "/stored/1"], 0, 2]);
  queue.remove(0);
  queue.add([file("one", "1.jpg")]); await settle();
  assert.equal(sends.length, 3, "removed before: it may come back");
  sends[2].end(); await settle();
  assert.equal(busy.reduce((sum, change) => sum + change, 0), 0);
});

test("queue: a duplicate takes no place of the 12; the same file after a failure replaces the failed card", async () => {
  const { queue, sends, state } = start(Array.from({ length: 10 }, (_, index) => `/${index}.jpg`));
  queue.add([file("one", "1.jpg")]); await settle(); sends[0].end(broken); await settle();
  queue.add([file("one", "1.jpg")]); await settle();
  assert.deepEqual(state().items.map((item) => [item.name, item.status]), [["1.jpg", "uploading"]]);
  sends[1].end(); await settle();
  queue.add([file("one", "1.jpg"), file("two!", "2.jpg"), file("three", "3.jpg")]); await settle();
  assert.deepEqual(state().notices, ["Bu şəkil artıq əlavə olunub: 1.jpg", "Ən çox 12 şəkil olar. 1 şəkil əlavə olunmadı."]);
  assert.deepEqual(state().items.map((item) => item.name), ["2.jpg"]);
});

test("queue: the form waits while files are compared; the uploader goes away meanwhile: nothing is added", async () => {
  const { queue, sends, busy, state } = start();
  queue.add([file("one", "1.jpg"), file("one", "2.jpg")]);
  assert.deepEqual([busy, state().busy], [[1], true], "at once, so the product cannot be saved without them");
  queue.stop(); await settle();
  assert.deepEqual([busy, sends.length, state().items.length], [[1, -1], 0, 0]);
});
