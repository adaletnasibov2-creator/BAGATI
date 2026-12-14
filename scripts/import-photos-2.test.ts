/**
 * IMPORT-PHOTOS-2 unit tests: texts, file names, the plan shown before saving, real file types, the ZIP reader, what is
 * stored (EXIF and location gone, big photos smaller), saving photos on products (fake database), the routes, the product
 * list, and the hard rule. Storage is a temporary folder; no test reaches a database, R2 or the network.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { PHOTO_BATCH_MAX_FILE_BYTES, PHOTO_BATCH_MAX_FILES, PHOTO_BATCH_MAX_SIDE, PHOTO_BATCH_MAX_UPLOAD_BYTES, PHOTO_BATCH_PER_HOUR, photoNameGuesses, photoTypeOf, planPhotos, type CheckedPhoto, type PhotoMatches } from "../lib/photo-batch";
import { shrinkSteps } from "../lib/photo-batch-shrink";
import { PHOTO_BATCH_AUDIT, PHOTO_BATCH_ERRORS, PHOTO_BATCH_EXISTING, PHOTO_BATCH_REASONS, PHOTO_BATCH_TEXT as T } from "../lib/photo-batch-text";
import { PHOTO_LIMIT, UPLOAD_REASON } from "../lib/photo-upload";
import { readPhotoZip } from "../lib/photo-zip";
import { auditActionLabel } from "../lib/audit-action-labels";
import { SELLER_IMPORT_IMAGE_ERROR } from "../lib/catalog-import-values";
import { crc32 } from "../lib/xlsx-lite";

(globalThis as { React?: unknown }).React = React;
const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const fakePrisma = new Proxy({}, { get: (_target, name) => { throw new Error(`database used: ${String(name)}`); } });
(globalThis as { prisma?: unknown }).prisma = fakePrisma;
const server = async () => {
  assert.equal((await import("../lib/prisma")).prisma as unknown, fakePrisma);
  return import("../lib/photo-batch-server");
};

// ---- Texts -----------------------------------------------------------------------------------------------------------

test("texts: exactly the owner-approved list; reused ones are word for word in their source", () => {
  const flat = (value: unknown): string[] => (typeof value === "string" ? [value] : typeof value === "function" ? [String((value as (...args: string[]) => string)("{1}", "{2}"))] : Object.values(value as object).flatMap(flat));
  const all = [...flat(T), ...flat(PHOTO_BATCH_REASONS), ...flat(PHOTO_BATCH_ERRORS)];
  assert.equal(createHash("sha256").update(all.join("\n")).digest("hex").slice(0, 16), "0366fef1277d814b");
  assert.equal(SELLER_IMPORT_IMAGE_ERROR, "Başqa saytdakı şəkil linkləri (Google Drive, Instagram) qəbul edilmir. Linki silin, şəkilləri “Şəkilləri əlavə et” səhifəsində fayl kimi yükləyin.");
  assert.ok(SELLER_IMPORT_IMAGE_ERROR.includes(`“${T.title}”`));
  assert.equal(PHOTO_BATCH_EXISTING.network, UPLOAD_REASON.network);
  assert.ok(read("components/vendor-import.tsx").includes(PHOTO_BATCH_EXISTING.failed) && read("components/vendor-section.tsx").includes(PHOTO_BATCH_EXISTING.previous) && read("app/api/vendor/[storeId]/assets/route.ts").includes(PHOTO_BATCH_EXISTING.noAccess));
  assert.equal(auditActionLabel(PHOTO_BATCH_AUDIT), T.audit);
  // The numbers in the texts are the real limits.
  assert.ok(T.limits.includes(String(PHOTO_BATCH_MAX_FILES)) && PHOTO_BATCH_ERRORS.tooManyFiles.includes(String(PHOTO_BATCH_MAX_FILES)) && PHOTO_BATCH_REASONS.TOO_MANY.includes(String(PHOTO_LIMIT)) && PHOTO_BATCH_REASONS.TOO_BIG.includes(String(PHOTO_BATCH_MAX_FILE_BYTES / 1024 / 1024)));
  const component = read("components/vendor-photo-batch.tsx").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(component, /[əƏıİşŞğĞçÇöÖüÜ]/, "every Azerbaijani word comes from lib/photo-batch-text.ts");
});

// ---- File names ------------------------------------------------------------------------------------------------------

test("names: every accepted form, any letter case, spaces; the exact code comes first", () => {
  const guess = (name: string) => photoNameGuesses(name).map(({ code, order }) => `${code}#${order}`);
  assert.deepEqual(guess("KOD.jpg"), ["kod#1"]);
  for (const name of ["KOD__2.jpg", "kod_2.JPG", "KOD-2.png", "KOD (2).webp", "KOD(2).jpeg", "  KOD - 2 .jpg"]) assert.deepEqual(guess(name).slice(1), ["kod#2"], name);
  assert.deepEqual(guess("K-2-3.jpg"), ["k-2-3#1", "k-2#3"]);
  assert.deepEqual(guess("4760123456789.jpg"), ["4760123456789#1"]);
  assert.deepEqual(guess("KOD_0.jpg"), ["kod_0#1"], "there is no photo 0");
  assert.deepEqual(guess("A.12.jpg"), ["a.12#1"]);
  // Path tricks: only the last part counts, and it can only ever be a code to look up.
  assert.deepEqual(guess("../../etc/KOD.jpg"), ["kod#1"]);
  assert.deepEqual(guess("C:\\foto\\KOD_3.jpg"), ["kod_3#1", "kod#3"]);
  assert.deepEqual(guess("..jpg"), [".#1"]);
  assert.deepEqual([guess(""), guess(".jpg"), guess(`${"a".repeat(81)}.jpg`), guess("a\u0000b.jpg")], [[], [], [], []]);
});

const matches = (over: Partial<PhotoMatches> = {}): PhotoMatches => ({
  codes: { kod: "p1", "k-2": "p2", k: "p3", old: "p4", both: "AMBIGUOUS" },
  products: [{ id: "p1", name: "Vaza", photos: 0, archived: false }, { id: "p2", name: "Kod K-2", photos: 11, archived: false }, { id: "p3", name: "K", photos: 1, archived: false }, { id: "p4", name: "Köhnə", photos: 0, archived: true }],
  withoutPhoto: { total: 3, items: [] }, ...over,
});
const files = (...names: (string | [string, CheckedPhoto["reason"]])[]): CheckedPhoto[] => names.map((item, key) => (typeof item === "string" ? { key, name: item, reason: null } : { key, name: item[0], reason: item[1] }));

test("plan: right product, right order, every reason; a code that ends in a number beats \"photo 2\"", () => {
  const plan = planPhotos(files("KOD_3.jpg", "KOD.jpg", "K-2.jpg", "K_5.jpg", "OLD.jpg", "both.jpg", "nope.jpg", ["x.heic", "HEIC"], "toString.jpg"), matches(), "add");
  assert.deepEqual(plan.photos.map((photo) => photo.reason), [null, null, null, null, "ARCHIVED", "AMBIGUOUS", "NOT_FOUND", "HEIC", "NOT_FOUND"]);
  assert.deepEqual(plan.products.map((item) => [item.product.id, item.keys]), [["p1", [1, 0]], ["p2", [2]], ["p3", [3]]]);
});

test("plan: one picture under two names: fine for two products, once for the same product", () => {
  const same = (twin: number, key: number, name: string): CheckedPhoto => ({ key, name, reason: null, ...(key === twin ? {} : { twin }) });
  const plan = planPhotos([same(0, 0, "KOD_2.jpg"), same(0, 1, "K.jpg"), same(0, 2, "KOD.jpg"), same(0, 3, "nope.jpg")], matches(), "add");
  assert.deepEqual(plan.photos.map((photo) => photo.reason), ["DUPLICATE", null, null, "NOT_FOUND"], "the lower photo number stays");
  assert.deepEqual(plan.products.map((item) => [item.product.id, item.keys]), [["p1", [2]], ["p3", [1]]]);
});

test("plan: at most 12 photos per product: added to the old ones, or a new set", () => {
  const many = files(...Array.from({ length: 14 }, (_, index) => `K-2 (${index + 1}).jpg`));
  const add = planPhotos(many, matches(), "add"), replace = planPhotos(many, matches(), "replace");
  assert.deepEqual([add.products[0].keys.length, add.photos.filter((photo) => photo.reason === "TOO_MANY").length], [1, 13]);
  assert.deepEqual([replace.products[0].keys.length, replace.photos.filter((photo) => photo.reason === "TOO_MANY").length], [12, 2]);
  const full = matches({ products: [{ id: "p2", name: "Dolu", photos: 12, archived: false }] });
  assert.deepEqual(planPhotos(files("K-2.jpg"), full, "add").products, []);
});

// ---- Real file types, ZIP --------------------------------------------------------------------------------------------

test("type: decided by content: jpg, png, webp; HEIC named; SVG, GIF, HTML, PDF and empty files refused", async () => {
  const picture = sharp({ create: { width: 8, height: 8, channels: 3, background: "#a33" } });
  assert.equal(photoTypeOf(await picture.clone().jpeg().toBuffer()), "image/jpeg");
  assert.equal(photoTypeOf(await picture.clone().png().toBuffer()), "image/png");
  assert.equal(photoTypeOf(await picture.clone().webp().toBuffer()), "image/webp");
  const bytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
  assert.equal(photoTypeOf(bytes("\0\0\0\x18ftypheic\0\0\0\0")), "heic");
  assert.equal(photoTypeOf(bytes("\0\0\0\x18ftypmif1\0\0\0\0")), "heic");
  for (const other of ["<svg xmlns='http://www.w3.org/2000/svg'/>", "GIF89a........", "<!doctype html>", "%PDF-1.7", "", "\0\0\0\x18ftypmp42"]) assert.equal(photoTypeOf(bytes(other)), null, other);
});

type Entry = { name: string; data: Uint8Array; deflate?: boolean; flags?: number; size?: number; crc?: number };
function zip(entries: Entry[]): File {
  const locals: Buffer[] = [], list: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8"), packed = entry.deflate ? deflateRawSync(entry.data) : Buffer.from(entry.data);
    const size = entry.size ?? entry.data.length, crc = entry.crc ?? crc32(entry.data), flags = entry.flags ?? 0, method = entry.deflate ? 8 : 0;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26);
    const row = Buffer.alloc(46); row.writeUInt32LE(0x02014b50, 0); row.writeUInt16LE(flags, 8); row.writeUInt16LE(method, 10); row.writeUInt32LE(crc, 16); row.writeUInt32LE(packed.length, 20); row.writeUInt32LE(size, 24); row.writeUInt16LE(name.length, 28); row.writeUInt32LE(offset, 42);
    locals.push(local, name, packed); list.push(row, name); offset += 30 + name.length + packed.length;
  }
  const directory = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new File([Buffer.concat([...locals, directory, end])], "s.zip");
}
const data = (text: string) => new TextEncoder().encode(text);

test("zip: folders are fine, system files ignored, only the last name part used; photos are read one by one", async () => {
  const photos = await readPhotoZip(zip([{ name: "foto/", data: data("") }, { name: "foto/yay/KOD.jpg", data: data("one".repeat(50)), deflate: true }, { name: "../../KOD_2.jpg", data: data("two") }, { name: "__MACOSX/foto/._KOD.jpg", data: data("x") }, { name: "foto/Thumbs.db", data: data("x") }]));
  assert.deepEqual(photos.map((photo) => photo.name), ["KOD.jpg", "KOD_2.jpg"]);
  assert.equal(await (await photos[0].read()).text(), "one".repeat(50));
  assert.equal(await (await photos[1].read()).text(), "two");
});

test("zip: locked, broken and \"bomb\" files are refused with R11 (the whole ZIP) or only for that photo", async () => {
  const refused = { message: PHOTO_BATCH_ERRORS.zip };
  await assert.rejects(readPhotoZip(new File(["not a zip at all, really not"], "a.zip")), refused);
  await assert.rejects(readPhotoZip(zip([{ name: "a.jpg", data: data("x"), flags: 1 }])), refused);
  const [damaged, bomb, huge, good] = await readPhotoZip(zip([{ name: "a.jpg", data: data("abc"), crc: 1 }, { name: "b.jpg", data: new Uint8Array(5_000_000), deflate: true, size: 100 }, { name: "c.jpg", data: data("x"), size: PHOTO_BATCH_MAX_FILE_BYTES + 1 }, { name: "d.jpg", data: data("ok") }]));
  for (const photo of [damaged, bomb, huge]) await assert.rejects(photo.read(), refused, photo.name);
  assert.equal(await (await good.read()).text(), "ok", "one bad photo never stops the others");
});

test("too heavy for one request: smaller sides and, for PNG, WebP are tried before giving up", () => {
  assert.deepEqual(shrinkSteps("image/jpeg").map((step) => `${step.side} ${step.type}`), ["2400 image/jpeg", "1800 image/jpeg", "1200 image/jpeg"]);
  assert.deepEqual(shrinkSteps("image/png").slice(0, 2).map((step) => step.type), ["image/png", "image/webp"]);
  assert.equal(shrinkSteps("image/png")[0].side, PHOTO_BATCH_MAX_SIDE);
});

// ---- What is stored --------------------------------------------------------------------------------------------------

test("stored photo: location, phone and other EXIF are gone, it stands upright, and it is at most 2400 px", async () => {
  const { storablePhoto } = await server();
  const phone = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#5a8" } }).jpeg().withExif({ IFD0: { Make: "SecretPhone", Copyright: "Aysel" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 24/1 0/1" } }).withMetadata({ orientation: 6 }).toBuffer();
  const before = await sharp(phone).metadata();
  assert.ok(before.exif && before.orientation === 6 && phone.includes("SecretPhone"), "the test photo really carries the data");
  const stored = (await storablePhoto(new Uint8Array(phone)))!;
  const after = await sharp(stored.bytes).metadata();
  assert.deepEqual([after.width, after.height, after.format, after.exif, after.xmp, after.orientation], [1800, 2400, "jpeg", undefined, undefined, undefined]);
  assert.ok(!Buffer.from(stored.bytes).includes("SecretPhone"));
});

test("stored photo: small ones keep their size, a heavy PNG becomes WebP with its transparency; fakes are refused", async () => {
  const { storablePhoto } = await server();
  const small = (await storablePhoto(new Uint8Array(await sharp({ create: { width: 300, height: 200, channels: 3, background: "#123" } }).webp().toBuffer())))!;
  assert.deepEqual([(await sharp(small.bytes).metadata()).width, small.contentType], [300, "image/webp"]);
  const noise = await sharp({ create: { width: 900, height: 900, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 }, noise: { type: "gaussian", mean: 128, sigma: 60 } } }).png().toBuffer();
  const heavy = (await storablePhoto(new Uint8Array(noise)))!;
  assert.deepEqual([heavy.contentType, (await sharp(heavy.bytes).metadata()).hasAlpha], ["image/webp", true]);
  const jpeg = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#fff" } }).jpeg().toBuffer();
  for (const [name, bytes] of Object.entries({
    svg: data("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), html: data("<html><script>1</script>"), empty: new Uint8Array(),
    "jpg header only": Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]), "cut jpg": new Uint8Array(jpeg.subarray(0, 120)), "over 5 MB": new Uint8Array(PHOTO_BATCH_MAX_UPLOAD_BYTES + 1),
  })) assert.equal(await storablePhoto(bytes), null, name);
  const hidden = Buffer.concat([jpeg, Buffer.from("<script>evil()</script>")]);
  const cleaned = (await storablePhoto(new Uint8Array(hidden)))!;
  assert.ok(!Buffer.from(cleaned.bytes).includes("evil()"), "what is hidden behind a photo is not stored");
  const other = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#c00" } }).jpeg().toBuffer();
  const moving = await sharp([jpeg, other], { join: { animated: true } }).webp().toBuffer();
  assert.equal((await sharp(moving).metadata()).pages, 2);
  assert.equal(await storablePhoto(new Uint8Array(moving)), null, "an animation");
});

test("storage key: random, under the store's own folder, never from the file name (temporary folder as storage)", async () => {
  const { storablePhoto } = await server();
  const { createLocalStoreAssetStorage, isOwnedStoreAssetUrl } = await import("../lib/storage/store-assets");
  const folder = mkdtempSync(join(tmpdir(), "bagati-photos-"));
  try {
    const photo = (await storablePhoto(new Uint8Array(await sharp({ create: { width: 20, height: 20, channels: 3, background: "#fff" } }).jpeg().toBuffer())))!;
    const storage = createLocalStoreAssetStorage(folder);
    const [one, two] = [await storage.save("s1", photo.bytes, photo.contentType), await storage.save("s1", photo.bytes, photo.contentType)];
    assert.notEqual(one.key, two.key);
    assert.match(one.key, /^vendors\/s1\/[0-9a-f-]{36}\.jpg$/);
    assert.ok(isOwnedStoreAssetUrl("s1", one.url) && !isOwnedStoreAssetUrl("s2", one.url));
  } finally { rmSync(folder, { recursive: true, force: true }); }
  const upload = read("app/api/vendor/[storeId]/photos/upload/route.ts");
  assert.doesNotMatch(upload, /formData|filename|searchParams|fetch\(|headers\.get/i, "no file name, no declared type, no address to fetch");
});

// ---- Matching and saving (fake database) -----------------------------------------------------------------------------

test("match: only this store; a size's code means its product; the same code on two products is ambiguous", async () => {
  const { matchPhotoCodes } = await server();
  const wheres: unknown[] = [];
  const db = {
    $queryRaw: async (sql: { sql: string; values: unknown[] }) => {
      assert.ok(sql.values.includes("s1"), "every lookup names the store");
      return sql.sql.includes('JOIN "ProductVariant"') ? [{ id: "v1", productId: "p1", incomingSku: "vaza" }, { id: "v2", productId: "p2", incomingSku: "kod-m" }, { id: "v3", productId: "p2", incomingSku: "both" }] : [{ id: "p1", incomingSku: "vaza" }, { id: "p1", incomingSku: "both" }];
    },
    product: {
      count: async ({ where }: { where: unknown }) => { wheres.push(where); return 7; },
      findMany: async ({ where }: { where: { id?: unknown } }) => { wheres.push(where); return where.id ? [{ id: "p1", name: "Vaza", status: "ACTIVE", images: ["a"] }, { id: "p2", name: "Köynək", status: "ARCHIVED", images: [] }] : [{ id: "p9", name: "Şəkilsiz" }]; },
    },
  };
  const result = await matchPhotoCodes(db as never, "s1", ["VAZA", "kod-m", "both", "yoxdur"]);
  assert.deepEqual(result.codes, { vaza: "p1", both: "AMBIGUOUS", "kod-m": "p2" });
  assert.deepEqual(result.products, [{ id: "p1", name: "Vaza", photos: 1, archived: false }, { id: "p2", name: "Köynək", photos: 0, archived: true }]);
  assert.deepEqual(result.withoutPhoto, { total: 7, items: [{ id: "p9", name: "Şəkilsiz" }] });
  for (const where of wheres) assert.equal((where as { storeId: string }).storeId, "s1");
});

const url = (store: string, n: number) => `/uploads/vendors/${store}/${String(n).padStart(8, "0")}-0000-4000-8000-000000000000.jpg`;
function fakeProducts(rows: Record<string, { storeId: string; status: string; images: string[] }>) {
  const audits: { action: string; metadata: Record<string, unknown> }[] = [], writes: unknown[] = [];
  const tx = {
    $executeRawUnsafe: async () => 0, $queryRaw: async () => [],
    product: {
      findMany: async ({ where }: { where: { id: { in: string[] }; storeId: string } }) => Object.entries(rows).filter(([id, row]) => where.id.in.includes(id) && row.storeId === where.storeId).map(([id, row]) => ({ id, status: row.status, images: [...row.images] })),
      update: async ({ where, data: change }: { where: { id: string }; data: { images: string[] } }) => { writes.push(change); rows[where.id].images = change.images; },
    },
    auditLog: { create: async ({ data: row }: { data: { action: string; metadata: Record<string, unknown> } }) => { audits.push(row); } },
  };
  return { db: { $transaction: async (work: (tx: unknown) => unknown) => work(tx) } as never, rows, audits, writes };
}

test("save: add keeps the old photos and the main one; replace takes the seen set; twice = once; the audit row names the batch", async () => {
  const { attachPhotos } = await server();
  const fake = fakeProducts({ a: { storeId: "s1", status: "DRAFT", images: [url("s1", 1)] }, b: { storeId: "s1", status: "ACTIVE", images: [] } });
  const input = { storeId: "s1", actorUserId: "u1", batch: "b-1", mode: "add" as const, products: [{ id: "a", urls: [url("s1", 2), url("s1", 3)], seen: 1 }, { id: "b", urls: [url("s1", 4)], seen: 0 }] };
  assert.deepEqual(await attachPhotos(fake.db, input), [{ id: "a", added: 2, reason: null }, { id: "b", added: 1, reason: null }]);
  assert.deepEqual(fake.rows.a.images, [url("s1", 1), url("s1", 2), url("s1", 3)]);
  await attachPhotos(fake.db, input);
  assert.deepEqual([fake.rows.a.images.length, fake.audits.length], [3, 1], "the same request again changes nothing and is not logged twice");
  assert.deepEqual(fake.audits[0].metadata, { storeId: "s1", batch: "b-1", mode: "add", photos: 3, products: ["a", "b"] });
  const replace = { ...input, mode: "replace" as const, products: [{ id: "a", urls: [url("s1", 9)], seen: 3 }] };
  assert.equal((await attachPhotos(fake.db, replace))[0].reason, null);
  assert.deepEqual(fake.rows.a.images, [url("s1", 9)]);
  assert.deepEqual(fake.audits[1].metadata.replaced, { a: [url("s1", 1), url("s1", 2), url("s1", 3)] }, "the old addresses can be found again");
  for (const change of fake.writes) assert.deepEqual(Object.keys(change as object), ["images"], "only the photos are written");
});

test("save: another store's product, an archived one, a changed or full one is left alone; foreign and outside addresses are refused", async () => {
  const { attachPhotos } = await server();
  const full = Array.from({ length: 12 }, (_, index) => url("s1", index + 20));
  const fake = fakeProducts({ other: { storeId: "s2", status: "ACTIVE", images: [url("s2", 1)] }, old: { storeId: "s1", status: "ARCHIVED", images: [] }, changed: { storeId: "s1", status: "ACTIVE", images: [url("s1", 1), url("s1", 2)] }, full: { storeId: "s1", status: "ACTIVE", images: full } });
  const attach = (mode: "add" | "replace", ...products: { id: string; urls: string[]; seen: number }[]) => attachPhotos(fake.db, { storeId: "s1", actorUserId: "u1", batch: "b", mode, products });
  const before = structuredClone(fake.rows);
  assert.deepEqual((await attach("replace", { id: "other", urls: [url("s1", 5)], seen: 1 }, { id: "old", urls: [url("s1", 5)], seen: 0 }, { id: "changed", urls: [url("s1", 5)], seen: 1 })).map((row) => row.reason), ["CHANGED", "ARCHIVED", "CHANGED"]);
  assert.deepEqual((await attach("add", { id: "full", urls: [url("s1", 5)], seen: 12 })).map((row) => row.reason), ["TOO_MANY"]);
  for (const bad of [url("s2", 5), "https://drive.google.com/a.jpg", "/uploads/vendors/s1/../s2/a.jpg", "javascript:alert(1)"]) await assert.rejects(attach("add", { id: "changed", urls: [bad], seen: 2 }), { message: "INVALID" }, bad);
  await assert.rejects(attach("add", { id: "changed", urls: [url("s1", 6)], seen: 2 }, { id: "changed", urls: [url("s1", 7)], seen: 2 }), { message: "INVALID" });
  assert.deepEqual(fake.rows, before);
  assert.equal(fake.audits.length, 0);
});

// ---- Routes, page, list ----------------------------------------------------------------------------------------------

const ROUTES = ["attach", "match", "upload"].map((name) => `app/api/vendor/[storeId]/photos/${name}/route.ts`);

test("routes: the own store first, then everything else; the checked store id is the one used; limits", () => {
  assert.deepEqual(readdirSync(join(root, "app/api/vendor/[storeId]/photos")).sort(), ["attach", "match", "upload"]);
  for (const path of ROUTES) {
    const source = read(path), body = source.slice(source.indexOf("export async function POST"));
    assert.match(body, /const access = await requireStoreAccess\(\(await params\)\.storeId\);\n  if \(!access\) return NextResponse\.json\(\{ error: EXISTING\.noAccess \}, \{ status: 403 \}\);/, path);
    assert.equal(body.match(/params\)?\.storeId/g)?.length, 1, "the address part is never used again");
    assert.doesNotMatch(source, /\bfetch\(|http:|https:/, `${path}: the server never opens an address`);
  }
  const upload = read(ROUTES[2]);
  assert.ok(upload.indexOf("requireStoreAccess(") < upload.indexOf("withinFormRateLimits(") && upload.lastIndexOf("withinFormRateLimits(") < upload.indexOf("readBoundedRequestBytes(request") && upload.indexOf("storablePhoto(bytes)") < upload.indexOf(".save("));
  assert.deepEqual([PHOTO_BATCH_MAX_FILES, PHOTO_BATCH_PER_HOUR, PHOTO_BATCH_MAX_UPLOAD_BYTES], [300, 1200, 5 * 1024 * 1024]);
  assert.doesNotMatch(read("lib/photo-batch-server.ts"), /\bfetch\(/);
});

test("page: nothing is sent before the confirm; replace warns, waits for all photos of a product and cleans up after itself", async () => {
  const source = read("components/vendor-photo-batch.tsx");
  const save = source.slice(source.indexOf("async function save("));
  assert.ok(save.indexOf("if (!(await confirm(") > 0 && save.indexOf("if (!(await confirm(") < save.indexOf("await send(photo)"));
  assert.equal(source.match(/photos\/upload/g)?.length, 1);
  assert.match(source, /useState<PhotoMode>\("add"\)/);
  assert.match(save, /if \(mode === "replace" && item\.product\.photos > 0 && own\.length < item\.keys\.length\)/);
  assert.match(save, /removeUnusedUploads\(/);
  const { VendorPhotoBatch } = await import("../components/vendor-photo-batch");
  const page = (hasProducts: boolean) => renderToStaticMarkup(createElement(VendorPhotoBatch, { storeId: "s1", hasProducts }));
  for (const text of [T.example, T.limits, T.choose]) assert.ok(page(true).includes(text), text);
  assert.ok(page(false).includes(PHOTO_BATCH_EXISTING.noProducts) && !page(false).includes(T.choose));
});

test("product list: counter and filter count the same products; the import result leads to the photo step", async () => {
  const { withoutPhotoWhere } = await server();
  assert.deepEqual(withoutPhotoWhere("s1"), { storeId: "s1", status: { not: "ARCHIVED" }, images: { isEmpty: true } });
  const route = read("app/api/vendor/[storeId]/products/route.ts");
  assert.equal(route.match(/withoutPhotoWhere\(access\.storeId\)/g)?.length, 2);
  const list = read("components/vendor-section.tsx");
  assert.match(list, /if\(noPhotoOnly\)params\.set\("photo","none"\)/);
  assert.match(list, /aria-pressed=\{noPhotoOnly\} data-without-photo=""/);
  assert.match(read("components/vendor-import.tsx"), /\{jobUrl && resultCounts\.created > 0 && <p><Link href=\{`\/vendor\/\$\{encodeURIComponent\(storeId\)\}\/photos`\}/);
});

// ---- Hard rule -------------------------------------------------------------------------------------------------------

test("hard rule: publish rules, plans, seller API, import writers, the import ZIP and the old upload route are the old files", () => {
  const BASE = "932124d";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  let end = "";
  try { git("cat-file", "-e", `${BASE}^{commit}`); end = git("log", "-1", "--format=%H", "--grep=^IMPORT-PHOTOS-2", `${BASE}..HEAD`).trim(); } catch { return; }
  // The working files until the first commit; afterwards this task's own commits, so a later task never fails it.
  const range = end ? [BASE, end] : [BASE];
  const changed = git("diff", "--name-status", "--no-renames", ...range).split("\n").filter(Boolean).map((line) => line.split("\t")).filter(([status]) => status !== "A").map(([, path]) => path).filter((path) => !path.startsWith("scripts/")).sort();
  assert.deepEqual(changed, ["app/api/vendor/[storeId]/products/route.ts", "components/vendor-import.tsx", "components/vendor-navigation.tsx", "components/vendor-section.tsx", "lib/audit-action-labels.ts", "lib/auth-rate-limit.ts", "lib/catalog-import-values.ts", "lib/stock-price-batch.ts"]);
  const lines = (path: string, sign: string) => git("diff", "--ignore-space-at-eol", "-U0", ...range, "--", path).split("\n").filter((line) => line.startsWith(sign) && !line.startsWith(sign.repeat(3))).map((line) => line.slice(1).trim());
  // One word each: an export, a limiter name, one approved text.
  assert.deepEqual(lines("lib/stock-price-batch.ts", "+").map((line) => line.replace(/^export /, "")), lines("lib/stock-price-batch.ts", "-"));
  assert.deepEqual(lines("lib/auth-rate-limit.ts", "+").map((line) => line.replace('"product-photos" | ', "").replace('"review-create" | "store', '"review-create" |"store')), lines("lib/auth-rate-limit.ts", "-"));
  assert.deepEqual(lines("lib/catalog-import-values.ts", "+").length, 2);
  assert.deepEqual(lines("lib/audit-action-labels.ts", "-"), []);
  // Named for the reader: none of these is in the list above.
  for (const path of ["lib/vendor-product-publication.ts", "lib/admin-store-product-publishing.ts", "lib/vendor-product-patch.ts", "lib/store-product-create.ts", "lib/product-removal.ts", "lib/subscription-entitlements.ts", "lib/product-import.ts", "lib/catalog-import-persistence.ts",
    "lib/catalog-image-archive.ts", "lib/photo-upload.ts", "lib/photo-shrink.ts", "lib/storage/store-assets.ts", "lib/unused-uploads.ts", "app/api/vendor/[storeId]/assets/route.ts", "app/api/vendor/[storeId]/[section]/route.ts", "app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts",
    "components/vendor-image-uploader.tsx", "lib/seller-api-stock-price-write.ts", "prisma/schema.prisma", "package.json", "package-lock.json"]) assert.ok(!changed.includes(path) && read(path).length > 0, path);
});
