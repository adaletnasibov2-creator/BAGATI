/**
 * SUBCATEGORY-ICONS-1 (owner decision 2026-12-24, option A): colourful category icons drawn in code.
 * Pure: no database, no network. Keeps the drawing file, the key list, the allowlist and the slug defaults in step.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  COLOUR_ICON_FAMILIES, COLOUR_ICON_KEYS, COLOUR_ICON_SPRITE, COLOUR_ICON_SPRITE_VERSION, colourIconHref, hasColourIcon, SUBCATEGORY_DEFAULT_ICONS,
} from "../lib/category-colour-icons";
import { CATEGORY_ICONS, effectiveIconKey, isCategoryIconKey } from "../lib/category-icons";
import { CATEGORY_SEED } from "../lib/category-seed";
import { isShippedSubcategoryPhotoPath, SHIPPED_SUBCATEGORY_PHOTO_PATHS, SUBCATEGORY_PHOTO_FAMILIES, SUBCATEGORY_PHOTO_SLUGS, subcategoryPhotoSrc } from "../lib/subcategory-photos";
import { isSafeHomepageImageUrl } from "../lib/site-content";
import { AdminCategoryPhotoPicker } from "../components/admin-category-photo-picker";
import { existsSync, readdirSync, statSync } from "node:fs";
import { CategoryGlyph, categoryVisual } from "../components/category-icon";

(globalThis as { React?: typeof React }).React = React;
const ROOT = join(__dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const SPRITE = read("public/images/category-icons/colour.svg");
const symbolIds = [...SPRITE.matchAll(/<symbol id="([^"]+)" viewBox="0 0 48 48">/g)].map((match) => match[1]);

test("the drawing file holds exactly the listed keys, once each, all on the 48 x 48 grid", () => {
  assert.deepEqual([...symbolIds].sort(), [...COLOUR_ICON_KEYS].sort());
  assert.equal(new Set(symbolIds).size, symbolIds.length, "no key drawn twice");
  assert.equal((SPRITE.match(/<symbol /g) ?? []).length, symbolIds.length, "every symbol uses the 48 x 48 grid");
  for (const key of COLOUR_ICON_KEYS) assert.ok(isCategoryIconKey(key), `${key} is an allowlisted key (the admin can save it)`);
});

test("the drawings are self-contained: no text, scripts, links, pictures or outside references", () => {
  const body = SPRITE.replace(/<!--[\s\S]*?-->/g, "");
  assert.doesNotMatch(body, /<(text|script|image|a|foreignObject|style)\b|href=|url\(|on[a-z]+=/i);
  // The site's selected chip is teal: no drawing uses the brand teal (or its dark shade).
  assert.doesNotMatch(body, /#12877a|#0b5e55|#0f6b5f/i);
});

test("the sprite URL is a cached /images/ file with a version, and the href points into it", () => {
  assert.equal(COLOUR_ICON_SPRITE, `/images/category-icons/colour.svg?v=${COLOUR_ICON_SPRITE_VERSION}`);
  assert.equal(colourIconHref("Watch"), `${COLOUR_ICON_SPRITE}#Watch`);
  assert.equal([hasColourIcon("Watch"), hasColourIcon("Car"), hasColourIcon(null), hasColourIcon("toString")].join(), "true,false,false,false");
});

test("slug defaults: every listed slug is a seeded subcategory and points at a drawn key", () => {
  const children = new Map(CATEGORY_SEED.flatMap((top) => top.children.map((child) => [child.slug, top.name] as const)));
  for (const [slug, key] of Object.entries(SUBCATEGORY_DEFAULT_ICONS)) {
    assert.ok(children.has(slug), `${slug} is a seeded subcategory`);
    assert.ok(hasColourIcon(key), `${slug} -> ${key} is drawn`);
  }
  // Each reviewed family is complete: every subcategory of it has its own default.
  for (const family of Object.keys(COLOUR_ICON_FAMILIES)) {
    const top = CATEGORY_SEED.find((candidate) => candidate.name === family);
    assert.ok(top, family);
    for (const child of top.children) assert.ok(SUBCATEGORY_DEFAULT_ICONS[child.slug], `${family}: ${child.name} has a default`);
  }
});

test("which icon shows: the admin's choice, then the slug default, then the parent's (as before)", () => {
  assert.equal(effectiveIconKey({ iconKey: "Gift", slug: "saatlar" }, { iconKey: "Watch" }), "Gift", "the admin's choice wins");
  assert.equal(effectiveIconKey({ iconKey: null, slug: "cantalar" }, { iconKey: "Watch" }), "Handbag");
  assert.equal(effectiveIconKey({ iconKey: "bogus", slug: "papaq-ve-serf" }, { iconKey: "Watch" }), "Hat");
  assert.equal(effectiveIconKey({ iconKey: null, slug: "not-seeded" }, { iconKey: "PawPrint" }), "PawPrint");
  assert.equal(effectiveIconKey({ iconKey: null, slug: "toString" }, { iconKey: "PawPrint" }), "PawPrint");
  // Top-levels keep their photos; the slug map never touches them.
  assert.deepEqual(categoryVisual({ name: "Aksesuarlar", slug: "aksesuarlar", iconKey: "Watch" }), { kind: "photo", photo: "accessories" });
});

test("rendering: a drawn key is a colour <use> of the sprite; an undrawn key keeps its lucide line icon", () => {
  // A subcategory without a picture (not seeded) whose admin chose a drawn key.
  const drawn = renderToStaticMarkup(React.createElement(CategoryGlyph, { category: { name: "Çanta", slug: "not-seeded", iconKey: "Handbag", parentId: "p", parentIconKey: "Watch" }, size: 14, className: "text-primary" }));
  assert.match(drawn, /<svg aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 48 48" data-colour-icon="Handbag"[^>]*><use href="\/images\/category-icons\/colour\.svg\?v=\d+#Handbag"><\/use><\/svg>/);
  const line = renderToStaticMarkup(React.createElement(CategoryGlyph, { category: { name: "Pişik", slug: "pisik", parentId: "p", parentIconKey: "PawPrint" }, size: 18 }));
  assert.match(line, /lucide/);
  assert.doesNotMatch(line, /<use /);
});

test("the admin chooser shows the same drawing as the site, and the colour-only keys have search words", () => {
  const picker = read("components/admin-category-icon-picker.tsx");
  assert.match(picker, /\{hasColourIcon\(key\) \? <ColourCategoryIcon iconKey=\{key\} size=\{24\} \/> : <Icon /);
  assert.deepEqual([CATEGORY_ICONS.Handbag.label, CATEGORY_ICONS.Hat.label], ["Qadın çantası", "Papaq şərf"]);
});

// ------------------------------------------------------------------------------------------- option C: pictures

test("pictures: every listed slug is a seeded subcategory with a small 320 x 320 WebP file; reviewed families are complete", () => {
  const children = new Set(CATEGORY_SEED.flatMap((top) => top.children.map((child) => child.slug)));
  for (const slug of SUBCATEGORY_PHOTO_SLUGS) {
    assert.ok(children.has(slug), `${slug} is a seeded subcategory`);
    const path = join(ROOT, "public", "images", "subcategories", `${slug}.webp`);
    assert.ok(existsSync(path), `${slug}.webp exists`);
    const bytes = readFileSync(path);
    assert.equal(bytes.subarray(0, 4).toString("latin1") + bytes.subarray(8, 12).toString("latin1"), "RIFFWEBP", `${slug}: a WebP file`);
    assert.ok(statSync(path).size < 40_000, `${slug}: small (${statSync(path).size} bytes)`);
  }
  for (const [family, slugs] of Object.entries(SUBCATEGORY_PHOTO_FAMILIES)) {
    const top = CATEGORY_SEED.find((candidate) => candidate.name === family);
    assert.ok(top, family);
    assert.deepEqual([...slugs].sort(), top.children.map((child) => child.slug).sort(), `${family}: every subcategory has a picture`);
  }
  assert.match(read("public/images/subcategories/README.md"), /Higgsfield/);
});

test("which picture shows: the admin's upload, then the shipped picture, then the colour icon, then the line icon", () => {
  assert.equal(subcategoryPhotoSrc("saatlar"), "/images/subcategories/saatlar.webp", "a plain address: no query string (next/image local pictures)");
  assert.equal([subcategoryPhotoSrc("aksesuarlar"), subcategoryPhotoSrc("toString"), subcategoryPhotoSrc(null)].join(), ",,", "top-levels and unknown slugs have none");
  const child = { name: "Saatlar", slug: "saatlar", parentId: "p", parentIconKey: "Watch" };
  assert.deepEqual(categoryVisual(child), { kind: "upload", src: subcategoryPhotoSrc("saatlar") });
  assert.deepEqual(categoryVisual({ ...child, imageUrl: "/uploads/homepage/x.webp" }), { kind: "upload", src: "/uploads/homepage/x.webp" }, "the admin's upload wins");
  assert.deepEqual(categoryVisual({ ...child, slug: "not-seeded", iconKey: "Gem" }), { kind: "icon", iconKey: "Gem" }, "no picture: the colour icon");
  // Small places: a round photo, at least 20 px.
  const glyph = renderToStaticMarkup(React.createElement(CategoryGlyph, { category: child, size: 14 }));
  for (const part of [/^<img /, /alt=""/, /aria-hidden="true"/, /width="20" height="20"/, /data-category-photo=""/, /loading="lazy"/, /class="shrink-0 rounded-full object-cover/]) assert.match(glyph, part);
  assert.match(glyph, /src="\/images\/subcategories\/saatlar\.webp"/);
  assert.match(renderToStaticMarkup(React.createElement(CategoryGlyph, { category: child, size: 20 })), /width="28" height="28"/);
});

test("the admin list shows a subcategory as the same tile as a main category (picture, else icon)", () => {
  const manager = read("components/admin-category-manager.tsx");
  assert.match(manager, /\{parent \? \(\s*\/\/ SUBCATEGORY-ICONS-1[^\n]*\n\s*<CategoryIcon category=\{\{ \.\.\.category, parentIconKey: parent\.iconKey \}\} size="small" \/>/);
});

// ------------------------------------------------------------------------------------- "Hazır şəkillər" (admin)

test("ready pictures: the accepted paths are exactly the real files of the folder", () => {
  const files = readdirSync(join(ROOT, "public", "images", "subcategories")).filter((name) => name.endsWith(".webp")).sort();
  assert.deepEqual([...SHIPPED_SUBCATEGORY_PHOTO_PATHS].sort(), files.map((name) => `/images/subcategories/${name}`));
  for (const path of SHIPPED_SUBCATEGORY_PHOTO_PATHS) assert.equal(isShippedSubcategoryPhotoPath(path), true, path);
});

test("ready pictures: path tricks are refused by the new rule AND by the old upload rule", () => {
  const tricks = [
    "/images/subcategories/../categories/home.webp", "/images/subcategories/..%2fcategories%2fhome.webp",
    "/images/subcategories/%2e%2e/categories/home.webp", "/images/subcategories/%2E%2E%2Fsaatlar.webp",
    "/images/subcategories/..\\saatlar.webp", "\\images\\subcategories\\saatlar.webp", "/images\\subcategories/saatlar.webp",
    "/images/subcategories/saatlar.webp?v=1", "/images/subcategories/saatlar.webp#x", "/images/subcategories/saatlar.webp/",
    "/images/subcategories/saatlar.WEBP", "/images/subcategories/saatlar.png", "/images/subcategories/./saatlar.webp",
    "//images/subcategories/saatlar.webp", "/images//subcategories/saatlar.webp", " /images/subcategories/saatlar.webp",
    "/images/subcategories/saatlar.webp ", "/images/subcategories/saatlar.webp\u0000", "/images/subcategories/not-a-file.webp",
    "/images/subcategories/", "/images/categories/home.webp", "/uploads/vendors/x/saatlar.webp", "images/subcategories/saatlar.webp",
    "/IMAGES/subcategories/saatlar.webp", "file:///images/subcategories/saatlar.webp", "javascript:alert(1)",
    "/images/subcategories/saatlar%2ewebp", "/images/subcategories/%73aatlar.webp",
  ];
  for (const value of tricks) {
    assert.equal(isShippedSubcategoryPhotoPath(value), false, `new rule refuses ${JSON.stringify(value)}`);
    assert.equal(isSafeHomepageImageUrl(value), false, `old rule refuses ${JSON.stringify(value)}`);
  }
  // Other hosts never match the new rule (https addresses keep the old, unchanged https rule).
  for (const value of ["https://evil.example/images/subcategories/saatlar.webp", "http://shopbagati.com/images/subcategories/saatlar.webp", "https://shopbagati.com/images/subcategories/saatlar.webp"]) {
    assert.equal(isShippedSubcategoryPhotoPath(value), false, value);
  }
  for (const value of [null, undefined, 42, {}, ["/images/subcategories/saatlar.webp"]]) assert.equal(isShippedSubcategoryPhotoPath(value), false, String(value));
});

test("ready pictures: the server checks the exact list before the old rule; a stored path loads as it is", () => {
  const service = read("lib/admin-category-service.ts");
  assert.match(service, /if \(value === null \|\| value === ""\) return null;\r?\n\s*\/\/ SUBCATEGORY-ICONS-1[^\r\n]*\r?\n\s*if \(isShippedSubcategoryPhotoPath\(value\)\) return value;\r?\n\s*if \(!isSafeHomepageImageUrl\(value\)\)/);
  assert.deepEqual(categoryVisual({ name: "X", slug: "x", parentId: "p", imageUrl: "/images/subcategories/gozlukler.webp" }), { kind: "upload", src: "/images/subcategories/gozlukler.webp" });
  // No query string anywhere a subcategory picture is loaded through next/image.
  for (const path of ["lib/subcategory-photos.ts", "components/admin-category-photo-picker.tsx"]) assert.doesNotMatch(read(path), /\.webp\?|\?v=/, path);
});

test("ready pictures: the dialog grid has the one approved heading, a button per picture, and clicking selects or clears", () => {
  const markup = renderToStaticMarkup(React.createElement(AdminCategoryPhotoPicker, { value: "/images/subcategories/saatlar.webp", onChange: () => undefined }));
  assert.equal((markup.match(/<button /g) ?? []).length, SHIPPED_SUBCATEGORY_PHOTO_PATHS.length);
  assert.match(markup, /<p class="text-sm">Hazır şəkillər<\/p>/);
  assert.match(markup, /aria-pressed="true" aria-label="Saatlar"/);
  assert.equal((markup.match(/aria-pressed="true"/g) ?? []).length, 1);
  const source = read("components/admin-category-photo-picker.tsx");
  assert.match(source, /onClick=\{\(\) => onChange\(selected \? "" : path\)\}/);
  assert.match(read("components/admin-category-manager.tsx"), /<div className="grid grid-cols-\[minmax\(0,1fr\)\] content-start gap-3 rounded-control border border-line p-3">/, "the 220 px card lets its content shrink");
  assert.match(read("components/admin-category-manager.tsx"), /<AdminCategoryPhotoPicker value=\{imageUrl\} onChange=\{setImageUrl\} \/>\r?\n\s*<label className="grid gap-1 text-sm">Şəkil \(istəyə bağlı\)/);
});
