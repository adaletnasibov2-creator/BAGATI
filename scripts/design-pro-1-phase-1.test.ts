/**
 * DESIGN-PRO-1 phase 1 (owner's choice 2026-12-19: calm light pages, green header, coloured category circles, tinted sale
 * section): what must stay true. Looks of single parts are pinned by the older design tests.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { BrandLogo } from "../components/brand-logo";
import { CategoryIcon } from "../components/category-icon";
import { CitySelector } from "../components/city-selector";
import { ProductCard } from "../components/product-card";

(globalThis as { React?: typeof React }).React = React; // classic JSX runtime under tsx

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const BASE = "ad5e37a";
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 32 * 1024 * 1024 }).replace(/\r\n/g, "\n");
/** The commit of this task; null before it exists (then the working tree is compared). */
const TASK = git("log", "--format=%H", "--grep=^DESIGN-PRO-1 phase 1", `${BASE}..HEAD`).trim().split("\n").filter(Boolean)[0] ?? null;
const atTask = (path: string) => (TASK ? git("show", `${TASK}:${path}`) : read(path));
const changed = git("diff", "--name-only", BASE, ...(TASK ? [TASK] : [])).trim().split("\n").filter(Boolean);
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const html = (element: ReactElement, path = "/", query = "") => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: path }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, element))));

const luminance = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const block = (css: string, start: string) => css.slice(css.indexOf(start), css.indexOf("}", css.indexOf(start)));

test("seller and admin panels: no file of theirs changed, their token blocks are the same, the new tokens exist only in the public scope", () => {
  assert.deepEqual(changed.filter((path) => /^app\/(admin|vendor|api)\/|^components\/(admin|vendor)|^components\/ui\/|^lib\/(?!hero-viewport)/.test(path)), []);
  const css = atTask("app/globals.css"), before = git("show", `${BASE}:app/globals.css`);
  for (const scope of [":root {", "body:has(> .bagati-vendor),", ".bagati-admin {"]) assert.equal(block(css, scope), block(before, scope), scope);
  const scope = block(css, "body:has(> .bagati-public),");
  for (const token of ["--bagati-sale", "--bagati-sale-tint", "--bagati-head", "--bagati-head-accent", "--bagati-font-wordmark"]) {
    assert.ok(scope.includes(`${token}: `), token);
    assert.equal(css.split(`${token}: `).length, 2, `${token} is set once`);
  }
});

test("shared parts look the same for everybody who does not ask for the new look", () => {
  // Logo: same classes; the wordmark font falls back to the old variable, which the panels still set to Fraunces.
  const logo = html(h(BrandLogo, { variant: "compact" }));
  assert.match(logo, /class="h-14 w-auto shrink-0 sm:h-16"/); assert.match(logo, /text-\[#173A3A\]/); assert.doesNotMatch(logo, /rounded-lg/);
  assert.match(logo, /font-\[family-name:var\(--bagati-font-wordmark,var\(--bagati-font-serif\)\)\]/);
  const tile = html(h(CategoryIcon, { category: { name: "Elektronika", slug: "elektronika" }, size: "small" }));
  for (const part of ["h-11 w-11 rounded-[15px]", "border-white/80", "group-hover:-translate-y-0.5"]) assert.ok(tile.includes(part), part);
});

test("no new visible text: every Azerbaijani fragment of the changed files was already on the site", () => {
  const AZ = /[əğıöşüçƏĞİÖŞÜÇ]/;
  const fragments = (source: string) => source.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "").split("\n").filter((line) => !/^\s*\/\//.test(line)).join("\n").split(/["'`<>{}]|\$\{/).map((part) => part.trim()).filter((part) => AZ.test(part));
  const sources = changed.filter((path) => /^(app|components)\/.*\.tsx?$/.test(path));
  const before = new Set(sources.flatMap((path) => { try { return fragments(git("show", `${BASE}:${path}`)); } catch { return []; } }));
  const existing = sources.filter((path) => { try { atTask(path); return true; } catch { return false; } });
  assert.ok(existing.length > 15);
  assert.deepEqual(existing.flatMap((path) => fragments(atTask(path)).filter((part) => !before.has(part)).map((part) => `${path}: ${part}`)), []);
});

test("contrast: sale red, tinted section, green header and its yellow accent", () => {
  const scope = block(read("app/globals.css"), "body:has(> .bagati-public),");
  const token = (name: string) => scope.match(new RegExp(`${name}: (#[0-9a-f]{6});`))![1];
  const sale = token("--bagati-sale"), tint = token("--bagati-sale-tint"), head = token("--bagati-head"), accent = token("--bagati-head-accent"), muted = token("--bagati-muted-green");
  for (const [name, a, b, min] of [["sale on white", sale, "#ffffff", 4.5], ["sale on tint", sale, tint, 4.5], ["old price on tint", muted, tint, 4.5], ["stars on tint", "#7a5c2e", tint, 4.5], ["white on header", "#ffffff", head, 7], ["badge number", "#173a3a", accent, 4.5], ["focus ring on header", accent, head, 3]] as const) {
    assert.ok(contrast(a, b) >= min, `${name}: ${contrast(a, b).toFixed(2)}`);
  }
});

const card = { id: "p1", name: "Köynək", price: "20.00", store: "Gəncə Moda", storeHref: "/stores/s1", stock: 5 };

test("card: badge, heart and cart on the photo; price, name, stars and store below it, in this order", () => {
  const markup = html(h(ProductCard, { ...card, originalPrice: "25.00", rating: { average: "4.6", count: 3 } }));
  const order = ["−20%", "Sevimlilərə əlavə et", "Səbətə əlavə et", "20.00 ₼", "25.00 ₼", ">Köynək<", "★", ">Gəncə Moda<"].map((part) => markup.indexOf(part));
  assert.ok(order.every((position, index) => position > 0 && (index === 0 || position > order[index - 1])), JSON.stringify(order));
  assert.match(markup, /<p class="text-\[1\.0625rem\] font-bold[^"]*text-sale">20\.00 ₼<\/p><del class="text-\[0\.75rem\]/, "red and larger than the old price");
  assert.match(markup, /<span class="[^"]*font-bold[^"]*text-white bg-sale">−20%<\/span>/);
  assert.match(markup, /<button type="button" class="[^"]*h-11 w-11[^"]*"><svg [^>]*>.*?<\/svg><span class="sr-only">Səbətə əlavə et<\/span><\/button>/);
});

test("card without a discount: dark price, no badge; sold out: the words stay visible", () => {
  const plain = html(h(ProductCard, card));
  assert.doesNotMatch(plain, /text-sale|bg-sale|<del/);
  const soldOut = html(h(ProductCard, { ...card, stock: 0 }));
  assert.match(soldOut, /<button type="button" disabled="" [^>]*>Stokda yoxdur<\/button>/); assert.doesNotMatch(soldOut, /Səbətə əlavə et/);
});

test("phone city button: only the pin, the name stays its label, a dot marks a chosen city", () => {
  const cities = [{ id: "1", name: "Bakı", slug: "baki" }];
  const none = html(h(CitySelector, { cities, compact: true }));
  assert.match(none, /aria-label="Şəhər seçin"/); assert.doesNotMatch(none.replace(/aria-label="[^"]*"/g, ""), /Şəhər|Bakı|data-city-chosen/);
  const chosen = html(h(CitySelector, { cities, compact: true }), "/stores", "city=baki");
  assert.match(chosen, /aria-label="Şəhər: Bakı"/); assert.match(chosen, /data-city-chosen/);
  assert.match(html(h(CitySelector, { cities })), />Şəhər seçin</, "the phone menu keeps the full field");
});

test("home order: categories, banner, sale section, other products, then the rest; every ring colour is a full class name", () => {
  const page = read("app/(customer)/(home)/page.tsx");
  const order = ['aria-labelledby="categories-title"', "<HeroCarousel", 'id="discounted-products"', 'id="campaign-products"', 'id="featured-products"', 'id="popular-products"', 'id="new-products"', "<TrustRow />", 'id="campaigns-title"', 'id="stores-title"', 'id="seller-cta-title"'].map((part) => page.indexOf(part));
  assert.ok(order.every((position, index) => position > 0 && (index === 0 || position > order[index - 1])), JSON.stringify(order));
  assert.match(page, /const SALE_SECTION = "[^"]*bg-sale-tint/); assert.equal(page.match(/className=\{SALE_SECTION\}/g)?.length, 2);
  assert.equal(read("tailwind.config.ts").match(/tile: \{([^}]*)\}/)![1].match(/#[0-9a-f]{6}/g)?.length, 8);
  for (let index = 1; index <= 8; index += 1) assert.ok(page.includes(`"bg-tile-${index}"`), "Tailwind generates only full class names");
});
