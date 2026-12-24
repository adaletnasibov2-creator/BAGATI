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
  const drawn = renderToStaticMarkup(React.createElement(CategoryGlyph, { category: { name: "Çantalar", slug: "cantalar", parentId: "p", parentIconKey: "Watch" }, size: 14, className: "text-primary" }));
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
