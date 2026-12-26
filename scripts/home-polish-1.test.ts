/**
 * HOME-POLISH-1: one icon system for the header, the footer and the home page (lucide, one stroke width, sizes 16/20/24),
 * 44 px targets and no new text. Presentation only: data, routes and cache rules are pinned by their own tests.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CategoryIcon } from "../components/category-icon";
import { CustomerFooter } from "../components/customer-footer";
import { toPublicContact } from "../lib/public-contact";

(globalThis as { React?: typeof React }).React = React;

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");

const HEADER_FILES = ["components/header.tsx", "components/header-actions.tsx", "components/header-icons.tsx", "components/customer-account-menu.tsx", "components/mobile-bottom-nav.tsx", "components/search-form.tsx", "components/city-selector.tsx", "components/announcement-bar-client.tsx", "components/favorite-toggle.tsx", "components/quick-add-to-cart.tsx"];
const MENU_FILES = ["components/mobile-menu.tsx", "components/category-mega-menu.tsx"];
const HOME_FILES = ["app/(customer)/(home)/page.tsx", "components/home/hero-carousel.tsx", "components/home/product-shelf.tsx", "components/home/section-heading.tsx", "components/home/store-strip.tsx", "components/home/trust-row.tsx", "components/product-card.tsx", "components/product-card-image.tsx", "components/store-card.tsx"];
const SCOPE = [...HEADER_FILES, ...MENU_FILES, "components/customer-footer.tsx", ...HOME_FILES];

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

const footerSettings = { siteName: "BAGATI", logoUrl: null, contactPhone: "+994501112233", contactEmail: "info@bagati.example", instagramUrl: null, facebookUrl: null, tiktokUrl: null };

test("footer contacts: the store page's WhatsApp mark, phone and e-mail as 44 px buttons with the same words as before", () => {
  const html = renderToStaticMarkup(createElement(CustomerFooter, { settings: footerSettings, contact: toPublicContact({ tagline: null, address: null, workingHours: null, whatsapp: "+994551234567", footerLinks: null }) }));
  const buttons = [...html.matchAll(/<a [^>]*data-footer-contact="(\w+)"[^>]*>.*?<\/a>/g)];
  assert.deepEqual(buttons.map(([, kind]) => kind), ["whatsapp", "phone", "email"]);
  for (const [button] of buttons) assert.match(button, /class="[^"]*min-h-11[^"]*focus-visible:outline-2/);
  assert.match(buttons[0][0], /data-brand-icon="whatsapp"/); assert.match(buttons[0][0], /aria-label="WhatsApp-da yaz: \+994 55 123 45 67"/);
  assert.match(buttons[0][0], /target="_blank" rel="noopener noreferrer"/);
  assert.match(buttons[1][0], /aria-label="Zəng et: \+994501112233"/); assert.match(buttons[2][0], /aria-label="E-poçt yaz: info@bagati\.example"/);
  assert.doesNotMatch(read("components/customer-footer.tsx"), /MessageCircle/);
});

test("footer social icons: only the links saved in the site settings, named, 44 px, noopener", () => {
  assert.doesNotMatch(renderToStaticMarkup(createElement(CustomerFooter, { settings: footerSettings })), /data-footer-social/, "nothing without links");
  const html = renderToStaticMarkup(createElement(CustomerFooter, { settings: { ...footerSettings, instagramUrl: "https://instagram.com/bagati", tiktokUrl: "https://www.tiktok.com/@bagati" } }));
  const links = [...html.slice(html.indexOf("data-footer-social")).matchAll(/<a href="([^"]+)" target="_blank" rel="noopener noreferrer" aria-label="(\w+)" class="grid h-11 w-11 [^"]*"><svg data-brand-icon="(\w+)"/g)].map(([, href, name, icon]) => [href, name, icon]);
  assert.deepEqual(links, [["https://instagram.com/bagati", "Instagram", "instagram"], ["https://www.tiktok.com/@bagati", "TikTok", "tiktok"]]);
});

test("footer columns: four lists with the same links, 44 px rows", () => {
  const html = renderToStaticMarkup(createElement(CustomerFooter, { settings: footerSettings }));
  assert.equal(html.match(/<ul /g)?.length, 4);
  // DESIGN-POLISH-2B: each title is there twice, as the phone button and as the plain title from 640 px; one of them is always hidden.
  assert.equal(html.match(/<h2 class="font-sans text-sm /g)?.length, 8, "small column titles in Inter, as app/globals.css intends");
  const rows = [...html.matchAll(/<li [^>]*><a class="([^"]*)" href="([^"]+)"/g)];
  assert.deepEqual(rows.map(([, , href]) => href), ["/categories", "/products", "/deals", "/new-products", "/favorites", "/stores", "/vendor", "/vendor/apply", "/help", "/delivery-returns", "/support", "/about", "/contact", "/privacy", "/terms", "/seller-terms"]);
  for (const [, classes] of rows) assert.match(classes, /min-h-11/);
});

test("home: no emoji in the scope; the seller link is a 44 px target; the store strip shows the city like the store card", () => {
  for (const path of SCOPE) assert.doesNotMatch(read(path), /\p{Extended_Pictographic}(?<![©®™])/u, path);
  assert.match(read("components/home/trust-row.tsx"), /<Link href="\/vendor\/apply" className="[^"]*min-h-11[^"]*">/);
  assert.doesNotMatch(read("components/home/trust-row.tsx"), /sm:min-h-0/);
  assert.match(read("components/home/store-strip.tsx"), /<MapPin aria-hidden="true" size=\{16\} className="shrink-0" \/>/);
});

test("hero: pause and next at every width, previous from 640 px; dots stay on phones (DESIGN-PRO-1)", () => {
  const carousel = read("components/home/hero-carousel.tsx");
  assert.equal(carousel.match(/onClick=\{\(\) => step\(/g)?.length, 2, "one copy of each arrow");
  assert.match(carousel, /aria-label="Əvvəlki slayd" onClick=\{\(\) => step\(-1\)\} className=\{`\$\{controlButton\} max-sm:hidden`\}/);
  assert.match(carousel, /aria-label="Növbəti slayd" onClick=\{\(\) => step\(1\)\} className=\{controlButton\}/);
  assert.equal(carousel.match(/\{pauseButton\}/g)?.length, 1);
  assert.match(carousel, /aria-label=\{`\$\{index \+ 1\}\. slayd`\}/);
});

test("category tile: flat only where asked; admin, seller and picker tiles keep their exact look", () => {
  const category = { name: "Elektronika", slug: "elektronika" };
  const flat = renderToStaticMarkup(createElement(CategoryIcon, { category, size: "large", flat: true }));
  assert.doesNotMatch(flat, /shadow-\[|-translate-y/, "only the card around the tile moves");
  const standard = renderToStaticMarkup(createElement(CategoryIcon, { category, size: "small" }));
  for (const part of ["h-11 w-11 rounded-[15px]", "border-white/80", "shadow-[0_5px_13px_rgba(23,58,58,.09)]", "group-hover:-translate-y-0.5"]) assert.ok(standard.includes(part), part);
  for (const path of ["components/admin-category-manager.tsx", "components/category-picker.tsx"]) assert.doesNotMatch(read(path), /<CategoryIcon [^>]*\bflat\b/, path);
});

test("header: one magnifier per search field, token colours in the city menu, 44 px announcement button", () => {
  assert.equal(read("components/search-form.tsx").match(/<Search /g)?.length, 1);
  assert.doesNotMatch(read("components/city-selector.tsx"), /\[#[0-9A-Fa-f]{6}\]/);
  assert.match(read("components/announcement-bar-client.tsx"), /aria-label="Elanı bağla" className="-mr-3 grid h-11 w-11 /);
});
