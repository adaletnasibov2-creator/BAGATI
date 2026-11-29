/**
 * PILOT-READY-1 (item 1): one-off generator for the web app icons. NOT part of the runtime: run it by hand after the
 * logo changes, then commit the PNG/ICO files it writes.
 *
 *   node scripts/generate-pwa-icons.mjs
 *
 * Source: public/bagati-mark.svg (the header logo mark; app/icon.svg is the same file). Every icon is rendered from
 * the vector once at 2048 px (never from a small bitmap), trimmed to the painted shape, scaled down, centred, aspect
 * ratio kept:
 *   public/images/pwa/icon-192.png            192x192, transparent, mark 84 % of the height ("any")
 *   public/images/pwa/icon-512.png            512x512, transparent, mark 84 % of the height ("any")
 *   public/images/pwa/icon-maskable-512.png   512x512, page colour, mark 62 % of the height: every corner of the
 *                                             mark's box lies inside the 80 % safe circle, so no launcher mask clips it
 *   public/images/pwa/apple-touch-icon.png    180x180, page colour (iOS shows transparency as black), mark 68 %
 *   public/images/pwa/favicon-32.png          32x32 transparent;  favicon-16.png 16x16 transparent
 *   public/favicon.ico                        16 + 32 + 48 px PNG entries (browsers ask for /favicon.ico by default)
 * The 1200x630 share image already exists (public/images/share/bagati-share-1200x630.png, LAUNCH-TECH-1).
 *
 * Colours = lib/pwa.ts (PWA_BACKGROUND_COLOR is --bagati-page in app/globals.css); scripts/pilot-ready-1-pwa.test.ts
 * checks that the three places agree.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = resolve(root, "public/bagati-mark.svg");
const OUT_DIR = resolve(root, "public/images/pwa");
/** --bagati-page (app/globals.css): the site's page background, also the manifest background_color. */
export const BACKGROUND = "#f7f8f6";
/** The SVG's own box (viewBox 0 0 520 720). */
const MARK_W = 520, MARK_H = 720;

const svg = readFileSync(SOURCE);

/**
 * The mark's visible shape, rendered once from the vector at 2048 px height and trimmed to its painted pixels (the
 * SVG box has empty space at the sides, so centring the box would push the mark off centre).
 */
const RENDER_HEIGHT = 2048;
const trimmed = await sharp(svg, { density: (72 * RENDER_HEIGHT) / MARK_H }).trim({ threshold: 0 }).png().toBuffer({ resolveWithObject: true });

/** The trimmed mark scaled down (Lanczos, i.e. supersampled from the vector render) to `height` px. */
async function markAt(height) {
  return sharp(trimmed.data).resize({ height, fit: "inside", kernel: "lanczos3" }).png().toBuffer({ resolveWithObject: true });
}

/** A square icon: the mark centred at `fraction` of the height on a transparent or solid background. */
async function icon(size, fraction, background) {
  const markHeight = Math.round(size * fraction);
  const { data, info } = await markAt(markHeight);
  const left = Math.round((size - info.width) / 2), top = Math.round((size - info.height) / 2);
  return sharp({ create: { width: size, height: size, channels: 4, background: background ?? { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: data, left, top }])
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}

/** ICO container with PNG-compressed entries (supported by every current browser). */
function ico(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(entries.length, 4);
  const directory = Buffer.alloc(16 * entries.length);
  let offset = 6 + directory.length;
  entries.forEach(({ size, png }, index) => {
    const at = index * 16;
    directory.writeUInt8(size >= 256 ? 0 : size, at); directory.writeUInt8(size >= 256 ? 0 : size, at + 1);
    directory.writeUInt8(0, at + 2); directory.writeUInt8(0, at + 3);
    directory.writeUInt16LE(1, at + 4); directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(png.length, at + 8); directory.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, directory, ...entries.map((entry) => entry.png)]);
}

mkdirSync(OUT_DIR, { recursive: true });
const outputs = {
  "icon-192.png": await icon(192, 0.84),
  "icon-512.png": await icon(512, 0.84),
  "icon-maskable-512.png": await icon(512, 0.62, BACKGROUND),
  "apple-touch-icon.png": await icon(180, 0.68, BACKGROUND),
  "favicon-32.png": await icon(32, 0.94),
  "favicon-16.png": await icon(16, 1),
};
for (const [name, png] of Object.entries(outputs)) writeFileSync(resolve(OUT_DIR, name), png);
writeFileSync(resolve(root, "public/favicon.ico"), ico([
  { size: 16, png: outputs["favicon-16.png"] },
  { size: 32, png: outputs["favicon-32.png"] },
  { size: 48, png: await icon(48, 0.92) },
]));
console.log(`trimmed mark ${trimmed.info.width}x${trimmed.info.height}; wrote ${Object.keys(outputs).length} PNG files to public/images/pwa and public/favicon.ico (mark ${MARK_W}x${MARK_H})`);
