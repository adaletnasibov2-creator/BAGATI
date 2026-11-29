/**
 * PILOT-READY-1 item 1: web app manifest, theme colour and the icon set generated from the existing logo mark.
 * No service worker, no push, no new text (only the brand name).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import sharp from "sharp";
import manifest from "../app/manifest";
import { rootMetadata } from "../lib/seo";
import { APPLE_TOUCH_ICON, DEFAULT_TAB_ICONS, PWA_BACKGROUND_COLOR, PWA_MANIFEST_ICONS, PWA_THEME_COLOR, webAppManifest } from "../lib/pwa";
import { isStaticAssetPath, STATIC_ASSET_CACHE_CONTROL } from "../lib/static-asset-paths";
import { addedVisibleStrings, itemFiles, read, root } from "./pilot-ready-1-helpers";

const file = (path: string) => readFileSync(resolve(root, path));

test("manifest: name BAGATI, start /, standalone, az, design-system colours, three icons; same object as app/manifest.ts", () => {
  assert.deepEqual(webAppManifest(), {
    id: "/",
    name: "BAGATI",
    short_name: "BAGATI",
    start_url: "/",
    scope: "/",
    display: "standalone",
    lang: "az",
    dir: "ltr",
    theme_color: "#174746",
    background_color: "#f7f8f6",
    icons: [
      { src: "/images/pwa/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/images/pwa/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/images/pwa/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  });
  assert.deepEqual(manifest(), webAppManifest());
  assert.ok(!("description" in webAppManifest()), "no tagline: the site has no fixed one");
  // The colours are the design-system tokens, and the generator paints the same background.
  const css = read("app/globals.css");
  assert.match(css, new RegExp(`--bagati-primary: ${PWA_THEME_COLOR};`));
  assert.match(css, new RegExp(`--bagati-page: ${PWA_BACKGROUND_COLOR};`));
  assert.match(read("scripts/generate-pwa-icons.mjs"), new RegExp(`export const BACKGROUND = "${PWA_BACKGROUND_COLOR}";`));
});

test("head: theme-color via the viewport export, SVG + PNG tab icons, Apple touch icon; an admin logo still wins for the tab", () => {
  assert.match(read("app/layout.tsx"), /export const viewport: Viewport = \{ themeColor: PWA_THEME_COLOR \};/);
  const icons = rootMetadata({ siteName: "BAGATI", logoUrl: null, description: "", ogTitle: null, ogDescription: null }).icons as Record<string, unknown>;
  assert.deepEqual(icons.icon, DEFAULT_TAB_ICONS.map((icon) => ({ ...icon })));
  assert.equal((icons.icon as { url: string }[])[0].url, "/icon.svg", "the SVG stays first");
  assert.deepEqual(icons.apple, [{ url: APPLE_TOUCH_ICON, sizes: "180x180", type: "image/png" }]);
  const withLogo = rootMetadata({ siteName: "BAGATI", logoUrl: "/uploads/vendors/admin-home/logo.png", description: "", ogTitle: null, ogDescription: null }).icons as Record<string, unknown>;
  assert.equal(withLogo.icon, "/uploads/vendors/admin-home/logo.png");
  assert.equal(withLogo.shortcut, "/uploads/vendors/admin-home/logo.png");
});

async function pixels(path: string) {
  const { data, info } = await sharp(file(path)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => { const i = (y * info.width + x) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; };
  return { info, at };
}
const hex = (rgba: number[]) => `#${rgba.slice(0, 3).map((value) => value.toString(16).padStart(2, "0")).join("")}`;

test("icon files: exact sizes, PNG RGBA; 'any' icons transparent around the mark; maskable and Apple icons on the page colour", async () => {
  const expected: Record<string, number> = {
    "public/images/pwa/icon-192.png": 192, "public/images/pwa/icon-512.png": 512, "public/images/pwa/icon-maskable-512.png": 512,
    "public/images/pwa/apple-touch-icon.png": 180, "public/images/pwa/favicon-32.png": 32, "public/images/pwa/favicon-16.png": 16,
  };
  for (const [path, size] of Object.entries(expected)) {
    const meta = await sharp(file(path)).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.channels], ["png", size, size, 4], path);
  }
  for (const path of ["public/images/pwa/icon-192.png", "public/images/pwa/icon-512.png"]) {
    const { at } = await pixels(path);
    assert.equal(at(0, 0)[3], 0, `${path}: transparent corner`);
  }
  for (const path of ["public/images/pwa/icon-maskable-512.png", "public/images/pwa/apple-touch-icon.png"]) {
    const { info, at } = await pixels(path);
    for (const [x, y] of [[0, 0], [info.width - 1, 0], [0, info.height - 1], [info.width - 1, info.height - 1]]) {
      assert.equal(at(x, y)[3], 255, `${path}: opaque (iOS paints transparency black)`);
      assert.equal(hex(at(x, y)), PWA_BACKGROUND_COLOR, `${path}: page colour`);
    }
  }
  for (const icon of [...PWA_MANIFEST_ICONS.map((entry) => entry.src), APPLE_TOUCH_ICON, ...DEFAULT_TAB_ICONS.map((entry) => entry.url)]) {
    assert.ok(file(icon === "/icon.svg" ? "app/icon.svg" : `public${icon}`).length > 0, icon);
  }
});

test("icon geometry: the mark is centred (not stretched), and the maskable mark stays inside the 80 % safe circle", async () => {
  const bbox = async (path: string, isMark: (rgba: number[]) => boolean) => {
    const { info, at } = await pixels(path);
    let minX = info.width, minY = info.height, maxX = -1, maxY = -1;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (isMark(at(x, y))) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    return { minX, minY, maxX, maxY, size: info.width, at };
  };
  const any = await bbox("public/images/pwa/icon-512.png", (rgba) => rgba[3] > 8);
  assert.ok(Math.abs((any.minX + any.maxX) / 2 - 255.5) <= 2 && Math.abs((any.minY + any.maxY) / 2 - 255.5) <= 2, `centred: ${JSON.stringify(any)}`);
  // 520x720 SVG box, painted shape about 0.73 wide per 1 high: a stretched render would change this ratio.
  const ratio = (any.maxX - any.minX + 1) / (any.maxY - any.minY + 1);
  assert.ok(ratio > 0.68 && ratio < 0.78, `aspect kept: ${ratio}`);
  const background = PWA_BACKGROUND_COLOR.match(/[0-9a-f]{2}/g)!.map((value) => parseInt(value, 16));
  const differs = (rgba: number[]) => rgba.slice(0, 3).some((value, index) => Math.abs(value - background[index]) > 6);
  const mask = await bbox("public/images/pwa/icon-maskable-512.png", differs);
  const radius = 0.4 * mask.size, centre = (mask.size - 1) / 2;
  for (let y = mask.minY; y <= mask.maxY; y++) for (let x = mask.minX; x <= mask.maxX; x++) {
    if (differs(mask.at(x, y))) assert.ok(Math.hypot(x - centre, y - centre) <= radius, `pixel ${x},${y} outside the safe zone`);
  }
});

test("favicon.ico: an ICO container with 16, 32 and 48 px PNG entries", async () => {
  const ico = file("public/favicon.ico");
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 3]);
  const sizes: number[] = [];
  for (let index = 0; index < 3; index++) {
    const at = 6 + index * 16;
    const length = ico.readUInt32LE(at + 8), offset = ico.readUInt32LE(at + 12);
    const png = ico.subarray(offset, offset + length);
    assert.equal(png.subarray(1, 4).toString("latin1"), "PNG");
    const meta = await sharp(png).metadata();
    assert.equal(meta.width, ico.readUInt8(at));
    sizes.push(meta.width!);
  }
  assert.deepEqual(sizes, [16, 32, 48]);
});

test("serving: manifest, favicon and icons are static paths (no middleware, no private header); 1-day app cache, no host rules", async () => {
  for (const path of ["/manifest.webmanifest", "/favicon.ico", "/images/pwa/icon-512.png", "/images/pwa/apple-touch-icon.png"]) assert.ok(isStaticAssetPath(path), path);
  const { config } = await import("../middleware");
  const matcher = new RegExp(`^${config.matcher[0]}$`);
  for (const path of ["/manifest.webmanifest", "/favicon.ico", "/images/pwa/icon-192.png"]) assert.equal(matcher.test(path), false, path);
  const { default: nextConfig } = await import("../next.config");
  const rules = await nextConfig.headers!();
  for (const source of ["/favicon.ico", "/images/:path*"]) {
    const headers = rules.find((rule) => rule.source === source)?.headers ?? [];
    assert.equal(headers.find((h) => h.key === "Cache-Control")?.value, STATIC_ASSET_CACHE_CONTROL, source);
    assert.ok(headers.some((h) => h.key === "X-Content-Type-Options"), `${source}: security headers kept`);
  }
  // Not shipped: the generator is a one-off script, imported by nothing in the app.
  for (const path of ["app/manifest.ts", "app/layout.tsx", "lib/pwa.ts", "lib/seo.ts", "next.config.ts"]) assert.doesNotMatch(read(path), /^import [^;]*(generate-pwa-icons|"sharp")/m, path);
  assert.doesNotMatch(read("lib/pwa.ts"), /serviceWorker|PushManager|Notification\./, "no service worker, no push");
});

const FILES = [
  "app/layout.tsx", "app/manifest.ts", "lib/pwa.ts", "lib/seo.ts", "next.config.ts",
  "public/favicon.ico", "public/images/pwa/apple-touch-icon.png", "public/images/pwa/favicon-16.png", "public/images/pwa/favicon-32.png",
  "public/images/pwa/icon-192.png", "public/images/pwa/icon-512.png", "public/images/pwa/icon-maskable-512.png",
  "scripts/generate-pwa-icons.mjs", "scripts/pilot-ready-1-helpers.ts", "scripts/pilot-ready-1-pwa.test.ts", "scripts/seo-settings.test.ts",
];

test("scope and texts: exact files; no new visible text in shipped code (the manifest strings are only the brand name, test 1)", () => {
  assert.deepEqual(itemFiles("pwa"), [...FILES].sort());
  assert.deepEqual(addedVisibleStrings("pwa", ["app/layout.tsx", "app/manifest.ts", "lib/pwa.ts", "lib/seo.ts", "next.config.ts"]), ["next.config.ts: Cache-Control"], "an HTTP header name, not visible text");
});
