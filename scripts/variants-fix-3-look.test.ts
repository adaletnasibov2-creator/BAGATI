/**
 * VARIANTS-FIX-3 A and B (owner decisions 2026-12-25): the customer page opens with the colour of the main photo; delivery and
 * the store stand on it once; the seller form starts with the main product in one card and shows what it holds. No database.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import ProductVariantPurchase from "../components/product-variant-purchase";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { initialSelection, opensWithMainPhotos, variantAxes } from "../lib/product-variant-display";
import type { SavedOption } from "../lib/variant-editor-state";
import { VARIANTS_FIX_3_TEXT as T } from "../lib/variants-fix-3-text";

(globalThis as { React?: unknown }).React = React;
const v = (colour: string, size: string | null, available: number, image: string) => ({ id: `${colour}${size}`, name: colour, options: { Rəng: colour, ...(size ? { Ölçü: size } : {}) }, isActive: true, images: [image], available, basePrice: "49.90", unitPrice: "49.90", campaignName: null });
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
type Props = Parameters<typeof ProductVariantPurchase>[0];
const page = (variants: ReturnType<typeof v>[], main: string, over: Partial<Props> = {}) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: "/products/p" }, h(ProductVariantPurchase, { productId: "p", name: "Don", productImages: [main], variants, hasVariants: variants.length > 0, stock: 2, basePrice: "49.90", unitPrice: "49.90", campaignName: null, store: { deliveryRule: "QAYDA", deliveryNote: "QEYD" }, category: null, sku: "K-1", ...over }))));
const pressed = (html: string) => (html.match(/<button[^>]*aria-pressed="true"[\s\S]*?<\/button>/g) ?? []).map((part) => part.replace(/<[^>]*>/g, ""));

test("texts N1-N3: exactly as approved on 2026-12-25", () => {
  assert.deepEqual([T.chosen("Rəng"), T.choose("Ölçü"), T.choose("Rəng"), T.mainProduct], ["Rəng:", "Ölçü seçin", "Rəng seçin", "Əsas məhsul"]);
});

test("the owner's product: the brown main photo opens with Qəhvəyi, not with the first colour", () => {
  const variants = [v("Qara", null, 2, "/q.jpg"), v("Bej", null, 2, "/b.jpg"), v("Qəhvəyi", null, 2, "/main.jpg")], axes = variantAxes(variants);
  assert.deepEqual(initialSelection(axes, variants, "/main.jpg"), { Rəng: "Qəhvəyi" });
  const html = page(variants, "/main.jpg");
  assert.deepEqual(pressed(html), ["Qəhvəyi"]);
  assert.match(html, /<legend[^>]*>Rəng: <b[^>]*>Qəhvəyi<\/b>/);
});

test("main photo's colour sold out: the first colour in stock with ITS photo; a main photo of no colour stays first", () => {
  const sold = [v("Qara", null, 2, "/q.jpg"), v("Qəhvəyi", null, 0, "/main.jpg")], axes = variantAxes(sold);
  const selection = initialSelection(axes, sold, "/main.jpg");
  assert.deepEqual(selection, { Rəng: "Qara" });
  assert.equal(opensWithMainPhotos(axes, sold, selection, "/main.jpg"), false);
  const shown = (html: string) => /<img alt="Don"[^>]*?src="([^"]*)"/.exec(html)?.[1] ?? "";
  assert.ok(decodeURIComponent(shown(page(sold, "/main.jpg"))).includes("/q.jpg"));
  assert.ok(decodeURIComponent(shown(page(sold, "/all.jpg"))).includes("/all.jpg"));
  assert.equal(opensWithMainPhotos([], [], {}, "/main.jpg"), true, "a product without colours");
});

test("sizes in order; without a size the page says Ölçü seçin; all sold out: Tükənib", () => {
  const html = page([v("Qara", "38", 1, "/q.jpg"), v("Qara", "36.5", 1, "/q.jpg"), v("Qara", "36", 1, "/q.jpg")], "/q.jpg");
  assert.ok(html.indexOf(">36<") < html.indexOf(">36.5<") && html.indexOf(">36.5<") < html.indexOf(">38<"));
  assert.equal(html.split("Ölçü seçin").length - 1, 2, "title and hint");
  assert.ok(!html.includes("Əvvəlcə variant"));
  assert.ok(page([v("Qara", "38", 0, "/q.jpg")], "/q.jpg").includes(">Tükənib<"));
  assert.match(readFileSync("components/product-variant-purchase.tsx", "utf8"), /disabled=\{allSoldOut \|\| /, "the phone bar's button too");
});

test("delivery in one box, the store and the SKU after it; no sentence about a missing map", () => {
  const html = page([], "/q.jpg", { underBox: h("p", null, "MAĞAZA") });
  const places = ["Səbətə əlavə et", 'data-delivery-box=""', "QAYDA", "Çatdırılma ödənişə daxil deyil", "QEYD", "Çatdırılma şərtləri", "MAĞAZA", "SKU: K-1"].map((part) => html.indexOf(part));
  assert.ok(places.every((at) => at > 0), places.join()); assert.deepEqual(places, [...places].sort((a, b) => a - b));
  assert.equal(html.split("Çatdırılma ödənişə daxil deyil").length, 2);
  assert.doesNotMatch(readFileSync("app/(customer)/products/[productId]/page.tsx", "utf8"), /hələ əlavə etməyib/);
});

const saved = (id: string, colour: string, size: string, quantity: number): SavedOption => ({ id, name: `${colour} / ${size}`, options: { Rəng: colour, Ölçü: size }, isActive: true, sku: null, price: null, discountPrice: null, images: [], inventory: [{ quantity, lowStockThreshold: 5 }], _count: { orderItems: 0 } });
const form = (initial: SavedOption[], over = {}) => renderToStaticMarkup(h(VendorVariantMatrixEditor, { initial, storeId: "s", isNew: false, photos: h("p", null, "FOTO"), ...over }));
test("seller form: the main product's card first (name, mark, total, colour, photos, sizes, stock), then the other colours, then the button", () => {
  const html = form([saved("a", "Qara", "L", 2), saved("b", "Qara", "S", 3), saved("c", "Bej", "XL", 4)]);
  const [, main, bej] = html.split("data-colour-card=");
  const order = [">Qara<", "Əsas məhsul", "Cəmi 5 ədəd", "Məhsulun rəngi", "FOTO", "Bu rəngin ölçüləri", "Neçə ədəd var?", 'aria-label="Qara, S:', 'aria-label="Qara, L:'].map((part) => main.indexOf(part));
  assert.ok(order.every((at) => at > 0), order.join()); assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(bej.includes("Cəmi 4 ədəd") && !bej.includes("Əsas məhsul") && !bej.includes("FOTO"));
  assert.ok(bej.indexOf("Bu rəngi çıxar") < bej.indexOf("Bu rəngin ölçüləri") && bej.indexOf("Neçə ədəd var?") < bej.indexOf("+ Başqa rəng əlavə et"));
});

test("a product without colour and size: the same first card with its photos and one number; the older form keeps the photos", () => {
  const plain = form([], { ownStock: { quantity: "2", threshold: "5" } });
  assert.ok(plain.includes("Əsas məhsul") && plain.includes("Cəmi 2 ədəd") && plain.includes("FOTO") && !plain.includes("+ Başqa rəng əlavə et"));
  const older = form([{ ...saved("m", "x", "y", 2), name: "64 GB", options: { Yaddaş: "64 GB" } }]);
  assert.equal(older.split("FOTO").length, 2);
});
