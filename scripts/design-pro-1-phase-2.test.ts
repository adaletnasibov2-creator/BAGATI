/**
 * DESIGN-PRO-1 phase 2 (owner, 2026-12-20): the customer product page, look only. Photo, name, stars, red price, options and
 * the buy button come first; on laptops the description stands under the photo, so no empty area opens there. Sizes and
 * positions are measured in a browser (release-output/design-pro-1-phase-2).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import ProductGallery from "../components/product-gallery";
import ProductVariantPurchase from "../components/product-variant-purchase";
import { discountBadgeLabel } from "../lib/product-card-pricing";

(globalThis as { React?: typeof React }).React = React; // classic JSX runtime under tsx

const BASE = "c3b6eca", BOX = "components/product-variant-purchase.tsx", PAGE = "app/(customer)/products/[productId]/page.tsx";
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 32 * 1024 * 1024 }).replace(/\r\n/g, "\n");
/** The commit of this task; null before it exists (then the working tree is compared). */
const TASK = git("log", "--format=%H", "--grep=^DESIGN-PRO-1 phase 2:", `${BASE}..HEAD`).trim().split("\n").filter(Boolean).at(-1) ?? null;
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const atTask = (path: string) => (TASK ? git("show", `${TASK}:${path}`) : read(path));
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const variant = (colour: string, size: string, available: number) => ({ id: `${colour}-${size}`, name: `${colour} / ${size}`, options: { "Rəng": colour, "Ölçü": size }, isActive: true, images: [`/${colour}.webp`], available, basePrice: "59.90", unitPrice: "44.90", campaignName: null });
type Props = Parameters<typeof ProductVariantPurchase>[0];
const base: Props = { productId: "p1", name: "Kətan köynək, uzunqol", productImages: ["/a.webp", "/b.webp"], variants: [], hasVariants: false, stock: 25, basePrice: "59.90", unitPrice: "44.90", campaignName: null, store: { deliveryRule: null, deliveryNote: null }, category: null, sku: "DP-4" };
const render = (over: Partial<Props> = {}) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: "/products/p1" }, h(ProductVariantPurchase, { ...base, ...over }))));
const priceClass = (html: string) => /data-product-price="".*?<span class="([^"]*)">/.exec(html)?.[1].split(" ") ?? [];

test("price: sale red with the cards' badge when discounted, the normal colour without a discount", () => {
  const sale = render();
  assert.ok(priceClass(sale).includes("text-sale"));
  assert.match(sale, /<span class="[^"]*line-through[^"]*">59\.90 ₼<\/span><span class="[^"]*\bbg-sale\b[^"]*text-white[^"]*">−25%<\/span>/);
  const plain = render({ unitPrice: "59.90" });
  assert.ok(priceClass(plain).includes("text-fg") && !priceClass(plain).includes("text-sale"));
  assert.doesNotMatch(plain, /bg-sale|line-through/);
  assert.match(render({ campaignName: "Yeni il" }), /−25%<\/span><span class="[^"]*text-sale[^"]*">Kampaniya: Yeni il<\/span>/);
  assert.equal(discountBadgeLabel(null), "Endirim", "less than 1%: the word, as on the cards");
  assert.match(read("components/product-card.tsx"), /discountLabel \|\| \(percentOff \? `−\$\{percentOff\}%` : "Endirim"\)/, "the cards' own words");
});

test("order: photo, name, stars, price, options, buy button, store; the description comes after them", () => {
  const html = render({ hasVariants: true, variants: [variant("Ağ", "S", 6), variant("Bej", "S", 6)], underName: h("p", null, "STARS"), underBox: h("p", null, "STORE"), children: h("p", null, "TEXT") });
  const places = ['cursor-zoom-in', 'id="product-title"', "STARS", 'data-product-price=""', "<fieldset", 'id="product-quantity"', "STORE", "TEXT"].map((part) => html.indexOf(part));
  assert.ok(places.every((at) => at >= 0), places.join()); assert.deepEqual(places, [...places].sort((a, b) => a - b));
  assert.match(read(PAGE), /underName=\{rating && <p /, "stars only with real reviews");
});

test("laptops: the description shares the photo's column and the second row takes the rest, so nothing is empty under the photo", () => {
  const box = read(BOX);
  assert.match(box, /lg:grid-rows-\[auto_1fr\]/);
  assert.match(box, /<div className="relative min-w-0 lg:col-start-1 lg:row-start-1">/);
  assert.match(box, /<div ref=\{buyBox\} data-buy-box="" className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">/); // DESIGN-POLISH-3: sticky when it fits
  assert.match(box, /\{children && <div className="min-w-0 lg:col-start-1 lg:row-start-2">\{children\}<\/div>\}/);
});

test("buy button: one line, full width; below 1024 px only the bar at the bottom (VARIANTS-FIX-3); readable while disabled", () => {
  const buttons = render({ stock: 0 }).match(/<button[^>]*>(?:(?!<\/button>).)*Səbətə əlavə et<\/button>/g) ?? [];
  assert.equal(buttons.length, 1);
  for (const part of ["w-full", "whitespace-nowrap", "disabled:!opacity-100", "disabled:text-fg-secondary"]) assert.ok(buttons[0].includes(part), part);
  assert.match(read(BOX), /data-product-buy-bar=""[\s\S]*"shrink-0 whitespace-nowrap /, "the phone bar too");
});

test("name: never cut in the title; VARIANTS-FIX-2: the product name is no colour card", () => {
  const name = "Qadınlar üçün təbii dəridən hazırlanmış geniş çiyin çantası, iki cibli, uzun tənzimlənən kəmərli, qara";
  const html = render({ name, hasVariants: true, variants: [variant("Ağ", "S", 6), variant("Bej", "S", 6)] });
  const title = /<h1 id="product-title" class="([^"]*)">([^<]*)<\/h1>/.exec(html)!;
  assert.equal(title[2], name); assert.doesNotMatch(title[1], /truncate|line-clamp/);
  const buttons = html.match(/<button[\s\S]*?<\/button>/g) ?? [];
  assert.ok(buttons.some((button) => button.includes('aria-pressed="true"') && button.includes(">Ağ<")));
  assert.ok(!buttons.some((button) => button.includes(`>${name}<`)));
  assert.doesNotMatch(read(BOX), /w-full truncate text-center/);
});

test("gallery: another shape stands on a soft copy of the same file; no photo, no copy", () => {
  const html = renderToStaticMarkup(h(ProductGallery, { images: ["/a.webp"], name: "Üzük" }));
  const images = html.match(/<img [^>]*>/g) ?? [];
  assert.match(html, /aspect-square [^"]*lg:aspect-\[4\/5\]/, "a fixed shape (4:5 since DESIGN-POLISH-3): the text under it never moves"); assert.doesNotMatch(html, /--photo-ratio/);
  assert.equal(images.length, 2);
  assert.match(images[0], /alt=""/); assert.match(images[0], /blur-3xl/); assert.match(images[1], /alt="Üzük"/); assert.match(images[1], /object-contain/);
  const set = (img: string) => [/ sizes="([^"]*)"/.exec(img)?.[1], / srcset="([^"]*)"/i.exec(img)?.[1]];
  assert.deepEqual(set(images[0]), set(images[1]), "the same address and size: one download");
  assert.doesNotMatch(renderToStaticMarkup(h(ProductGallery, { images: [], name: "Üzük" })), /<img/);
});

test("look only: choosing, adding to the cart, stock and prices work exactly as before this task", () => {
  const before = git("show", `${BASE}:${BOX}`), after = atTask(BOX);
  const logic = (text: string) => text.slice(text.indexOf("  const axes = useMemo"), text.indexOf("  /** CUSTOMER-GALLERY-1: one option button")).replace("{ discounted, percentOff }", "{ discounted }");
  assert.ok(logic(before).length > 4000); assert.equal(logic(after), logic(before));
  const pageBefore = git("show", `${BASE}:${PAGE}`), pageAfter = atTask(PAGE);
  const data = (text: string) => text.slice(text.indexOf("export const dynamic"), text.indexOf("  return (\n    <div className=\"container"));
  assert.ok(data(pageBefore).length > 8000); assert.equal(data(pageAfter), data(pageBefore), "queries, checks, SEO and prices of the page");
});

test("scope: only the product page's own files; no seller, admin, cart, checkout, payment or database file", () => {
  const changed = git("diff", "--name-only", BASE, ...(TASK ? [TASK] : [])).trim().split("\n").filter((path) => path && !path.startsWith("scripts/"));
  assert.deepEqual(changed.sort(), [PAGE, "components/product-gallery.tsx", BOX, "lib/product-card-pricing.ts"].sort());
});
