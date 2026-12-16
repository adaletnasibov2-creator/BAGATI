/**
 * PRODUCT-FORM-SIMPLE-2: one clear order on the product pages (general, colour + sizes + stock, other colours, photos, price,
 * save), the stock part always there in the block (T2 before the first size in a size category), the S, M, L chips open by
 * themselves, and "Bu məhsulda var:" at the top of the product page from the SAVED product (T3 / T4, numbers by
 * productStockSummary, switched-off options left out).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VendorProductContents } from "../components/vendor-product-contents";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { productContents, PRODUCT_FORM_SIMPLE_2_TEXT as F2, type ContentsProduct } from "../lib/product-form-simple-2";
import { SIZE_1_TEXT } from "../lib/size-requirement";
import { VARIANTS_SIMPLE_TEXT as S } from "../lib/variants-simple-text";
import { VARIANTS_UX_TEXT as T } from "../lib/variants-ux-text";

(globalThis as { React?: unknown }).React = React;
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const block = (props: Partial<React.ComponentProps<typeof VendorVariantMatrixEditor>> = {}) => renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial: [], storeId: "store-1", ...props }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
let at = 0;
const option = (colour: string | null, size: string | null, quantity: number, more: { isActive?: boolean; extra?: Record<string, string>; reserved?: number } = {}) => {
  at += 1;
  const id = `v${String(at).padStart(3, "0")}`;
  return { id, name: [colour, size, ...Object.values(more.extra ?? {})].filter(Boolean).join(" / "), createdAt: new Date(Date.UTC(2026, 11, 1, 0, at)).toISOString(), isActive: more.isActive ?? true,
    options: { ...(colour ? { Rəng: colour } : {}), ...(size ? { Ölçü: size } : {}), ...(more.extra ?? {}) },
    inventory: [{ variantId: id, quantity, reserved: more.reserved ?? 0, lowStockThreshold: 5 }] };
};
const own = (quantity: number) => ({ variantId: null, quantity, reserved: 0, lowStockThreshold: 5 });

test("texts: T1-T4 exactly as approved on 2026-12-16", () => {
  assert.equal(T.title, "Rəng, ölçü və stok");
  assert.equal(F2.sizesFirst, "Ölçüləri seçin, sonra hər ölçünün sayını yazın.");
  assert.equal(F2.contentsTitle, "Bu məhsulda var:");
  assert.equal(F2.plain(6), "Rəngi və ölçüsü yoxdur. Cəmi 6 ədəd");
  assert.equal(S.total(14), "Cəmi 14 ədəd");
  // Z3 names the block by its new title (owner, 2026-12-16).
  assert.equal(SIZE_1_TEXT.noVariants, "Bu kateqoriyada ölçü göstərilməlidir. “Rəng, ölçü və stok” bölməsində ölçüləri seçin (bir ölçüdürsə “Tək ölçü”).");
});

test("summary: one line per colour, sizes in the usual order, the main (oldest) colour first, total by productStockSummary", () => {
  const product: ContentsProduct = { inventory: [own(9)], variants: [option("Qara", "L", 0), option("Qara", "S", 3), option("Ağ", "M", 4), option("Qara", "M", 5), option("Ağ", "S", 2)] };
  assert.deepEqual(productContents(product), { kind: "options", total: 14, lines: ["Qara: S – 3, M – 5, L – 0", "Ağ: S – 2, M – 4"] });
});

test("summary: switched-off options and the first stock of a product with options are not shown and not counted", () => {
  const product: ContentsProduct = { inventory: [own(7)], variants: [option("Qara", "S", 3), option("Qırmızı", "S", 50, { isActive: false }), option("Qara", "M", 1, { reserved: 1 })] };
  assert.deepEqual(productContents(product), { kind: "options", total: 4, lines: ["Qara: S – 3, M – 1"] });
});

test("summary: only sizes = one line; only colours = colour – number; memory or material = one line per option", () => {
  assert.deepEqual(productContents({ variants: [option(null, "M", 2), option(null, "S", 1)] }), { kind: "options", total: 3, lines: ["S – 1, M – 2"] });
  assert.deepEqual(productContents({ variants: [option("Qara", null, 2), option("Ağ", null, 0)] }), { kind: "options", total: 2, lines: ["Qara – 2", "Ağ – 0"] });
  assert.deepEqual(productContents({ variants: [option("Qara", null, 2, { extra: { Yaddaş: "128 GB" } })] }), { kind: "options", total: 2, lines: ["Qara / 128 GB – 2"] });
});

test("summary: a product without options (or with all options off) = T4 with its own stock", () => {
  assert.deepEqual(productContents({ inventory: [own(6)], variants: [] }), { kind: "plain", total: 6 });
  assert.deepEqual(productContents({ inventory: [own(6)], variants: [option("Qara", "S", 3, { isActive: false })] }), { kind: "plain", total: 6 });
  assert.deepEqual(productContents({ inventory: [], variants: [] }), { kind: "plain", total: 0 });
});

test("summary box: T3, the lines and S12; T4 alone for a plain product", () => {
  const html = text(renderToStaticMarkup(createElement(VendorProductContents, { product: { variants: [option("Qara", "S", 3), option("Qara", "M", 5)] } })));
  assert.match(html, /Bu məhsulda var: Qara: S – 3, M – 5 Cəmi 8 ədəd/);
  const plain = text(renderToStaticMarkup(createElement(VendorProductContents, { product: { inventory: [own(6)], variants: [] } })));
  assert.equal(plain.trim(), "Rəngi və ölçüsü yoxdur. Cəmi 6 ədəd");
});

test("block: a new product in a size category before any size still has the stock part, with T2", () => {
  const html = block({ isNew: true, requiresSize: true, categoryName: "Köynək" });
  assert.match(html, /Rəng, ölçü və stok/);
  assert.match(html, /id="options-stock"[^>]*>Neçə ədəd var\?</);
  assert.match(html, /data-sizes-first=""[^>]*>Ölçüləri seçin, sonra hər ölçünün sayını yazın\.</);
  assert.match(html, /name="variantsEnabled" value="true"/);
});

test("block: T2 is not shown outside a size category, nor on a saved product", () => {
  assert.doesNotMatch(block({ isNew: true }), /data-sizes-first/);
  assert.doesNotMatch(block({ isNew: false, requiresSize: true }), /data-sizes-first/);
});

test("block: with no category the S, M, L chips are open by themselves and the plain stock box is there", () => {
  const html = block({ isNew: true });
  for (const size of ["S", "M", "L", "XL"]) assert.match(html, new RegExp(`aria-pressed="false"[^>]*>${size}<`), size);
  assert.match(html, /aria-pressed="true"[^>]*>S, M, L</);
  assert.match(html, /name="quantity"/);
  assert.match(html, /name="variantsEnabled" value="false"/, "no size chosen still means no size");
});

test("block: shoes still open by the category", () => {
  assert.match(block({ isNew: true, categoryName: "Ayaqqabı" }), /aria-pressed="true"[^>]*>Ayaqqabı</);
});

test("order on all four pages: general, colour + sizes + stock, photos, price; the summary on top of the edit page", () => {
  const create = read("components/vendor-product-create-form.tsx"), edit = read("components/vendor-product-editor.tsx");
  for (const [name, source] of [["create", create], ["edit", edit]] as const) {
    const places = ['title="Ümumi məlumat"', "<VendorVariantMatrixEditor", 'title="Şəkillər"', "title={P3.priceSection}", "<VendorStickyActions"].map((mark) => source.indexOf(mark));
    assert.ok(places.every((place) => place > 0), `${name}: ${places}`);
    assert.deepEqual([...places].sort((left, right) => left - right), places, `${name}: ${places}`);
    assert.equal(source.split('title="Şəkillər"').length, 2, `${name}: one photo section`);
  }
  assert.ok(edit.indexOf("<VendorProductContents product={product}/>") > 0 && edit.indexOf("<VendorProductContents") < edit.indexOf('title="Ümumi məlumat"'));
  assert.doesNotMatch(create, /VendorProductContents/, "the new-product form has nothing saved yet");
});

test("the summary never sums product.inventory", () => {
  const source = read("lib/product-form-simple-2.ts");
  assert.doesNotMatch(source, /inventory\.reduce\(/);
  assert.match(source, /productStockSummary/);
});
