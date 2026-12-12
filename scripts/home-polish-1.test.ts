/**
 * HOME-POLISH-1: one icon system for the header, the footer and the home page (lucide, one stroke width, sizes 16/20/24),
 * 44 px targets and no new text. Presentation only: data, routes and cache rules are pinned by their own tests.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");

const HEADER_FILES = ["components/header.tsx", "components/header-actions.tsx", "components/header-icons.tsx", "components/customer-account-menu.tsx", "components/mobile-bottom-nav.tsx", "components/search-form.tsx", "components/city-selector.tsx", "components/announcement-bar-client.tsx", "components/favorite-toggle.tsx", "components/quick-add-to-cart.tsx"];
const MENU_FILES = ["components/mobile-menu.tsx", "components/category-mega-menu.tsx"];
const SCOPE = [...HEADER_FILES, ...MENU_FILES];

test("icon scale: every fixed icon size in the scope is 16, 20 or 24 px and no file sets its own stroke width", () => {
  for (const path of SCOPE) {
    const source = read(path);
    for (const [, size] of source.matchAll(/\bsize=\{(\d+)\}/g)) assert.ok(["16", "20", "24"].includes(size), `${path}: icon size ${size}`);
    assert.doesNotMatch(source, /strokeWidth/, path);
  }
});

test("one stroke width: a single public-site rule, which cannot reach admin or the seller panel", () => {
  const css = read("app/globals.css");
  assert.match(css, /body:has\(> \.bagati-public\) \.lucide,\n\.bagati-public \.lucide \{\n  stroke-width: 1\.75;\n\}/);
  assert.equal(css.match(/stroke-width/g)?.length, 1);
});

test("menus: brand tokens only, every link and button at least 44 px high", () => {
  for (const path of MENU_FILES) {
    const source = read(path);
    assert.doesNotMatch(source, /\[#[0-9A-Fa-f]{6}\]|text-bagati-|bg-bagati-|border-bagati-/, path);
    assert.doesNotMatch(source, /min-h-10|\bh-10\b|\bh-9\b/, path);
  }
  assert.match(read("components/mobile-menu.tsx"), /const pill = `inline-flex min-h-11 /);
  assert.match(read("components/mobile-menu.tsx"), /\["\/vendor\/apply", "Satıcı ol", BriefcaseBusiness\]/, "same icon as the top bar link");
  assert.match(read("components/header.tsx"), /<BriefcaseBusiness [^>]*\/>Satıcı ol<\/Link>/);
});

test("header: one magnifier per search field, token colours in the city menu, 44 px announcement button", () => {
  assert.equal(read("components/search-form.tsx").match(/<Search /g)?.length, 1);
  assert.doesNotMatch(read("components/city-selector.tsx"), /\[#[0-9A-Fa-f]{6}\]/);
  assert.match(read("components/announcement-bar-client.tsx"), /aria-label="Elanı bağla" className="-mr-3 grid h-11 w-11 /);
});
