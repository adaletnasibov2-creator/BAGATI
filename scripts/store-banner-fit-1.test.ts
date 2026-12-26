/**
 * STORE-BANNER-FIT-1: banner crop tool + fixed cover frame.
 * (a) crop math: the chosen part is always inside the picture and 4:1 (the frame never shows empty space except in
 *     letterbox mode), drag / zoom / keys, letterbox placement, small-picture and blur rules, phone part;
 * (b) the crop tool: canvas 2000 x 500 JPEG on a solid background, touch + keyboard, local file only;
 * (c) seller panel and admin card open the tool before uploading and upload the result through their existing routes;
 *     previews are 4:1; the size hint;
 * (d) the public cover frame (P1); (e) texts B1-B10 exactly, no other new text; (f) scope: no server, schema or package.
 * STORE-COVER-1 (2026-12-25) changed the shape on purpose: 2400 x 1000 (2.4:1) output, 1200 px minimum, blur warning
 * under 1600 px, phones see the middle 2/3, T1-T6 texts. The checks below carry the new numbers; the rest of the new
 * behaviour is in scripts/store-cover-1.test.ts.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  BANNER_BACKGROUND, BANNER_OUTPUT, BANNER_RATIO, MAX_ZOOM, clampCrop, coverSize, cropRect, drawArguments, initialCrop, isPictureTooSmall,
  keyCrop, letterboxRect, mayLookBlurry, panCrop, phoneVisibleArea, previewPlacement, zoomCrop, type CropState, type ImageSize,
} from "../lib/banner-crop";
import { BANNER_CROP_TEXT } from "../lib/banner-crop-text";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const BASE = "a036fd9";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
const atBase = (path: string) => { try { return git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; } };

const DIALOG = "components/banner-crop-dialog.tsx";
const SELLER = "components/vendor-store-profile-editor.tsx";
const ADMIN = "components/admin-store-branding.tsx";
const PAGE = "components/storefront-branding.tsx";
const EPS = 1e-6;

// ---------------------------------------------------------------- (a) crop math

/** Deterministic pseudo-random numbers (no flaky runs). */
function random(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

function assertInside(image: ImageSize, state: CropState, label: string) {
  const rect = cropRect(image, state);
  assert.ok(rect.x >= -EPS && rect.y >= -EPS, `${label}: starts inside ${JSON.stringify(rect)}`);
  assert.ok(rect.x + rect.width <= image.width + EPS && rect.y + rect.height <= image.height + EPS, `${label}: ends inside ${JSON.stringify(rect)}`);
  assert.ok(Math.abs(rect.width / rect.height - BANNER_RATIO) < 1e-9, `${label}: 2.4:1`);
  // The on-screen preview covers the whole frame (no empty space).
  const p = previewPlacement(image, state, false);
  assert.ok(p.left <= EPS && p.top <= EPS && p.left + p.width >= 100 - EPS && p.top + p.height >= 100 - EPS, `${label}: preview covers the frame ${JSON.stringify(p)}`);
}

test("(a) zoom 1 = the largest 2.4:1 part, centred, for wide, tall and exact pictures", () => {
  assert.deepEqual(coverSize({ width: 4800, height: 1000 }), { width: 2400, height: 1000 });
  assert.deepEqual(coverSize({ width: 1200, height: 3000 }), { width: 1200, height: 500 });
  assert.deepEqual(coverSize({ width: 2400, height: 1000 }), { width: 2400, height: 1000 });
  const tall = { width: 1200, height: 1800 };
  assert.deepEqual(cropRect(tall, initialCrop(tall)), { x: 0, y: 650, width: 1200, height: 500 });
  const exact = { width: 2400, height: 1000 };
  assert.deepEqual(drawArguments(exact, initialCrop(exact), false), [0, 0, 2400, 1000, 0, 0, 2400, 1000]);
});

test("(a) any sequence of drags, zooms and keys keeps the part inside the picture (never empty space)", () => {
  const next = random(20261203);
  const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-", "="];
  for (let picture = 0; picture < 300; picture += 1) {
    const image = { width: Math.round(800 + next() * 6000), height: Math.round(20 + next() * 6000) };
    let state = initialCrop(image);
    assertInside(image, state, `start ${JSON.stringify(image)}`);
    for (let step = 0; step < 40; step += 1) {
      const kind = next();
      if (kind < 0.4) state = panCrop(image, state, (next() - 0.5) * 4000, (next() - 0.5) * 4000, 200 + next() * 1000);
      else if (kind < 0.7) state = zoomCrop(image, state, -2 + next() * 10);
      else state = keyCrop(image, state, keys[Math.floor(next() * keys.length)]) ?? state;
      assert.ok(state.zoom >= 1 && state.zoom <= MAX_ZOOM, "zoom in range");
      assertInside(image, state, `${JSON.stringify(image)} step ${step}`);
    }
  }
  // Broken numbers never escape either.
  const image = { width: 3000, height: 2000 };
  for (const bad of [Number.NaN, Infinity, -Infinity]) assertInside(image, clampCrop(image, { zoom: bad, centerX: bad, centerY: bad }), `bad ${bad}`);
});

test("(a) drag follows the finger; keys move by 5 % of the visible part and zoom by 0.1; other keys do nothing", () => {
  const image = { width: 4000, height: 2000 };
  const start = initialCrop(image); // part 4000 x 1000 at zoom 1
  const zoomed = zoomCrop(image, start, 2); // part 2000 x 500, centre (2000, 1000)
  // 100 px to the right on a 1000 px wide frame = the picture moves right = the part moves 200 picture px left.
  assert.equal(panCrop(image, zoomed, 100, 0, 1000).centerX, 1800);
  assert.equal(panCrop(image, zoomed, 0, 50, 1000).centerY, 900);
  assert.equal(keyCrop(image, zoomed, "ArrowRight")!.centerX, 1900);
  assert.equal(keyCrop(image, zoomed, "ArrowLeft")!.centerX, 2100);
  assert.equal(keyCrop(image, zoomed, "ArrowDown")!.centerY, 900);
  assert.equal(keyCrop(image, zoomed, "ArrowUp")!.centerY, 1100);
  assert.ok(Math.abs(keyCrop(image, zoomed, "+")!.zoom - 2.1) < 1e-9);
  assert.ok(Math.abs(keyCrop(image, zoomed, "-")!.zoom - 1.9) < 1e-9);
  assert.equal(keyCrop(image, zoomed, "a"), null);
  assert.equal(keyCrop(image, zoomed, "Enter"), null);
  // At zoom 1 on a 4000 x 1000 part of a 4000-wide picture nothing can move sideways.
  assert.equal(panCrop(image, start, 500, 0, 1000).centerX, 2000);
  assert.equal(zoomCrop(image, start, 0.2).zoom, 1);
  assert.equal(zoomCrop(image, start, 99).zoom, MAX_ZOOM);
});

test("(a) letterbox: the whole picture, centred, never cut; output always 2400 x 1000", () => {
  const tall = { width: 1000, height: 3000 }; // 1:3
  const box = letterboxRect(tall);
  assert.ok(Math.abs(box.height - 1000) < EPS && Math.abs(box.width - 1000 / 3) < EPS && Math.abs(box.x - (2400 - 1000 / 3) / 2) < EPS && Math.abs(box.y) < EPS);
  const wide = { width: 8000, height: 1000 }; // 8:1
  const wideBox = letterboxRect(wide);
  assert.ok(Math.abs(wideBox.width - 2400) < EPS && Math.abs(wideBox.height - 300) < EPS && Math.abs(wideBox.y - 350) < EPS);
  assert.deepEqual(drawArguments(tall, initialCrop(tall), true), [0, 0, 1000, 3000, box.x, box.y, box.width, box.height]);
  const p = previewPlacement(tall, initialCrop(tall), true);
  assert.ok(p.left > 0 && p.left + p.width < 100 && Math.abs(p.top) < EPS && Math.abs(p.height - 100) < EPS, "letterbox shows the background only at the sides");
  assert.deepEqual(BANNER_OUTPUT, { width: 2400, height: 1000 });
  assert.equal(BANNER_BACKGROUND, "#FFFFFF");
});

test("(a) small pictures refused below 1200 px wide; blur warning when the chosen part is under 1600 px; phones see the middle 2/3", () => {
  assert.equal(isPictureTooSmall({ width: 1199, height: 2000 }), true);
  assert.equal(isPictureTooSmall({ width: 1200, height: 200 }), false);
  assert.equal(isPictureTooSmall({ width: Number.NaN, height: 500 }), true);
  assert.equal(isPictureTooSmall({ width: 1000, height: 0 }), true);
  assert.equal(mayLookBlurry({ width: 1600, height: 900 }, initialCrop({ width: 1600, height: 900 }), false), false);
  assert.equal(mayLookBlurry({ width: 1599, height: 900 }, initialCrop({ width: 1599, height: 900 }), false), true);
  const big = { width: 3000, height: 1500 };
  assert.equal(mayLookBlurry(big, initialCrop(big), false), false);
  assert.equal(mayLookBlurry(big, zoomCrop(big, initialCrop(big), 3), false), true, "zooming in to a 1000 px part warns");
  assert.equal(mayLookBlurry({ width: 900, height: 2700 }, initialCrop({ width: 900, height: 2700 }), true), false, "letterbox of a tall picture is shrunk, not stretched");
  const phone = phoneVisibleArea();
  assert.ok(Math.abs(phone.width - 200 / 3) < EPS && Math.abs(phone.left - 50 / 3) < EPS, JSON.stringify(phone));
});

// ---------------------------------------------------------------- (b) the crop tool

test("(b) crop tool: local file only, 1200 px rule, canvas 2400 x 1000 filled with the solid background before drawing, JPEG", () => {
  const dialog = read(DIALOG);
  assert.match(dialog, /^"use client";/);
  assert.match(dialog, /const url = URL\.createObjectURL\(file\);/);
  assert.match(dialog, /return \(\) => \{ alive = false; URL\.revokeObjectURL\(url\); \};/);
  assert.match(dialog, /if \(isPictureTooSmall\(natural\)\) \{ callbacks\.current\.onError\(TEXT\.tooSmallCover\); return; \}/);
  assert.match(dialog, /image\.onerror = \(\) => \{ if \(alive\) callbacks\.current\.onError\(UNREADABLE\); \};/);
  assert.match(dialog, /const UNREADABLE = "Şəkil faylı oxunmadı";/);
  const apply = dialog.slice(dialog.indexOf("function apply()"), dialog.indexOf("return <div className=\"fixed"));
  assert.match(apply, /canvas\.width = BANNER_OUTPUT\.width;\n\s+canvas\.height = BANNER_OUTPUT\.height;/);
  const fill = apply.indexOf("context.fillStyle = BANNER_BACKGROUND;"), rect = apply.indexOf("context.fillRect(0, 0, canvas.width, canvas.height);"), draw = apply.indexOf("context.drawImage(image, ...drawArguments(size, clampCrop(size, crop), letterbox));");
  assert.ok(fill > 0 && rect > fill && draw > rect, "background first (transparent PNG areas become white, never black), then the picture");
  assert.match(apply, /\}, "image\/jpeg", BANNER_JPEG_QUALITY\);/);
  assert.match(apply, /onApply\(new File\(\[blob\], "banner\.jpg", \{ type: "image\/jpeg" \}\)\);/);
  // No remote image is ever drawn: the only image source is the chosen file's object URL.
  assert.doesNotMatch(dialog, /crossOrigin|fetch\(|\/uploads\//);
});

test("(b) crop tool: touch + mouse drag (pointer capture, touch-none), keyboard on a focusable frame, Escape cancels, letterbox stops dragging", () => {
  const dialog = read(DIALOG);
  assert.match(dialog, /event\.currentTarget\.setPointerCapture\(event\.pointerId\);/);
  assert.match(dialog, /onPointerDown=\{onPointerDown\}\n\s+onPointerMove=\{onPointerMove\}\n\s+onPointerUp=\{endDrag\}\n\s+onPointerCancel=\{endDrag\}\n\s+onKeyDown=\{onFrameKey\}/);
  assert.match(dialog, /className=\{`relative mt-1\.5 aspect-\[12\/5\] w-full touch-none select-none overflow-hidden/);
  // aspect-ratio sizes the border box: a layout border would make the inner frame 4.03:1 and stretch the preview;
  // the outline is an outer ring (box-shadow), so the inner frame is exactly 4:1 (browser check 1b).
  const frameClass = /className=\{`relative mt-1\.5 aspect-\[12\/5\]([^`]*)`\}/.exec(dialog)?.[1] ?? "";
  assert.match(frameClass, / ring-1 ring-line /);
  assert.doesNotMatch(frameClass, /(^|\s)border(\s|-)/);
  assert.match(dialog, /tabIndex=\{0\}\n\s+role="group"\n\s+aria-label=\{TEXT\.frameLabel\}/);
  assert.match(dialog, /if \(!size \|\| letterbox\) return;\n\s+event\.currentTarget\.setPointerCapture/);
  assert.match(dialog, /const next = keyCrop\(size, crop, event\.key\);/);
  assert.match(dialog, /if \(event\.key === "Escape"\) \{ event\.preventDefault\(\); onCancel\(\); \}/);
  assert.match(dialog, /role="dialog" aria-modal="true" aria-labelledby=\{titleId\} aria-describedby=\{instructionId\}/);
  assert.match(dialog, /<input type="range" min=\{1\} max=\{MAX_ZOOM\} step=\{0\.01\} value=\{crop\.zoom\} disabled=\{!size \|\| letterbox\}/);
  // The preview uses the same numbers as the canvas.
  assert.match(dialog, /const placement = size \? previewPlacement\(size, crop, letterbox\) : null;/);
  assert.match(dialog, /className="pointer-events-none absolute max-w-none" style=\{\{ left: `\$\{placement\.left\}%`, top: `\$\{placement\.top\}%`, width: `\$\{placement\.width\}%`, height: `\$\{placement\.height\}%` \}\}/);
});

// ---------------------------------------------------------------- (c) seller panel and admin card

test("(c) seller panel: a banner opens the tool first (5 MB check kept); the result goes through the existing seller upload", () => {
  const seller = read(SELLER);
  assert.match(seller, /function pick\(file:File\|undefined,kind:"logo"\|"banner"\)\{if\(!file\)return;if\(kind!=="banner"\)\{void upload\(file,kind\);return\}if\(file\.size<1\|\|file\.size>5\*1024\*1024\)\{setError\("Şəkil faylı 5 MB-dan böyük olmamalıdır\."\);return\}setError\(""\);setCropFile\(file\)\}/);
  assert.match(seller, /onChange=\{e=>\{pick\(e\.target\.files\?\.\[0\],kind\);e\.currentTarget\.value=""\}\}/);
  assert.match(seller, /\{cropFile&&<BannerCropDialog file=\{cropFile\} onCancel=\{\(\)=>setCropFile\(null\)\} onError=\{text=>\{setCropFile\(null\);setError\(text\)\}\} onApply=\{banner=>\{setCropFile\(null\);void upload\(banner,"banner"\)\}\}\/>\}/);
  // The upload itself is unchanged (same route, same checks).
  const upload = (source: string) => source.slice(source.indexOf("async function upload("), source.indexOf("finally{setUploading(false)}}"));
  assert.equal(upload(seller), upload(atBase(SELLER)));
  assert.match(upload(seller), /fetch\(`\/api\/vendor\/\$\{store\.id\}\/assets`,\{method:"POST",body:form\}\)/);
  // Previews match the page: 4:1, no 3:1 box and no 96 px strip for the banner. STORE-COVER-1: now 2.4:1.
  assert.equal(seller.match(/aspect-\[12\/5\]/g)?.length, 3);
  assert.doesNotMatch(seller, /aspect-\[3\/1\]|relative h-24 overflow-hidden/);
  assert.match(seller, /<p className=\{vendorHint\}>JPEG, PNG və ya WebP · maksimum 5 MB<\/p><p className=\{vendorHint\}>\{BANNER_CROP_TEXT\.sizeHint\}<\/p>/);
});

test("(c) admin card: the same tool before the audited admin upload; E2 clean-up and save unchanged", () => {
  const admin = read(ADMIN);
  assert.match(admin, /if \(kind !== "banner"\) \{ void upload\(file, kind\); return; \}\n\s+if \(file\.size < 1 \|\| file\.size > MAX_IMAGE_BYTES\) \{ setResult\(\{ tone: "error", text: "Şəkil faylı 5 MB-dan böyük olmamalıdır\." \}\); return; \}\n\s+setResult\(null\);\n\s+setCropFile\(file\);/);
  assert.match(admin, /onChange=\{\(event\) => \{ pick\(event\.target\.files\?\.\[0\], kind\); event\.currentTarget\.value = ""; \}\}/);
  assert.match(admin, /\{cropFile && <BannerCropDialog file=\{cropFile\} onCancel=\{\(\) => setCropFile\(null\)\} onError=\{\(text\) => \{ setCropFile\(null\); setResult\(\{ tone: "error", text \}\); \}\} onApply=\{\(file\) => \{ setCropFile\(null\); void upload\(file, "banner"\); \}\}\/>\}/);
  const body = (source: string, from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  for (const [from, to] of [["async function upload(", "async function save()"], ["async function save()", "// STORE-BANNER-FIT-1"]] as const) {
    // CLICK-FEEDBACK-1: only the order at the end of save() changed (clean-up, wait for the fresh page, then the message).
    const message = '      setResult({ tone: "success", text: data.message || TEXT.saved });\n';
    const now = body(admin, from, to), before = body(atBase(ADMIN), from, from === "async function save()" ? "// Same upload button" : to)
      .replace(message, "").replace("      router.refresh();\n", `      await freshPage();\n${message}`);
    assert.equal(now, before, `${from} unchanged`);
  }
  assert.equal(admin.match(/aspect-\[12\/5\]/g)?.length, 2); // STORE-COVER-1: was 4:1
  assert.doesNotMatch(admin, /aspect-\[3\/1\]/);
  assert.match(admin, /<p className=\{hint\}>JPEG, PNG və ya WebP · maksimum 5 MB<\/p>\n\s+<p className=\{hint\}>\{BANNER_CROP_TEXT\.sizeHint\}<\/p>/);
});

// ---------------------------------------------------------------- (d) the public cover frame

test("(d) public cover: 3:1 on phones, 4:1 from 640 px, no fixed lg height; still object-cover and the same fallback", () => {
  const page = read(PAGE);
  // STORE-COVER-1: 16:10 on phones, 2.4:1 (at most 520 px high) from 640 px; the picture is StoreCoverImage now.
  assert.match(page, /<div data-store-cover="" className=\{`relative isolate w-full overflow-hidden rounded-card sm:rounded-feature \$\{store\.bannerUrl \? "aspect-\[16\/10\] sm:aspect-\[12\/5\] sm:max-h-\[520px\]" : "[^"]*"\}`\} style=\{\{ backgroundColor: colors\.accentSoft \}\}>/);
  assert.doesNotMatch(page, /lg:h-72|aspect-\[16\/7\]/);
  assert.match(page, /<StoreCoverImage src=\{store\.bannerUrl\} alt=\{`\$\{store\.name\} mağazasının örtük şəkli`\} phoneRules priority fallback=\{<CoverFallback/);
  // Nothing else in the header changed (only the frame classes and their comment). STORE-FRONT-1 redesigns the header
  // on purpose, so this scope check reads the file as this task merged it (2bb8984), not the working tree.
  const strip = (source: string) => source.replace(/ {4}\{\/\* Fixed aspect ratio:[\s\S]*?\*\/\}\n {4}<div className="relative isolate [^"]*"/, "FRAME");
  assert.equal(strip(git("show", `2bb8984:${PAGE}`).replace(/\r\n/g, "\n")), strip(atBase(PAGE)));
});

// ---------------------------------------------------------------- (e) texts

/** The ADMIN-3-TEXTS-1 scanner: quoted, template and JSX text with a space, an Azerbaijani letter or a Capitalised word. */
function visibleStrings(source: string): string[] {
  const out: string[] = [];
  for (const raw of source.split("\n")) {
    if (/^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(raw)) continue;
    const line = raw.replace(/\s\/\/\s.*$/, "");
    for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|`([^`]*)`|>([^<>{}]+)</g)) {
      const text = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (!text || !/[A-Za-zƏəĞğİıÖöÜüŞşÇç]/.test(text)) continue;
      if (/\s/.test(text) || /[əğıöüşçƏĞİÖÜŞÇ]|\\u0/.test(text) || /^[A-ZƏĞİÖÜŞÇ][a-zəğıöüşç]/.test(text)) out.push(text);
    }
  }
  return out;
}
const multisetDiff = (a: string[], b: string[]) => {
  const count = new Map<string, number>();
  for (const x of a) count.set(x, (count.get(x) ?? 0) - 1);
  for (const x of b) count.set(x, (count.get(x) ?? 0) + 1);
  return { removed: [...count].filter(([, n]) => n < 0).map(([x]) => x).sort(), added: [...count].filter(([, n]) => n > 0).map(([x]) => x).sort() };
};
/** Tailwind class lists (template expressions removed first) are not text a person reads. */
const isClassList = (text: string) => text.replace(/\$\{[^}]*\}/g, " ").trim().split(/\s+/).every((token) => /^[a-z0-9:\-[\]/.%()!_#,]+$/.test(token));
/** Keyboard key names compared in code, never shown. */
const KEY_NAMES = new Set(["Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

test("(e) texts B1-B10 exactly as approved", () => {
  assert.deepEqual(BANNER_CROP_TEXT, {
    sizeHint: "Ən yaxşı ölçü: 2400 × 1000 piksel.", // STORE-COVER-1 T1
    title: "Örtük şəklini yerləşdir",
    instruction: "Şəkli sürüşdürün və böyüdün. Çərçivədəki hissə mağaza səhifəsində görünəcək.",
    zoom: "Böyüt",
    phoneArea: "Telefonda görünən hissə",
    logoCorner: "Sol alt küncü loqo örtür.",
    letterbox: "Şəkli bütöv göstər",
    tooSmall: "Şəkil çox kiçikdir. Eni ən azı 800 piksel olan şəkil seçin.",
    blurry: "Seçilmiş hissə kiçikdir, şəkil bulanıq görünə bilər.",
    frameLabel: "Örtük şəklinin görünən hissəsi",
    // STORE-COVER-1 T2-T6 (owner-approved 2026-12-25)
    laptopPreview: "Kompüterdə belə görünəcək",
    safeZone: "Yazı və əsas hissə bu xəttin içində qalsın.",
    tooSmallCover: "Şəkil çox kiçikdir. Eni ən azı 1200 piksel olan şəkil seçin.",
    phonePreview: "Telefonda belə görünəcək",
    oldCover: "Bu örtük şəkli köhnə ölçüdədir. Daha yaxşı görünməsi üçün yenisini yükləyin.",
  });
  const dialog = read(DIALOG);
  for (const key of ["title", "instruction", "zoom", "phoneArea", "logoCorner", "letterbox", "blurry", "frameLabel"]) assert.ok(dialog.includes(`TEXT.${key}`), key);
  assert.ok(dialog.includes("TEXT.tooSmallCover")); // STORE-COVER-1 T4 (B8 stays for the home tool)
});

test("(e) no other new visible text: changed files add only reused words; new files only B1-B10, reused words and class lists", () => {
  const reused = ["Tətbiq et", "Ləğv et", "Şəkil faylı oxunmadı"];
  for (const word of reused) assert.ok(git("grep", "-l", "-F", word, BASE, "--", "app", "components", "lib").trim(), `${word} existed on main`);
  const approved = new Set<string>([...Object.values(BANNER_CROP_TEXT), ...reused]);
  const unexpected: string[] = [];
  for (const path of [DIALOG, "lib/banner-crop.ts", "lib/banner-crop-text.ts"]) {
    for (const text of visibleStrings(read(path))) if (!approved.has(text) && !isClassList(text) && !KEY_NAMES.has(text)) unexpected.push(`${path}: ${text}`);
  }
  assert.deepEqual(unexpected, []);
  // The card / panel / page: no visible string removed; added only the seller's existing 5 MB text in the admin pick()
  // (it already existed in the admin upload()) and class lists.
  for (const path of [SELLER, ADMIN, PAGE]) {
    // STORE-FRONT-1 redesigns the public header (PAGE) on purpose: read it as this task merged it (2bb8984).
    const now = path === PAGE ? git("show", `2bb8984:${PAGE}`).replace(/\r\n/g, "\n") : path === SELLER ? git("show", `e5f9bd9:${SELLER}`).replace(/\r\n/g, "\n") : read(path); // SELLER: DELIVERY-OUT-OF-PAYMENT-1 changed its delivery card later
    const diff = multisetDiff(visibleStrings(atBase(path)), visibleStrings(now));
    const added = diff.added.filter((text) => !isClassList(text) && text !== "Şəkil faylı 5 MB-dan böyük olmamalıdır.");
    const removed = diff.removed.filter((text) => !isClassList(text));
    assert.deepEqual({ path, added, removed }, { path, added: [], removed: [] });
  }
});

// ---------------------------------------------------------------- (f) scope

test("(f) scope: no server route, schema, migration or package change on this branch", () => {
  // Pinned to the branch's own last commit (4569342), so later branches (PRODUCT-LIFECYCLE-1) do not change the answer.
  const changed = git("diff", "--name-only", BASE, "4569342").split("\n").filter(Boolean);
  const allowed = new Set([SELLER, ADMIN, PAGE, DIALOG, "lib/banner-crop.ts", "lib/banner-crop-text.ts", "scripts/design-t7.test.ts", "scripts/seller-design-2.test.ts", "scripts/store-banner-fit-1.test.ts", "scripts/admin-store-branding-1.test.ts"]);
  for (const path of changed) assert.ok(allowed.has(path), `unexpected change: ${path}`);
  assert.ok(!changed.some((path) => /^app\/api\/|^prisma\/|^package(-lock)?\.json$|^lib\/storage\//.test(path)));
});
