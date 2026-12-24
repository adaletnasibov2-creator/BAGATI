/**
 * STORE-COVER-1 (owner-approved 2026-12-25, option B): a taller store cover for every store.
 * (a) lib/store-cover.ts: which stored covers fill the frame and which are old (wide / small);
 * (b) lib/banner-crop.ts: safe zone, phone preview and letterbox background numbers;
 * (c) components/store-cover-image.tsx: server HTML (before the browser knows the size) and its classes;
 * (d) the public frame, the crop tool, the seller editor and the admin card use it;
 * (e) texts T1-T6 exactly, no other new visible text; (f) scope: no server route, schema, storage or package change.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import StoreCoverImage from "../components/store-cover-image";
import { coverFit, isOldCover, OLD_COVER_MIN_RATIO, OLD_COVER_MIN_WIDTH, OLD_COVER_PHONE_PART } from "../lib/store-cover";
import {
  BANNER_OUTPUT, BANNER_RATIO, BLUR_SAMPLE, LAPTOP_COVER_MAX_HEIGHT, LAPTOP_COVER_MAX_WIDTH, MIN_SOURCE_WIDTH, PHONE_COVER_RATIO,
  SHARP_SOURCE_WIDTH, backdropSource, initialCrop, phonePlacement, phoneVisibleArea, previewPlacement, safeZone, zoomCrop,
} from "../lib/banner-crop";
import { BANNER_CROP_TEXT } from "../lib/banner-crop-text";
import { HOME_BANNER_CROP_TEXT } from "../lib/home-banner-crop-text";

(globalThis as { React?: typeof React }).React = React;
const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
const BASE = "45e8df0";
const EPS = 1e-9;

const PAGE = "components/storefront-branding.tsx";
const COVER = "components/store-cover-image.tsx";
const DIALOG = "components/banner-crop-dialog.tsx";
const SELLER = "components/vendor-store-profile-editor.tsx";
const ADMIN = "components/admin-store-branding.tsx";

// ---------------------------------------------------------------- (a) old and new covers

test("(a) new 2.4:1 covers and taller pictures fill the frame; wider ones (the old 4:1) are shown whole", () => {
  assert.equal(OLD_COVER_MIN_RATIO, 2.6);
  assert.equal(coverFit(2400, 1000), "fill");
  assert.equal(coverFit(1920, 1080), "fill", "a 16:9 photo from before the tool is cut like before");
  assert.equal(coverFit(2600, 1000), "fill");
  assert.equal(coverFit(2601, 1000), "wide");
  assert.equal(coverFit(2000, 500), "wide", "the old 2000 x 500 cover");
  for (const [w, h] of [[0, 500], [2000, 0], [Number.NaN, 500], [-1, 2]]) assert.equal(coverFit(w, h), null);
});

test("(a) the T6 hint: old shape or narrower than 1200 px; never for a new 2400 x 1000 cover or an unknown size", () => {
  assert.equal(OLD_COVER_MIN_WIDTH, 1200);
  assert.equal(isOldCover(2400, 1000), false);
  assert.equal(isOldCover(2000, 500), true);
  assert.equal(isOldCover(1199, 600), true);
  assert.equal(isOldCover(1200, 600), false);
  assert.equal(isOldCover(0, 0), false);
  assert.equal(OLD_COVER_PHONE_PART, 0.75);
});

// ---------------------------------------------------------------- (b) crop tool numbers

test("(b) 2400 x 1000 output, 16:10 phones = the middle 2/3, 520 px laptop limit, 1200 / 1600 px rules", () => {
  assert.deepEqual(BANNER_OUTPUT, { width: 2400, height: 1000 });
  assert.equal(BANNER_RATIO, 2.4);
  assert.equal(PHONE_COVER_RATIO, 1.6);
  assert.equal(LAPTOP_COVER_MAX_HEIGHT, 520);
  assert.equal(LAPTOP_COVER_MAX_WIDTH, 1440);
  assert.equal(MIN_SOURCE_WIDTH, 1200);
  assert.equal(SHARP_SOURCE_WIDTH, 1600);
  const phone = phoneVisibleArea();
  assert.ok(Math.abs(phone.width - 200 / 3) < 1e-6 && Math.abs(phone.left - 50 / 3) < 1e-6);
  // The widest laptop frame is 1440 x 520 = 2.77:1: it shows 2.4 * 520 / 1440 = 13/15 of the height.
  const safe = safeZone();
  assert.ok(Math.abs(safe.left - phone.left) < EPS && Math.abs(safe.width - phone.width) < EPS);
  assert.ok(Math.abs(safe.height - (1300 / 15)) < 1e-6 && Math.abs(safe.top - 100 / 15) < 1e-6, JSON.stringify(safe));
});

test("(b) the phone preview is the big frame seen through its middle 2/3 (same numbers), and it is always covered", () => {
  for (const image of [{ width: 4000, height: 2000 }, { width: 1200, height: 3000 }, { width: 6000, height: 1000 }]) {
    for (const state of [initialCrop(image), zoomCrop(image, initialCrop(image), 2.5)]) {
      const big = previewPlacement(image, state, false), small = phonePlacement(image, state, false), phone = phoneVisibleArea();
      // A point at x % of the picture is at the same place: big.left + x * big.width = phone.left + (small.left + x * small.width) * phone.width / 100.
      for (const x of [0, 0.3, 1]) {
        const inBig = big.left + x * big.width, inPhone = phone.left + ((small.left + x * small.width) * phone.width) / 100;
        assert.ok(Math.abs(inBig - inPhone) < 1e-6);
      }
      assert.ok(small.left <= 1e-6 && small.left + small.width >= 100 - 1e-6 && Math.abs(small.top - big.top) < EPS && Math.abs(small.height - big.height) < EPS);
    }
  }
});

test("(b) letterbox background: the middle 2.4:1 part of the picture, drawn tiny and stretched (a soft blur)", () => {
  assert.deepEqual(backdropSource({ width: 1000, height: 3000 }), { x: 0, y: (3000 - 1000 / 2.4) / 2, width: 1000, height: 1000 / 2.4 });
  assert.deepEqual(backdropSource({ width: 8000, height: 1000 }), { x: 2800, y: 0, width: 2400, height: 1000 });
  assert.ok(Math.abs(BLUR_SAMPLE.width / BLUR_SAMPLE.height - BANNER_RATIO) < EPS);
});

// ---------------------------------------------------------------- (c) the cover component

test("(c) server HTML: the picture as wide as the frame on a blurred copy; phone rule only on the public page", () => {
  const html = renderToStaticMarkup(React.createElement(StoreCoverImage, { src: "/uploads/vendors/s1/a.jpg", alt: "X mağazasının örtük şəkli", phoneRules: true, priority: true, fallback: null }));
  assert.match(html, /<img src="\/uploads\/vendors\/s1\/a\.jpg" alt="" aria-hidden="true" data-store-cover-backdrop=""[^>]*class="[^"]*\bobject-cover\b[^"]*\bblur-2xl\b/);
  const sharp = /<img[^>]*data-store-cover-image=""[^>]*>/.exec(html)?.[0] ?? "";
  assert.match(sharp, /alt="X mağazasının örtük şəkli"/);
  assert.match(sharp, /data-fit="unknown"/);
  assert.match(sharp, /loading="eager"/);
  assert.match(sharp, /fetchPriority="high"|fetchpriority="high"/);
  for (const part of ["left-0", "top-1/2", "h-auto", "w-full", "-translate-y-1/2", "max-sm:left-1/2", "max-sm:w-[133.334%]", "max-sm:-translate-x-1/2"]) {
    assert.ok(/class="([^"]*)"/.exec(sharp)![1].split(" ").includes(part), part);
  }
  assert.ok(Math.abs(100 / OLD_COVER_PHONE_PART - 133.334) < 0.001, "the phone class is 100 / 75 %");
  const editor = renderToStaticMarkup(React.createElement(StoreCoverImage, { src: "/uploads/vendors/s1/a.jpg", alt: "", fallback: null }));
  assert.doesNotMatch(editor, /max-sm:/, "editor previews always show the laptop shape");
  assert.match(editor, /loading="lazy"/);
});

test("(c) once loaded: a fill picture is object-cover and loses the blurred copy; a failed picture shows the fallback", () => {
  const cover = read(COVER);
  assert.match(cover, /^"use client";/);
  assert.match(cover, /const placement = fill\n\s+\? "inset-0 h-full w-full object-cover"/);
  assert.match(cover, /\{!fill && <img src=\{src\} alt="" aria-hidden="true" data-store-cover-backdrop=""/);
  assert.match(cover, /if \(!image \|\| !image\.complete \|\| !image\.naturalWidth\) return;/);
  assert.match(cover, /useEffect\(\(\) => \{ measure\(imageRef\.current\); \}, \[src\]\);/);
  assert.match(cover, /onLoad=\{\(event\) => measure\(event\.currentTarget\)\}\n\s+onError=\{failed\}/);
  assert.match(cover, /if \(current\.failed\) return <>\{fallback\}<\/>;/);
  assert.match(cover, /setState\(\{ src, fit: coverFit\(size\.width, size\.height\), failed: false \}\);/);
});

// ---------------------------------------------------------------- (d) where it is used

test("(d) public page: 16:10 phones, 2.4:1 from 640 px at most 520 px, StoreCoverImage with phone rules, early preload", () => {
  const page = read(PAGE);
  assert.match(page, /\$\{store\.bannerUrl \? "aspect-\[16\/10\] sm:aspect-\[12\/5\] sm:max-h-\[520px\]" : "aspect-\[4\/1\] sm:aspect-\[8\/1\]"\}/);
  assert.match(page, /<div data-store-cover="" className=\{`relative isolate w-full overflow-hidden/);
  assert.match(page, /<StoreCoverImage src=\{store\.bannerUrl\} alt=\{`\$\{store\.name\} mağazasının örtük şəkli`\} phoneRules priority fallback=\{<CoverFallback accent=\{colors\.accent\} highlight=\{colors\.highlight\} initial=\{initial\}\/>\}\/>/);
  assert.match(page, /if \(store\.bannerUrl\) preload\(store\.bannerUrl, \{ as: "image", fetchPriority: "high" \}\);/);
  // The bottom shade and the no-banner cover are unchanged.
  assert.match(page, /\{store\.bannerUrl && <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-\[#122E2E\]\/30 via-transparent to-transparent"\/>\}/);
});

test("(d) crop tool: laptop frame 2.4:1 with T2, safe-zone box + T3, phone preview 16:10 with T5, T4 refusal, blurred letterbox", () => {
  const dialog = read(DIALOG);
  assert.match(dialog, /<p id=\{laptopId\} className="mt-4 text-sm font-medium text-fg">\{TEXT\.laptopPreview\}<\/p>/);
  assert.match(dialog, /data-banner-crop-safe="" [^>]*style=\{\{ left: `\$\{safe\.left\}%`, width: `\$\{safe\.width\}%`, top: `\$\{safe\.top\}%`, height: `\$\{safe\.height\}%` \}\}>/);
  assert.match(dialog, /\{TEXT\.phoneArea\}<\/span>/);
  assert.match(dialog, /<p className="mt-2 text-xs text-fg-muted">\{TEXT\.safeZone\}<\/p>/);
  assert.match(dialog, /<p id=\{phoneId\} className="mt-4 text-sm font-medium text-fg">\{TEXT\.phonePreview\}<\/p>/);
  assert.match(dialog, /<div role="img" aria-labelledby=\{phoneId\} data-banner-crop-phone="" className="relative mt-1\.5 aspect-\[16\/10\]/);
  assert.match(dialog, /const phonePart = size \? phonePlacement\(size, crop, letterbox\) : null;/);
  assert.match(dialog, /onError\(TEXT\.tooSmallCover\)/);
  assert.doesNotMatch(dialog, /TEXT\.tooSmall\)/);
  const apply = dialog.slice(dialog.indexOf("function apply()"), dialog.indexOf("return <div className=\"fixed"));
  const white = apply.indexOf("context.fillRect(0, 0, canvas.width, canvas.height);"), blur = apply.indexOf("context.drawImage(sample, 0, 0, canvas.width, canvas.height);"), picture = apply.indexOf("context.drawImage(image, ...drawArguments(size, clampCrop(size, crop), letterbox));");
  assert.ok(white > 0 && blur > white && picture > blur, "white, then the blurred copy (letterbox only), then the picture");
  assert.match(apply, /if \(letterbox\) \{\n\s+const sample = document\.createElement\("canvas"\);\n\s+sample\.width = BLUR_SAMPLE\.width;\n\s+sample\.height = BLUR_SAMPLE\.height;/);
  assert.doesNotMatch(dialog, /crossOrigin|fetch\(|\/uploads\//);
});

test("(d) seller editor and admin card: 2.4:1 boxes with StoreCoverImage; T6 only while the shown cover is old", () => {
  const seller = read(SELLER), admin = read(ADMIN);
  assert.match(seller, /<StoreCoverImage src=\{bannerUrl\} alt="Mağaza örtük şəkli" fallback=\{<div className="absolute inset-0 bg-surface-sunken"\/>\} onSize=\{size=>setOldCoverUrl\(isOldCover\(size\.width,size\.height\)\?bannerUrl:null\)\}\/>/);
  assert.match(seller, /\{bannerUrl&&oldCoverUrl===bannerUrl&&<p data-store-old-cover="" className="rounded-control bg-amber-50 p-3 text-sm text-amber-950">\{BANNER_CROP_TEXT\.oldCover\}<\/p>\}\{uploadBox\("Yüklənir…","Örtük şəkli yüklə","banner"\)\}/);
  assert.match(seller, /<div className="relative aspect-\[12\/5\] overflow-hidden bg-surface-sunken"><StoreCoverImage src=\{bannerUrl\} alt="" fallback=\{null\}\/><\/div>/);
  assert.match(admin, /<StoreCoverImage src=\{banner\} alt="Mağaza örtük şəkli" fallback=\{<div className="absolute inset-0 bg-surface-sunken"\/>\} onSize=\{\(size\) => setOldCoverUrl\(isOldCover\(size\.width, size\.height\) \? banner : null\)\}\/>/);
  assert.match(admin, /\{banner && oldCoverUrl === banner && <p data-store-old-cover="" className="rounded-control bg-amber-50 p-3 text-sm text-amber-950">\{BANNER_CROP_TEXT\.oldCover\}<\/p>\}\n\s+\{uploadBox\("Örtük şəkli yüklə", "banner"\)\}/);
  for (const source of [seller, admin]) assert.doesNotMatch(source, /aspect-\[4\/1\]/);
});

// ---------------------------------------------------------------- (e) texts

test("(e) T1-T6 exactly as approved; B8 kept for the home tool; the old 2000 x 500 hint is gone", () => {
  assert.equal(BANNER_CROP_TEXT.sizeHint, "Ən yaxşı ölçü: 2400 × 1000 piksel.");
  assert.equal(BANNER_CROP_TEXT.laptopPreview, "Kompüterdə belə görünəcək");
  assert.equal(BANNER_CROP_TEXT.safeZone, "Yazı və əsas hissə bu xəttin içində qalsın.");
  assert.equal(BANNER_CROP_TEXT.tooSmallCover, "Şəkil çox kiçikdir. Eni ən azı 1200 piksel olan şəkil seçin.");
  assert.equal(BANNER_CROP_TEXT.phonePreview, "Telefonda belə görünəcək");
  assert.equal(BANNER_CROP_TEXT.phonePreview, HOME_BANNER_CROP_TEXT.phonePreview, "T5 = the home tool's H5 word for word");
  assert.equal(BANNER_CROP_TEXT.oldCover, "Bu örtük şəkli köhnə ölçüdədir. Daha yaxşı görünməsi üçün yenisini yükləyin.");
  assert.equal(HOME_BANNER_CROP_TEXT.tooSmall, "Şəkil çox kiçikdir. Eni ən azı 800 piksel olan şəkil seçin.", "home tool unchanged");
  const grep = (path: string) => { try { return git("grep", "-l", "-F", "2000 × 500", "--", path).trim(); } catch { return ""; } }; // exit 1 = no match
  for (const path of ["app", "components", "lib"]) assert.equal(grep(path), "", path);
});

test("(e) no other new visible text in the new files (only the approved constants, alt text through props)", () => {
  // JSX text between tags (code such as generics contains "(" or ";") and any Azerbaijani letter outside comments.
  const code = (source: string) => source.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(line)).map((line) => line.replace(/\s\/\/\s.*$/, "").replace(/\{\/\*.*?\*\/\}/g, "")).join("\n");
  const visible = (source: string) => [
    ...[...code(source).matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)].map((m) => m[1].trim()).filter((text) => text && !/[(;=]/.test(text)),
    ...(code(source).match(/[əğıöüşçƏĞİÖÜŞÇ]/g) ?? []),
  ];
  assert.deepEqual(visible(read(COVER)), []);
  assert.deepEqual(visible(read("lib/store-cover.ts")), []);
});

// ---------------------------------------------------------------- (f) scope

test("(f) scope: no server route, schema, migration, storage or package change in this task's commits", () => {
  const commits = git("log", "--format=%H", `${BASE}..HEAD`, "--grep=^STORE-COVER-1").split("\n").filter(Boolean);
  const changed = new Set<string>();
  for (const commit of commits) for (const path of git("show", "--name-only", "--format=", commit).split("\n").filter(Boolean)) changed.add(path);
  for (const path of git("diff", "--name-only", BASE).split("\n").filter(Boolean)) if (!commits.length) changed.add(path);
  for (const path of changed) assert.ok(!/^app\/api\/|^prisma\/|^package(-lock)?\.json$|^lib\/storage\/|^components\/home\/|^lib\/home-banner-crop/.test(path), `unexpected change: ${path}`);
});
