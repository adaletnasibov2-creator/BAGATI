/** VARIANTS-UX-1 commit 5: state and markup of the "Rəng, ölçü və stok" block. No database. */
import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { OptionSummaryLine } from "../components/use-product-options";
import { duplicatePrefill } from "../lib/seller-panel-3";
import { gridRows, payloadRows, rebuild, rowKey, setMissing, startEditor, stockText, writeStockToAll, type SimpleState } from "../lib/variant-editor-state";
import { optionProblems, optionSummary } from "../lib/variant-form-check";
import type { ExistingVariant } from "../lib/variant-matrix";
import { VARIANTS_UX_TEXT as T } from "../lib/variants-ux-text";

// tsx compiles the components' JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;
const STORE = "store-1";
const photo = (n: number) => `/uploads/vendors/store-1/0f3c2a1b-1111-4222-8333-${String(n).padStart(12, "0")}.jpg`;
const saved = (id: string, colour: string | null, size: string | null, quantity = 3, extra: Partial<ExistingVariant> = {}): ExistingVariant => ({
  id, name: [colour, size].filter(Boolean).join(" / "), options: { ...(colour ? { Rəng: colour } : {}), ...(size ? { Ölçü: size } : {}) }, isActive: true, sku: null, price: null, discountPrice: null, images: [], inventory: [{ quantity, lowStockThreshold: 5 }], ...extra,
});
const open = (initial: ExistingVariant[]): SimpleState => { const start = startEditor(initial); assert.equal(start.mode, "simple"); return (start as { state: SimpleState }).state; };
const change = (state: SimpleState, values: Parameters<typeof rebuild>[1]): SimpleState => { const result = rebuild(state, values, STORE); assert.ok(result.ok, JSON.stringify(result)); return (result as { state: SimpleState }).state; };
const stocks = (state: SimpleState) => payloadRows(state).map((row) => `${row.name}=${row.quantity}${row.isActive ? "" : " off"}`);
const byId = (rows: ReadonlyArray<{ id?: string }>) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));

test("old spellings: opening and sending an old product changes nothing (qara, göy, xl, 2XL; any row order)", () => {
  const initial = [saved("d", "göy", "2XL", 0), saved("a", "qara", "xl", 7, { sku: "k-1", price: "30" }), saved("c", "göy", "xl", 3), saved("b", "qara", "2XL", 5)];
  const sent = payloadRows(open(initial));
  assert.deepEqual(byId(sent).map((row) => JSON.stringify(row)), byId(initial).map((variant) => {
    const { inventory, ...row } = variant as ExistingVariant & { inventory: Array<{ quantity: number; lowStockThreshold: number }> };
    return JSON.stringify({ id: row.id, name: row.name, sku: row.sku, options: row.options, isActive: true, price: row.price === null ? null : Number(row.price), discountPrice: null, images: [], ...inventory[0] });
  }));
  // Adding another size keeps every saved row as it is.
  const more = payloadRows(change(open(initial), { sizes: ["xl", "2XL", "M"] })).filter((row) => row.id);
  assert.deepEqual(byId(more), byId(sent));
});

test("a missing combination opens in the simple form, is not sent and can be added", () => {
  let state = open([saved("a", "Qara", "S", 5, { images: [photo(1)] }), saved("b", "Qara", "M", 6, { images: [photo(1)] }), saved("c", "Ağ", "S", 7, { images: [photo(2)] })]);
  assert.deepEqual([state.colours, state.sizes], [["Qara", "Ağ"], ["S", "M"]]);
  assert.deepEqual(gridRows(state).map((row) => [row.name, row.isActive]), [["Qara / S", true], ["Qara / M", true], ["Ağ / S", true], ["Ağ / M", false]]);
  assert.deepEqual(stocks(state), ["Qara / S=5", "Qara / M=6", "Ağ / S=7"], "no row is made for Ağ / M");
  const key = rowKey(gridRows(state)[3]);
  state = setMissing(state, key, false, STORE);
  assert.deepEqual(stocks(state), ["Qara / S=5", "Qara / M=6", "Ağ / S=7", "Ağ / M=null"], "it exists now and its stock must be typed");
  assert.deepEqual(payloadRows(state)[3].images, [photo(2)], "with the photos of its colour");
  state = setMissing(state, key, true, STORE);
  assert.equal(payloadRows(state).length, 3);
});

test("'yoxdur' for a saved option: switched off with its saved values, never deleted; typed values of it are not sent", () => {
  let state = open([saved("a", "Qara", "S", 5), saved("b", "Qara", "M", 6), saved("c", "Ağ", "S", 7), saved("d", "Ağ", "M", 8)]);
  const key = rowKey(gridRows(state)[3]);
  state = { ...state, text: { [key]: { quantity: "", price: "x" } } };
  state = setMissing(state, key, true, STORE);
  const row = payloadRows(state).find((item) => item.id === "d")!;
  assert.deepEqual([row.isActive, row.quantity, row.price], [false, 8, null]);
  // Reopened after the save: still "yoxdur" inside the grid.
  assert.deepEqual(gridRows(open([saved("a", "Qara", "S", 5), saved("b", "Qara", "M", 6), saved("c", "Ağ", "S", 7), saved("d", "Ağ", "M", 8, { isActive: false })])).map((item) => item.isActive), [true, true, true, false]);
});

test("stock: a new option is empty until it is typed; the one number fills new and untouched options only", () => {
  let state = change(open([saved("a", "Qara", "S", 5)]), { sizes: ["S", "M", "L"] });
  assert.deepEqual(stocks(state), ["Qara / S=5", "Qara / M=null", "Qara / L=null"]);
  state = { ...state, same: "10" };
  assert.deepEqual(stocks(state), ["Qara / S=5", "Qara / M=10", "Qara / L=10"], "the saved stock is not touched");
  state = { ...state, text: { [rowKey(gridRows(state)[2])]: { quantity: "3" } } };
  state = { ...change(state, { colours: ["Qara", "Ağ"] }), same: "12" };
  assert.deepEqual(stocks(state), ["Qara / S=5", "Qara / M=12", "Qara / L=3", "Ağ / S=12", "Ağ / M=12", "Ağ / L=12"], "a colour added later gets the number too");
  assert.deepEqual(stocks(writeStockToAll(state)), ["Qara / S=12", "Qara / M=12", "Qara / L=12", "Ağ / S=12", "Ağ / M=12", "Ağ / L=12"], "V30 writes to the saved ones too");
  for (const bad of ["", "1.5", "-1", "abc"]) assert.equal(payloadRows({ ...state, same: bad })[1].quantity, null, bad);
  assert.equal(payloadRows({ ...state, same: "0" })[1].quantity, 0, "a typed 0 is a real answer");
});

test("a copy has empty stock fields and no ids; a missing combination stays missing", () => {
  const source = { name: "K", description: null, categoryId: null, brandId: null, price: "20", discountPrice: null, images: [], variants: [saved("a", "Qara", "S", 5), saved("b", "Qara", "M", 6), saved("c", "Ağ", "S", 7)].map((variant) => ({ ...variant, options: variant.options as unknown, isActive: true, price: null, discountPrice: null, images: [] })) };
  const state = open(duplicatePrefill(source).variants);
  assert.deepEqual(stocks(state), ["Qara / S=null", "Qara / M=null", "Ağ / S=null"]);
  assert.ok(payloadRows(state).every((row) => !("id" in row)));
  assert.equal(optionProblems(payloadRows(state), { mainPrice: 20, needsSize: false }).text, T.stockNeeded);
  assert.ok(gridRows(state).every((row) => stockText(state, row) === ""));
});

test("sizes are kept in order and the saved rows follow; more than 100 combinations go to the advanced form", () => {
  const state = change(open([saved("a", null, "XL"), saved("b", null, "S")]), { sizes: ["XL", "S", "M"] });
  assert.deepEqual(gridRows(state).map((row) => [row.name, row.id ?? null]), [["S", "b"], ["M", null], ["XL", "a"]]);
  const wide = Array.from({ length: 11 }, (_, index) => saved(`w${index}`, `R${index}`, `${20 + index}`));
  assert.equal(startEditor(wide).mode, "advanced");
  assert.equal(startEditor([saved("a", "Qara", "S", 1, { images: [photo(1)] }), saved("b", "Qara", "M", 1, { images: [photo(2)] })]).mode, "advanced", "different photos for the sizes of one colour");
});

const block = (initial: ExistingVariant[], props: Partial<React.ComponentProps<typeof VendorVariantMatrixEditor>> = {}) => renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial, storeId: STORE, ...props }));
const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? [];

test("markup: a saved product shows its chips with dots, one photo line per colour, one named stock field per option", () => {
  const html = block([saved("a", "Qara", "S", 5), saved("b", "Qara", "M", 6), saved("c", "Ağ", "S", 7)], { isNew: false, mainPrice: 25 });
  assert.equal(tags(html, "button").filter((button) => button.includes('aria-pressed="true"')).length, 6, "Bəli, S M L type, S, M, Qara, Ağ");
  assert.equal(html.split("data-colour-photos").length - 1, 2);
  assert.deepEqual([...html.matchAll(/aria-label="([^"]*: Neçə ədəd var\?)"/g)].map((match) => match[1]), ["Qara, S: Neçə ədəd var?", "Qara, M: Neçə ədəd var?", "Ağ, S: Neçə ədəd var?"]);
  assert.ok(html.includes(`>${T.missing}</span>`) && html.includes(T.writeToAll) && html.includes("Hamısı 25 ₼"));
  assert.ok(!html.includes('name="quantity"'), "no second place for stock");
  assert.ok(!/Satışda aktiv|Tətbiq et|Daha çox|variant/.test(html.replace(/name="variants[^"]*"|&quot;|value="[^"]*"/g, "")), "old words are gone");
});

test("markup: wrong fields are red only after a refused save; V19 / V20 stand in their step; extras open on an error inside", () => {
  const initial = [saved("a", "Qara", "S", 5)].map(({ id: _id, ...variant }) => { void _id; return { ...variant, inventory: [{ lowStockThreshold: 5 }] }; });
  assert.ok(!block(initial).includes("aria-invalid"));
  const html = block(initial, { showProblems: true });
  assert.equal(tags(html, "input").filter((input) => input.includes('aria-invalid="true"')).length, 1);
  assert.ok(html.includes(T.stockNeeded));
  assert.ok(block([], { requiresSize: true, showProblems: true }).includes(T.sizeNeeded.replace(/“|”/g, (quote) => quote)));
  const discount = block([saved("a", "Qara", "S", 5, { discountPrice: 40 })], { isNew: false, showProblems: true, mainPrice: 25 });
  assert.ok(discount.includes(T.extrasClose) && discount.includes('aria-invalid="true"'));
  const own = block([saved("a", "Qara", "S", 5, { price: 30 })], { isNew: false });
  assert.ok(own.includes(T.extrasClose), "an option with its own price opens the extra part");
});

test("markup: V28 only for a seller near the limit; V26 for letters in a shoe category; every target is at least 44 px", () => {
  const initial = [saved("a", "Qara", "S", 5)];
  assert.ok(block(initial, { isNew: false, plan: { used: 2850, limit: 3000 } }).includes("Paketinizdə daha 150 seçim yeri qalıb."));
  assert.ok(!block(initial, { isNew: false, plan: { used: 100, limit: 3000 } }).includes("Paketinizdə"));
  assert.ok(!block(initial, { isNew: false }).includes("Paketinizdə"));
  assert.ok(block(initial, { isNew: false, categoryName: "Kişi ayaqqabısı" }).includes(T.notForShoes));
  for (const html of [block([]), block([], { requiresSize: true }), block(initial, { isNew: false })]) {
    for (const button of tags(html, "button")) assert.match(button, /min-h-11|min-h-12|min-h-14|min-h-\[46px\]|h-14/, button);
  }
});

test("summary in the save bar: the words on the page, a delayed copy for the screen reader", () => {
  const html = renderToStaticMarkup(createElement(OptionSummaryLine, { summary: optionSummary(payloadRows({ ...open([saved("a", "Qara", "S", 5), saved("b", "Qara", "M", 6)]) })) }));
  assert.ok(html.includes("<b>2 seçim:</b> Qara × S, M · <b>cəmi 11 ədəd</b>"));
  assert.ok(html.includes("Şəkli yoxdur: Qara"));
  assert.match(html, /<p aria-live="polite" class="sr-only"><\/p>/);
  assert.equal(renderToStaticMarkup(createElement(OptionSummaryLine, { summary: null })), "");
});
