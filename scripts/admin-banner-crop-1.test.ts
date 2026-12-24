/**
 * ADMIN-BANNER-CROP-1: crop tool for the admin home-banner upload (/admin/homepage).
 * (a) crop math: the chosen part is always inside the picture and 2.4:1 (the frame never shows empty space), drag / zoom /
 *     keys, small-picture and blur rules, the phone strip part, the canvas arguments;
 * (b) the crop tool: canvas 1920 x 800 JPEG on a solid background, touch + keyboard, local file only, "Kəsmədən yüklə"
 *     hands back the chosen file unchanged;
 * (c) the admin form opens the tool before uploading and sends the result (or the uncut file) through the SAME upload
 *     function and route as before;
 * (d) texts H1-H6 exactly, B4/B8/B9 reused; (e) scope: the store tool, the home page, the upload route, the schema and
 *     the packages are unchanged since the base commit.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  HOME_BANNER_BACKGROUND, HOME_BANNER_OUTPUT, HOME_BANNER_RATIO, HOME_MAX_ZOOM, homeCoverSize, homeCropRect,
  homeDrawArguments, homeInitialCrop, homeKeyCrop, homeMayLookBlurry, homePanCrop, homePhonePhotoWidth, homePreviewPlacement,
  homeZoomCrop, isHomePictureTooSmall, type CropState, type ImageSize,
} from "../lib/home-banner-crop";
import { HOME_BANNER_CROP_TEXT } from "../lib/home-banner-crop-text";
import { BANNER_CROP_TEXT } from "../lib/banner-crop-text";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const BASE = "3271df8";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
const atBase = (path: string) => git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n");

const DIALOG = "components/home-banner-crop-dialog.tsx";
const MANAGER = "components/admin-homepage-manager.tsx";
const EPS = 1e-6;

// ---------------------------------------------------------------- (a) crop math

function random(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

function assertInside(image: ImageSize, state: CropState, label: string) {
  const rect = homeCropRect(image, state);
  assert.ok(rect.x >= -EPS && rect.y >= -EPS, `${label}: starts inside ${JSON.stringify(rect)}`);
  assert.ok(rect.x + rect.width <= image.width + EPS && rect.y + rect.height <= image.height + EPS, `${label}: ends inside ${JSON.stringify(rect)}`);
  assert.ok(Math.abs(rect.width / rect.height - 2.4) < 1e-9, `${label}: 2.4:1`);
  const p = homePreviewPlacement(image, state);
  assert.ok(p.left <= EPS && p.top <= EPS && p.left + p.width >= 100 - EPS && p.top + p.height >= 100 - EPS, `${label}: preview covers the frame ${JSON.stringify(p)}`);
}

test("(a) the output is 1920 x 800 = the laptop photo panel (2.4:1 = 60 % of a 4:1 box)", () => {
  assert.deepEqual(HOME_BANNER_OUTPUT, { width: 1920, height: 800 });
  assert.equal(HOME_BANNER_RATIO, 2.4);
  assert.equal(HOME_BANNER_BACKGROUND, "#FFFFFF");
  assert.equal(homePhonePhotoWidth(), 60);
  const box = read("components/home/hero-box.ts");
  assert.match(box, /lg:aspect-\[4\/1\]/);
  assert.match(box, /export const HERO_PANEL = "lg:left-\[40%\] lg:aspect-auto lg:h-full lg:w-\[60%\]";/);
});

test("(a) zoom 1 = the largest 2.4:1 part, centred, for wide, tall and exact pictures", () => {
  assert.deepEqual(homeCoverSize({ width: 4800, height: 800 }), { width: 1920, height: 800 });
  assert.deepEqual(homeCoverSize({ width: 1200, height: 3000 }), { width: 1200, height: 500 });
  assert.deepEqual(homeCropRect({ width: 1920, height: 800 }, homeInitialCrop({ width: 1920, height: 800 })), { x: 0, y: 0, width: 1920, height: 800 });
  const tall = { width: 1200, height: 1800 };
  assert.deepEqual(homeCropRect(tall, homeInitialCrop(tall)), { x: 0, y: 650, width: 1200, height: 500 });
  const wide = { width: 6000, height: 1000 };
  assert.deepEqual(homeCropRect(wide, homeInitialCrop(wide)), { x: 1800, y: 0, width: 2400, height: 1000 });
});

test("(a) the chosen part never leaves the picture: random pictures, zooms, drags and keys", () => {
  const next = random(20261223);
  for (let i = 0; i < 400; i += 1) {
    const image = { width: Math.round(800 + next() * 6000), height: Math.round(20 + next() * 6000) };
    let state = homeZoomCrop(image, homeInitialCrop(image), 1 + next() * 5);
    assertInside(image, state, `zoom ${i}`);
    state = homePanCrop(image, state, (next() - 0.5) * 5000, (next() - 0.5) * 5000, 300 + next() * 900);
    assertInside(image, state, `pan ${i}`);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-"]) {
      const moved = homeKeyCrop(image, state, key);
      assert.ok(moved);
      assertInside(image, moved, `${key} ${i}`);
    }
    assertInside(image, { zoom: Number.NaN, centerX: Number.POSITIVE_INFINITY, centerY: -1e9 }, `junk ${i}`);
  }
});

test("(a) drag follows the finger, zoom stays in [1, 4], unknown keys do nothing", () => {
  const image = { width: 4800, height: 2000 };
  const start = homeInitialCrop(image);
  const zoomed = homeZoomCrop(image, start, 2); // part 2400 x 1000, frame 1000 px on screen -> 2.4 picture px per screen px
  assert.equal(homePanCrop(image, zoomed, 100, 0, 1000).centerX, 2400 - 240);
  assert.equal(homeZoomCrop(image, start, 9).zoom, HOME_MAX_ZOOM);
  assert.equal(homeZoomCrop(image, start, 0.2).zoom, 1);
  assert.equal(homeKeyCrop(image, start, "Enter"), null);
  assert.equal(homeKeyCrop(image, start, "+")?.zoom, 1.1);
});

test("(a) below 800 px wide refused; blur warning when the chosen part is under 1152 px wide", () => {
  assert.equal(isHomePictureTooSmall({ width: 799, height: 2000 }), true);
  assert.equal(isHomePictureTooSmall({ width: 800, height: 200 }), false);
  assert.equal(isHomePictureTooSmall({ width: Number.NaN, height: 900 }), true);
  assert.equal(homeMayLookBlurry({ width: 1152, height: 480 }, homeInitialCrop({ width: 1152, height: 480 })), false);
  assert.equal(homeMayLookBlurry({ width: 1151, height: 480 }, homeInitialCrop({ width: 1151, height: 480 })), true);
  assert.equal(homeMayLookBlurry({ width: 1920, height: 800 }, homeInitialCrop({ width: 1920, height: 800 })), false);
  const big = { width: 3840, height: 1600 };
  assert.equal(homeMayLookBlurry(big, homeZoomCrop(big, homeInitialCrop(big), 3.5)), true);
});

test("(a) canvas arguments = the chosen part drawn over the whole 1920 x 800 output", () => {
  const image = { width: 3000, height: 2000 };
  const state = homeZoomCrop(image, homeInitialCrop(image), 1.5);
  const rect = homeCropRect(image, state);
  assert.deepEqual(homeDrawArguments(image, state), [rect.x, rect.y, rect.width, rect.height, 0, 0, 1920, 800]);
});

// ---------------------------------------------------------------- (b) the crop tool

test("(b) crop tool: local file only, 800 px rule, canvas 1920 x 800 filled with the solid background before drawing, JPEG", () => {
  const dialog = read(DIALOG);
  assert.match(dialog, /^"use client";/);
  assert.match(dialog, /const url = URL\.createObjectURL\(file\);/);
  assert.match(dialog, /return \(\) => \{ alive = false; URL\.revokeObjectURL\(url\); \};/);
  assert.match(dialog, /if \(isHomePictureTooSmall\(natural\)\) \{ callbacks\.current\.onError\(TEXT\.tooSmall\); return; \}/);
  assert.match(dialog, /const UNREADABLE = "Şəkil faylı oxunmadı";/);
  const apply = dialog.slice(dialog.indexOf("function apply()"), dialog.indexOf("return <div className=\"fixed"));
  assert.match(apply, /canvas\.width = HOME_BANNER_OUTPUT\.width;\n\s+canvas\.height = HOME_BANNER_OUTPUT\.height;/);
  const fill = apply.indexOf("context.fillStyle = HOME_BANNER_BACKGROUND;"), rect = apply.indexOf("context.fillRect(0, 0, canvas.width, canvas.height);"), draw = apply.indexOf("context.drawImage(image, ...homeDrawArguments(size, homeClampCrop(size, crop)));");
  assert.ok(fill > 0 && rect > fill && draw > rect, "background first, then the picture");
  assert.match(apply, /\}, "image\/jpeg", HOME_BANNER_JPEG_QUALITY\);/);
  assert.match(apply, /onApply\(new File\(\[blob\], "banner\.jpg", \{ type: "image\/jpeg" \}\)\);/);
  // "Kəsmədən yüklə" gives back the chosen file itself; nothing else is ever drawn or fetched.
  assert.match(dialog, /onClick=\{\(\) => onUncut\(file\)\}/);
  assert.doesNotMatch(dialog, /crossOrigin|fetch\(|\/uploads\/|\/api\//);
});

test("(b) crop tool: touch + mouse drag, keyboard on a focusable frame, Escape cancels, 2.4:1 frame with a ring, 4:1 phone strip", () => {
  const dialog = read(DIALOG);
  assert.match(dialog, /event\.currentTarget\.setPointerCapture\(event\.pointerId\);/);
  assert.match(dialog, /onPointerDown=\{onPointerDown\}\n\s+onPointerMove=\{onPointerMove\}\n\s+onPointerUp=\{endDrag\}\n\s+onPointerCancel=\{endDrag\}\n\s+onKeyDown=\{onFrameKey\}/);
  const frameClass = /className="relative mt-4 aspect-\[12\/5\]([^"]*)"/.exec(dialog)?.[1] ?? "";
  assert.ok(frameClass, "the frame is 12:5 = 2.4:1");
  assert.match(frameClass, / touch-none select-none overflow-hidden /);
  assert.match(frameClass, / ring-1 ring-line /);
  assert.doesNotMatch(frameClass, /(^|\s)border(\s|-)/);
  assert.match(dialog, /tabIndex=\{0\}\n\s+role="group"\n\s+aria-label=\{TEXT\.frameLabel\}/);
  assert.match(dialog, /const next = homeKeyCrop\(size, crop, event\.key\);/);
  assert.match(dialog, /if \(event\.key === "Escape"\) \{ event\.preventDefault\(\); onCancel\(\); \}/);
  assert.match(dialog, /role="dialog" aria-modal="true" aria-labelledby=\{titleId\} aria-describedby=\{instructionId\}/);
  assert.match(dialog, /<input type="range" min=\{1\} max=\{HOME_MAX_ZOOM\} step=\{0\.01\} value=\{crop\.zoom\} disabled=\{!size\}/);
  assert.match(dialog, /const placement = size \? homePreviewPlacement\(size, crop\) : null;/);
  assert.match(dialog, /data-home-banner-crop-phone="" className="relative mt-1\.5 aspect-\[4\/1\] w-full overflow-hidden/);
  assert.match(dialog, /style=\{\{ left: `\$\{\(100 - phoneWidth\) \/ 2\}%`, width: `\$\{phoneWidth\}%` \}\}/);
  // Every button is type="button": the tool never submits a form.
  assert.equal((dialog.match(/<button /g) ?? []).length, 3);
  assert.equal((dialog.match(/<button type="button"/g) ?? []).length, 3);
});

// ---------------------------------------------------------------- (c) the admin form

test("(c) admin form: a chosen file opens the tool; the result and the uncut file go through the same uploadImage", () => {
  const manager = read(MANAGER), base = atBase(MANAGER);
  assert.match(manager, /onChange=\{\(event\) => \{ const file = event\.target\.files\?\.\[0\]; event\.currentTarget\.value = ""; if \(file\) \{ setError\(""\); setCropFile\(file\); \} \}\}/);
  assert.match(manager, /onApply=\{\(banner\) => \{ setCropFile\(null\); void uploadImage\(banner\); \}\}/);
  assert.match(manager, /onUncut=\{\(original\) => \{ setCropFile\(null\); void uploadImage\(original\); \}\}/);
  assert.match(manager, /onError=\{\(text\) => \{ setCropFile\(null\); setError\(text\); \}\}/);
  assert.match(manager, /<span className="text-xs text-fg-secondary">\{HOME_BANNER_CROP_TEXT\.sizeHint\}<\/span>/);
  // The upload function itself (route, form field, messages) is byte-for-byte the old one.
  const fn = (source: string) => source.slice(source.indexOf("  async function uploadImage("), source.indexOf("  async function saveBanner("));
  assert.ok(fn(base).length > 100);
  assert.equal(fn(manager), fn(base));
  // The tool is outside the banner <form> (no Enter-submit inside it).
  const formEnd = manager.indexOf("</form>"), tool = manager.indexOf("{cropFile && <HomeBannerCropDialog");
  assert.ok(formEnd > 0 && tool > formEnd && tool < manager.indexOf("<form onSubmit={saveFeatured}"));
  // Everything else in the file is unchanged: removing the new lines gives the old file.
  const stripped = manager
    .replace('import HomeBannerCropDialog from "@/components/home-banner-crop-dialog";\nimport { HOME_BANNER_CROP_TEXT } from "@/lib/home-banner-crop-text";\n', "")
    .replace(/  \/\/ ADMIN-BANNER-CROP-1: [^\n]*\n  const \[cropFile, setCropFile\] = useState<File \| null>\(null\);\n/, "")
    .replace(/onChange=\{\(event\) => \{ const file[^\n]*\n          <span className="text-xs text-fg-secondary">\{HOME_BANNER_CROP_TEXT\.sizeHint\}<\/span>\n/, 'onChange={(event) => void uploadImage(event.target.files?.[0])} />\n')
    .replace(/    \{cropFile && <HomeBannerCropDialog[\s\S]*?\n    \/>\}\n/, "")
    // ADMIN-EDIT-SCROLL-1: "Redaktə" scrolls to the banner form (scripts/admin-edit-scroll-1.test.ts).
    .replace('import { FormEvent, useEffect, useRef, useState } from "react";', 'import { FormEvent, useEffect, useState } from "react";')
    .replace('import { revealElement } from "@/lib/reveal-on-open";\n', "")
    .replace(/  \/\/ ADMIN-EDIT-SCROLL-1: [^\n]*\n  const bannerSection = useRef<HTMLElement>\(null\);\n/, "")
    .replace("    revealElement(bannerSection.current);\n", "")
    .replace('<section ref={bannerSection} className="scroll-mt-24 rounded-card', '<section className="rounded-card');
  assert.equal(stripped, base);
});

// ---------------------------------------------------------------- (d) texts

test("(d) texts H1-H6 exactly; B4, B8, B9 reused word for word", () => {
  assert.deepEqual(HOME_BANNER_CROP_TEXT, {
    sizeHint: "Ən yaxşı ölçü: 1920 × 800 piksel.",
    title: "Banner şəklini yerləşdir",
    instruction: "Şəkli sürüşdürün və böyüdün. Çərçivədəki hissə ana səhifədə görünəcək.",
    frameLabel: "Banner şəklinin görünən hissəsi",
    phonePreview: "Telefonda belə görünəcək",
    uncut: "Kəsmədən yüklə",
    zoom: BANNER_CROP_TEXT.zoom,
    tooSmall: BANNER_CROP_TEXT.tooSmall,
    blurry: BANNER_CROP_TEXT.blurry,
  });
  assert.equal(HOME_BANNER_CROP_TEXT.zoom, "Böyüt");
  // The only Azerbaijani literals in the tool are the reused button words and the unreadable-file message.
  const literals = (read(DIALOG).match(/>[^<>{}\n]*[əğıöüşçƏĞİÖÜŞÇ][^<>{}\n]*</g) ?? []).map((value) => value.slice(1, -1).trim());
  assert.deepEqual(literals.sort(), ["Ləğv et", "Tətbiq et"]);
});

// ---------------------------------------------------------------- (e) scope

test("(e) scope: only the new tool files, the admin form and this test changed; the home page, store tool and upload are untouched", () => {
  const allowed = new Set([MANAGER, DIALOG, "lib/home-banner-crop.ts", "lib/home-banner-crop-text.ts", "scripts/admin-banner-crop-1.test.ts"]);
  // This task's own commits (found by subject, so later tasks on main do not break the check).
  const commits = git("log", "--format=%H", "--fixed-strings", "--grep=ADMIN-BANNER-CROP-1", `${BASE}..HEAD`).split("\n").filter(Boolean);
  for (const commit of commits) {
    for (const path of git("show", "--name-only", "--format=", commit).split("\n").filter(Boolean)) assert.ok(allowed.has(path), `unexpected change in ${commit.slice(0, 7)}: ${path}`);
  }
  // Before this task's commits exist: the working tree against the base. Once they exist, later work in the tree is
  // another task's (SMALL-FIXES-2 found that this check also fired on it).
  if (commits.length === 0) {
    const changed = git("diff", "--name-only", "HEAD").split("\n").filter(Boolean);
    const untracked = git("ls-files", "--others", "--exclude-standard", "--", "lib", "components", "app", "scripts", "prisma").split("\n").filter(Boolean);
    for (const path of [...changed, ...untracked]) assert.ok(allowed.has(path), `unexpected change: ${path}`);
  }
  // The listed files are the same at this task's newest commit (or in the working tree before it) as at the base.
  const current = (path: string) => (commits.length ? git("show", `${commits[0]}:${path}`).replace(/\r\n/g, "\n") : read(path));
  for (const path of [
    "components/home/hero-box.ts", "components/home/hero-carousel.tsx", "components/banner-crop-dialog.tsx", "lib/banner-crop.ts",
    "lib/banner-crop-text.ts", "lib/admin-homepage-assets.ts", "app/api/admin/homepage/assets/route.ts", "lib/site-content.ts",
    "prisma/schema.prisma", "package.json", "package-lock.json",
  ]) assert.equal(current(path), atBase(path), `${path} unchanged`);
});
