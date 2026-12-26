/**
 * Design T4: header, footer, bottom nav and the public focus ring. Source checks (same style as the other
 * markup tests) plus a render of the footer.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CustomerFooter } from "../components/customer-footer";

(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");

test("focus ring: green on the public site, gold kept for admin/seller panel and on dark public surfaces", () => {
  const css = read("app/globals.css");
  const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
  assert.match(root, /--bagati-focus-outline: var\(--bagati-gold\);/, "default (admin, seller panel) stays gold");
  const scope = css.slice(css.indexOf("body:has(> .bagati-public),"), css.indexOf("}", css.indexOf("body:has(> .bagati-public),")));
  assert.match(scope, /--bagati-focus-outline: var\(--bagati-primary\);/, "public scope is green");
  assert.match(css, /\.bagati-on-dark \{\s*--bagati-focus-outline: var\(--bagati-gold\);/);
  assert.match(css, /\.bagati-focus-current \{\s*--bagati-focus-outline: currentColor;/);
  assert.match(css, /:focus-visible \{\s*outline: 3px solid var\(--bagati-focus-outline\);/);
  // DESIGN-PRO-1: the green header uses its yellow accent for both focus colours; its white menus and search go back to green.
  assert.match(css, /\.bagati-on-head \{\s*--bagati-focus-outline: var\(--bagati-head-accent\);\s*--bagati-focus-ring: var\(--bagati-head-accent\);/);
  assert.match(css, /\.bagati-on-light \{\s*--bagati-focus-outline: var\(--bagati-primary\);\s*--bagati-focus-ring: var\(--bagati-primary\);/);
  // DESIGN-POLISH-2B: the green is the header's ::before layer.
  assert.match(read("components/sticky-header.tsx"), /className="bagati-sticky-header bagati-on-head text-white"/);
  assert.match(css, /\.bagati-sticky-header::before \{[^}]*background: var\(--bagati-head\);/);
  for (const path of ["components/category-mega-menu.tsx", "components/customer-account-menu.tsx", "components/search-form.tsx"]) assert.match(read(path), /bagati-on-light /, path);
  // Every other dark public surface with focusable content opts back into gold (or the text colour).
  assert.match(read("components/customer-footer.tsx"), /<footer className="bagati-on-dark /);
  assert.match(read("app/(customer)/(home)/page.tsx"), /className="bagati-on-dark relative isolate overflow-hidden rounded-feature bg-primary /);
  assert.match(read("components/announcement-bar-client.tsx"), /className=\{`bagati-focus-current \$\{ANNOUNCEMENT_TONE_CLASSES\[bar\.tone\]\}/);
});

// DESIGN-PRO-1 (owner decision 2026-12-19): no top line on phones; from 1024 px its sentence and links are in the section row.
test("service links: a 44 px top line only at 768-1023 px, in the section row from 1024 px, not on phones", () => {
  const header = read("components/header.tsx");
  assert.match(header, /<div className="hidden border-b border-white\/15 md:block lg:hidden">\s*<div className="container flex h-11 items-center justify-between gap-3 overflow-hidden text-sm">/);
  assert.match(header, /<div data-header-services="" className="ml-auto hidden min-w-0 items-center gap-4 text-xs lg:flex">/);
  assert.equal(header.match(/<ServiceLinks \/>/g)?.length, 2);
  assert.equal(header.match(/Sevdiyin mağazalar və məhsullar bir məkanda\./g)?.length, 2, "the sentence stays");
  assert.match(header, /const serviceLink = "inline-flex h-11 min-w-11 items-center [^"]*whitespace-nowrap/);
  for (const [href, label] of [["/delivery-returns", "Çatdırılma"], ["/help", "Kömək"], ["/vendor/apply", "Satıcı ol"]]) {
    assert.match(header, new RegExp(`<Link href="${href}" className=\\{serviceLink\\}><[A-Z]\\w+ aria-hidden="true" size=\\{16\\} [^>]*/>${label}</Link>`), label);
  }
  // Phones: "Satıcı ol" is in the menu and in the footer; the other two are in the footer.
  assert.match(read("components/mobile-menu.tsx"), /\["\/vendor\/apply", "Satıcı ol", BriefcaseBusiness\]/);
  const footer = read("components/customer-footer.tsx");
  for (const href of ["/vendor/apply", "/help", "/delivery-returns"]) assert.ok(footer.includes(`["${href}", `), href);
});

test("header: 44 px targets for icons, nav links and the search button; tokens instead of hex colours", () => {
  const header = read("components/header.tsx");
  // DESIGN-POLISH-1: favourites and cart live in components/header-actions.tsx (44 px round targets, 24 px icons,
  // real-data badges); the section links are HeaderNavLink (44 px pill, current-page underline).
  const actions = read("components/header-actions.tsx");
  assert.match(header, /<HeaderFavoritesLink \/>\s*<HeaderCartLink initialCount=\{cartCount\} \/>/, "favourites and cart");
  // One link per item (icon + label), min 44 px (DESIGN-PRO-1: white on the green header).
  assert.match(actions, /"group\/action relative inline-flex min-h-11 min-w-11 shrink-0 flex-col items-center justify-center rounded-control text-white md:px-1"/);
  assert.match(actions, /"relative grid h-11 w-11 shrink-0 place-items-center rounded-full md:h-9 md:w-11"/);
  assert.match(actions, /<HeartIcon size=\{24\} filled=/); assert.match(actions, /<BagIcon size=\{24\} \/>/);
  assert.match(actions, /"relative inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-white"/);
  assert.equal(header.match(/<HeaderNavLink href="\/(stores|deals|new-products)">/g)?.length, 3, "Mağazalar, Endirimlər, Yeni məhsullar");
  assert.doesNotMatch(header, /\[#[0-9A-Fa-f]{6}\]/);
  // The section links use the second row at every desktop width, so the search field is never squeezed next to the
  // city and account controls (at 1280 px it showed only the category select); one copy of each link.
  assert.doesNotMatch(header, /aria-label="Əsas naviqasiya"/);
  assert.match(header, /<nav aria-label="Alış-veriş bölmələri" className="hidden border-t border-white\/15 md:flex md:items-center md:gap-1">/);
  assert.equal(header.match(/<CategoryMegaMenu categories=\{categories\} \/>/g)?.length, 1);
  assert.match(read("components/search-form.tsx"), /"hidden max-w-\[158px\] px-2 xl:block"/, "desktop category select from 1280 px only");
  const search = read("components/search-form.tsx");
  assert.match(search, /<button type="submit" aria-label="Axtar" className="grid h-11 w-11 shrink-0/);
  assert.match(search, /rounded-control bg-white text-fg-body/, "white field on the green header (9.42:1)");
  assert.match(search, /placeholder:text-fg-muted/, "placeholder meets AA (#4f6963, 5.94:1 since DESIGN-POLISH-1)");
  assert.match(read("components/mobile-menu.tsx"), /className="grid h-11 w-11 place-items-center rounded-full/, "menu button 44 px");
});

test("bottom nav: 12 px labels, 24 px icons, active tab marked by a pill as well as colour", () => {
  const nav = read("components/mobile-bottom-nav.tsx");
  // DESIGN-POLISH-1: 12 px labels (were 11 px). HOME-POLISH-1: 24 px icons, the site's one stroke width in every state.
  assert.equal(nav.match(/text-\[0\.75rem\]/g)?.length, 2);
  assert.match(nav, /<Icon size=\{24\} \/>/); assert.match(nav, /<UserRound size=\{24\} \/>/);
  assert.doesNotMatch(nav, /strokeWidth/);
  assert.doesNotMatch(nav, /text-\[\.62rem\]/);
  assert.match(nav, /\$\{active \? "bg-primary-tint" : ""\}/);
  assert.match(nav, /\$\{accountActive \? "bg-primary-tint" : ""\}/);
  assert.match(nav, /env\(safe-area-inset-bottom\)/);
});

test("footer keeps every column, the Hüquqi məlumat links and Satıcı şərtləri", () => {
  const settings = { siteName: "BAGATI", logoUrl: null, contactPhone: null, contactEmail: null, instagramUrl: null, facebookUrl: null, tiktokUrl: null };
  const html = renderToStaticMarkup(createElement(CustomerFooter, { settings }));
  for (const title of ["Alış-veriş", "Mağazalar və satıcılar", "Yardım və dəstək", "Hüquqi məlumat"]) assert.ok(html.includes(`>${title}</h2>`), title);
  for (const [href, label] of [["/privacy", "Məxfilik siyasəti"], ["/terms", "İstifadə şərtləri"], ["/seller-terms", "Satıcı şərtləri"]]) {
    assert.match(html, new RegExp(`href="${href}"[^>]*>${label}</a>`), label);
  }
});
