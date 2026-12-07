/**
 * PHOTOS-VIEW-1 stage B, commit 3: the upload queue (lib/photo-upload.ts) and its cards. F1 through the real uploader is in
 * photos-view-1-f1.test.ts; real files, a slow network and the buttons are checked in a browser (stage B report).
 */
import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PhotoUploadRow, PhotoUploadThumb, PhotoUploadTile } from "../components/vendor-photo-tile";
import VendorImageUploader from "../components/vendor-image-uploader";
import { PhotoQueue, sendPhoto, UPLOAD_REASON, type SendResult, type UploadItem } from "../lib/photo-upload";
import type { PreparedPhoto } from "../lib/photo-shrink";
import { PHOTOS_VIEW_TEXT } from "../lib/photos-view-text";

// tsx compiles the component's JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
/** Every name has its own length (two photos of the same length are compared first: photos-view-1-shrink.test.ts). */
const photo = (name: string, type = "image/jpeg") => new File([name.repeat(name.charCodeAt(0))], name, { type });
const numbered = (count: number, from = 1) => Array.from({ length: count }, (_, index) => `/${index + from}.jpg`);

function start(photos: string[] = [], prepare = async (file: File): Promise<PreparedPhoto> => ({ file, longest: 1600 })) {
  const sends: { name: string; percent: (value: number) => void; end: (result?: SendResult) => void; signal: AbortSignal }[] = [];
  const heard: string[][] = [], busy: number[] = [], previews = new Set<string>();
  let next = 0;
  const queue = new PhotoQueue(photos, {
    prepare,
    send: (file, percent, signal) => new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve({ ok: false, reason: UPLOAD_REASON.network, canRetry: true }));
      sends.push({ name: file.name, percent, signal, end: (result = { ok: true, url: `/stored/${file.name}` }) => resolve(result) });
    }),
    makePreview: (file) => { const preview = `blob:${next++}-${file.name}`; previews.add(preview); return preview; },
    releasePreview: (preview) => { assert.ok(previews.delete(preview), `released twice: ${preview}`); },
    onPhotos: (list) => { heard.push(list); },
    onBusy: (change) => { busy.push(change); },
  });
  return { queue, sends, heard, busy, previews, state: () => queue.getState(), cards: () => queue.getState().items.map((item) => [item.name, item.status]) };
}
const failed = (reason = "Şəkil yadda saxlanmadı. Bir az sonra yenidən cəhd edin.", canRetry = true): SendResult => ({ ok: false, reason, canRetry });

test("texts: exactly as approved (P6, P7, P8, P10)", () => {
  assert.equal(PHOTOS_VIEW_TEXT.waiting, "Gözləyir…");
  assert.equal(PHOTOS_VIEW_TEXT.failed, "Yüklənmədi");
  assert.equal(PHOTOS_VIEW_TEXT.count(5, 12), "5 / 12 şəkil");
  assert.equal(PHOTOS_VIEW_TEXT.tooMany(2), "Ən çox 12 şəkil olar. 2 şəkil əlavə olunmadı.");
});

test("every file has its card at once; they go up one after another, in the chosen order", async () => {
  const { queue, sends, heard, busy, cards, state } = start(["/1.jpg"]);
  queue.add([photo("a.jpg"), photo("b.jpg")]);
  assert.deepEqual(cards(), [["a.jpg", "uploading"], ["b.jpg", "waiting"]]);
  await settle();
  sends[0].percent(45);
  assert.equal(state().items[0].percent, 45);
  assert.equal(sends.length, 1, "one at a time");
  queue.add([photo("c.jpg")]);
  sends[0].end(); await settle();
  assert.deepEqual(state().photos, ["/1.jpg", "/stored/a.jpg"], "shown as soon as it is stored, not at the end of the group");
  sends[1].end(); await settle();
  sends[2].end(); await settle();
  assert.deepEqual(state().photos, ["/1.jpg", "/stored/a.jpg", "/stored/b.jpg", "/stored/c.jpg"]);
  assert.deepEqual(heard.at(-1), state().photos);
  assert.deepEqual([busy, state().busy, state().items.length, state().finished], [[1, -1], false, 0, 3], "the form waits once, for all of them");
});

test("F1: removed, moved and made main during an upload: the finished photo joins the list as it is then", async () => {
  const { queue, sends, state } = start(["/1.jpg", "/2.jpg", "/3.jpg", "/4.jpg"]);
  queue.add([photo("a.jpg")]);
  queue.remove(1); queue.makeMain(2); queue.move(1, 1);
  assert.deepEqual(state().photos, ["/4.jpg", "/3.jpg", "/1.jpg"]);
  await settle();
  sends[0].end(); await settle();
  assert.deepEqual(state().photos, ["/4.jpg", "/3.jpg", "/1.jpg", "/stored/a.jpg"]);
});

test("one failed file does not stop the others; it keeps its card and reason, is not saved, and can be tried again", async () => {
  const { queue, sends, busy, cards, state } = start();
  queue.add([photo("a.jpg"), photo("b.jpg")]); await settle();
  sends[0].end(failed()); await settle();
  sends[1].end(); await settle();
  assert.deepEqual(cards(), [["a.jpg", "failed"]]);
  assert.equal(state().items[0].reason, "Şəkil yadda saxlanmadı. Bir az sonra yenidən cəhd edin.");
  assert.deepEqual(state().photos, ["/stored/b.jpg"]);
  assert.deepEqual([state().busy, state().finished], [false, 0], "saving is possible; no success line next to a failure");
  queue.retry(state().items[0].id);
  assert.deepEqual(cards(), [["a.jpg", "uploading"]]);
  await settle();
  sends[2].end(); await settle();
  assert.deepEqual(state().photos, ["/stored/b.jpg", "/stored/a.jpg"]);
  assert.deepEqual(busy, [1, -1, 1, -1]);
});

test("a file that can only fail again has no retry; a wrong format is said at once and never sent", async () => {
  const { queue, sends, cards, state } = start();
  queue.add([photo("x.gif", "image/gif"), photo("big.png", "image/png")]);
  assert.deepEqual(cards(), [["x.gif", "failed"], ["big.png", "uploading"]]);
  assert.equal(state().items[0].reason, "Yalnız JPEG, PNG və WebP şəkilləri qəbul edilir");
  await settle();
  sends[0].end(failed("Şəkil 5 MB-dan kiçik olmalıdır", false)); await settle();
  for (const item of state().items) queue.retry(item.id);
  await settle();
  assert.equal(sends.length, 1);
});

test("12 photos: what fits is added, the rest is counted (P10); files on their way count, failed ones do not", async () => {
  const { queue, sends, cards, state } = start(numbered(9));
  queue.add([photo("a.jpg"), photo("b.jpg")]);
  queue.add([photo("c.jpg"), photo("d.jpg"), photo("e.jpg")]);
  assert.deepEqual(cards().map(([name]) => name), ["a.jpg", "b.jpg", "c.jpg"]);
  assert.deepEqual(state().notices, ["Ən çox 12 şəkil olar. 2 şəkil əlavə olunmadı."]);
  await settle(); sends[0].end(failed()); await settle(); sends[1].end(); await settle(); sends[2].end(); await settle();
  assert.equal(state().photos.length, 11);
  queue.add([photo("f.jpg")]);
  assert.deepEqual(state().notices, [], "the failed file takes no place");
  queue.retry(state().items.find((item) => item.status === "failed")!.id);
  assert.deepEqual(state().notices, ["Ən çox 12 şəkil olar. 1 şəkil əlavə olunmadı."], "no room for it now; its card stays");
  await settle();
  sends[3].end(); await settle();
  assert.equal(state().photos.length, 12);
  assert.equal(sends.length, 4, "never a 13th upload");
  queue.remove(0);
  queue.retry(state().items[0].id); await settle();
  sends[4].end(); await settle();
  assert.equal(state().photos.length, 12);
});

test("cancelled: waiting, on its way (even if the server already has it) and failed; the next one goes on", async () => {
  const { queue, sends, state } = start();
  queue.add([photo("a.jpg"), photo("b.jpg"), photo("c.jpg")]);
  const [a, b] = state().items;
  await settle();
  queue.cancel(b.id);
  queue.cancel(a.id);
  assert.equal(sends[0].signal.aborted, true);
  sends[0].end(); await settle();
  assert.deepEqual(state().photos, []);
  assert.equal(sends[1].name, "c.jpg");
  sends[1].end(failed()); await settle();
  queue.cancel(state().items[0].id);
  assert.deepEqual([state().items, state().photos], [[], []]);
});

test("the uploader goes away (a colour is removed): the upload stops, nothing is added, the form stops waiting", async () => {
  const { queue, sends, heard, busy, previews } = start(["/1.jpg"]);
  queue.add([photo("a.jpg")]); await settle();
  sends[0].end(); await settle();
  queue.add([photo("b.jpg"), photo("c.jpg")]); await settle();
  const before = heard.length;
  queue.stop(); await settle();
  assert.equal(sends[1].signal.aborted, true);
  assert.deepEqual([sends.length, heard.length - before, busy.reduce((sum, change) => sum + change, 0), previews.size], [2, 0, 0, 0], "every preview picture is released, once");
});

test("the card of a new photo keeps the picture of this device; a list from the form is taken without telling it back", async () => {
  const { queue, sends, heard, state } = start();
  queue.add([photo("a.jpg")]);
  const { preview } = state().items[0];
  await settle();
  sends[0].end(); await settle();
  assert.equal(queue.previewOf("/stored/a.jpg"), preview);
  assert.equal(queue.previewOf("/old.jpg"), "/old.jpg");
  queue.setPhotos(["/x.jpg"]);
  assert.deepEqual([state().photos, heard.length], [["/x.jpg"], 1]);
});

test("sendPhoto: the route's own reason, percent, lost connection, cancel; 413 and 415 cannot be tried again", async () => {
  type Fake = { upload: { onprogress?: (event: object) => void }; status: number; responseText: string; onload?: () => void; onerror?: () => void; url?: string; aborted?: boolean };
  let request!: Fake;
  (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = class { upload = {}; status = 0; responseText = ""; constructor() { request = this as unknown as Fake; } open(_method: string, url: string) { request.url = url; } send() {} abort() { request.aborted = true; } };
  const send = (percents: number[] = [], signal = new AbortController().signal) => sendPhoto("/api/vendor/s/assets", photo("a.jpg"), (value) => percents.push(value), signal);
  const answer = async (status: number, text: string) => { const result = send(); request.status = status; request.responseText = text; request.onload!(); return result; };
  assert.deepEqual(await answer(201, '{"asset":{"url":"/u/a.jpg"}}'), { ok: true, url: "/u/a.jpg" });
  assert.equal(request.url, "/api/vendor/s/assets");
  assert.deepEqual(await answer(413, '{"error":"Şəkil 5 MB-dan kiçik olmalıdır"}'), { ok: false, reason: "Şəkil 5 MB-dan kiçik olmalıdır", canRetry: false });
  assert.deepEqual(await answer(415, '{"error":"Şəkil çox böyükdür. Daha kiçik şəkil seçin."}'), { ok: false, reason: "Şəkil çox böyükdür. Daha kiçik şəkil seçin.", canRetry: false });
  assert.deepEqual(await answer(503, '{"error":"Şəkil yadda saxlanıla bilmədi"}'), { ok: false, reason: "Şəkil yadda saxlanıla bilmədi", canRetry: true });
  assert.deepEqual(await answer(502, "<html>"), { ok: false, reason: "Yükləmə uğursuz oldu", canRetry: true });
  assert.deepEqual(await answer(200, "{}"), { ok: false, reason: "Yükləmə uğursuz oldu", canRetry: true });
  const percents: number[] = [], lost = send(percents);
  request.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 3 });
  request.onerror!();
  assert.deepEqual([await lost, percents], [{ ok: false, reason: "Bağlantı xətası. Yenidən cəhd edin.", canRetry: true }, [33]]);
  const stop = new AbortController(), stopped = send([], stop.signal);
  stop.abort();
  assert.equal((await stopped).ok, false);
  assert.equal(request.aborted, true);
});

const item = (more: Partial<UploadItem>): UploadItem => ({ id: 7, name: "a.jpg", file: photo("a.jpg"), ready: null, preview: "blob:x", status: "uploading", percent: 45, reason: "", canRetry: true, ...more });
const none = () => {};

test("cards: waiting, percent with a bar, failed with its reason and two answers; every button 44 px", () => {
  const card = (more: Partial<UploadItem>) => renderToStaticMarkup(createElement(PhotoUploadTile, { item: item(more), onRetry: none, onCancel: none }));
  assert.match(card({ status: "waiting" }), />Gözləyir…</);
  assert.match(card({}), />Yüklənir… 45%<span role="progressbar" aria-label="a\.jpg" aria-valuemin="0" aria-valuemax="100" aria-valuenow="45"/);
  assert.match(card({}), />Ləğv et<\/button>/);
  const bad = card({ status: "failed", reason: "Bağlantı xətası. Yenidən cəhd edin." });
  assert.match(bad, /<p role="alert"[^>]*><b [^>]*>Yüklənmədi<\/b>Bağlantı xətası\. Yenidən cəhd edin\.<\/p>/);
  assert.match(bad, />Yenidən cəhd et<\/button>/);
  assert.doesNotMatch(card({ status: "failed", canRetry: false }), /Yenidən cəhd et</);
  const row = renderToStaticMarkup(createElement(PhotoUploadRow, { item: item({ status: "failed", reason: "R" }), onRetry: none, onCancel: none }));
  assert.match(row, /Yüklənmədi<\/b>R<\/p>/);
  assert.match(renderToStaticMarkup(createElement(PhotoUploadThumb, { item: item({}) })), />45%</);
  for (const tag of [card({}), bad, row].join("").match(/<button [^>]*>/g) ?? []) assert.ok(tag.includes('type="button"') && tag.includes("h-11 min-w-11"), tag);
});

test("the uploader shows the count (P8); both uploaders let more files be chosen during an upload", () => {
  const html = renderToStaticMarkup(createElement(VendorImageUploader, { storeId: "s", initialUrls: numbered(5), coverAction: true }));
  assert.match(html, /data-photo-count="" [^>]*>5 \/ 12 şəkil</);
  const line = renderToStaticMarkup(createElement(VendorImageUploader, { storeId: "s", name: null, initialUrls: numbered(2), lineTitle: "Qara" }));
  for (const markup of [html, line]) assert.doesNotMatch(markup.match(/<input type="file"[^>]*>/)![0], /disabled/);
});
