/** VARIANTS-UX-1 commit 7: the advanced form has a way back to the simple one (V31) and 44 px buttons. No database. */
import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantEditor from "../components/vendor-variant-editor";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { fromAdvanced, payloadRows, startEditor, toAdvancedInitial, type AdvancedRow, type SimpleState } from "../lib/variant-editor-state";
import type { ExistingVariant } from "../lib/variant-matrix";
import { VARIANTS_UX_TEXT as T } from "../lib/variants-ux-text";

// tsx compiles the components' JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;
const saved = (id: string, options: Record<string, string>, quantity = 3, extra: Partial<ExistingVariant> = {}): ExistingVariant => ({ id, name: Object.values(options).join(" / "), options, isActive: true, sku: null, price: null, discountPrice: null, images: [], inventory: [{ quantity, lowStockThreshold: 5 }], ...extra });
/** What the advanced form holds for these variants (its own conversion). */
const advanced = (variants: ExistingVariant[], change: (row: AdvancedRow) => Partial<AdvancedRow> = () => ({})): AdvancedRow[] => variants.map((variant) => {
  const row: AdvancedRow = { ...(variant.id ? { id: variant.id } : {}), name: variant.name, sku: variant.sku ?? "", options: variant.options as Record<string, string>, isActive: variant.isActive !== false, price: variant.price == null ? "" : String(variant.price), discountPrice: variant.discountPrice == null ? "" : String(variant.discountPrice), images: variant.images ?? [], quantity: String(variant.inventory?.[0]?.quantity ?? ""), threshold: String(variant.inventory?.[0]?.lowStockThreshold ?? 5) };
  return { ...row, ...change(row) };
});
const COLOURS = [saved("a", { Rəng: "qara", Ölçü: "xl" }, 7, { price: "30" }), saved("b", { Rəng: "qara", Ölçü: "2XL" }, 5), saved("c", { Rəng: "göy", Ölçü: "xl" }, 3, { isActive: false })];

test("simple -> advanced -> simple: nothing is lost, also an empty stock and old spellings", () => {
  const state = (startEditor(COLOURS) as { state: SimpleState }).state;
  const back = fromAdvanced(advanced(toAdvancedInitial(state)), COLOURS);
  assert.ok(back);
  assert.deepEqual(payloadRows(back), payloadRows(state));
  // VARIANTS-SIMPLE-1: an empty stock comes back as an empty box, with its colour and size still chosen.
  const fresh = fromAdvanced([{ name: "Qara / S", sku: "", options: { Rəng: "Qara", Ölçü: "S" }, isActive: true, price: "", discountPrice: "", images: [], quantity: "", threshold: "5" }], []);
  assert.deepEqual([fresh!.colours, fresh!.sizes, payloadRows(fresh!)], [["Qara"], ["S"], []]);
});

test("what was typed in the advanced form comes along; a switched-off saved row goes back as it was saved", () => {
  const rows = advanced(COLOURS, (row) => (row.id === "a" ? { quantity: "20", price: "1,250", sku: "k-9" } : row.id === "c" ? { quantity: "99" } : {}));
  const sent = payloadRows(fromAdvanced(rows, COLOURS)!);
  const find = (id: string) => sent.find((row) => row.id === id)!;
  assert.deepEqual([find("a").quantity, find("a").price, find("a").sku], [20, "1,250", "k-9"]);
  assert.deepEqual([find("c").isActive, find("c").quantity], [false, 3]);
});

test("the way back is offered only when the options fit the simple form", () => {
  const button = (variants: ExistingVariant[]) => renderToStaticMarkup(createElement(VendorVariantEditor, { initial: variants, storeId: "store-1", simpleOf: (rows) => fromAdvanced(rows, variants), onSimple: () => undefined })).includes(T.toSimple);
  assert.equal(button(COLOURS), true);
  assert.equal(button([saved("m", { Material: "Pambıq", Ölçü: "S" })]), false);
  assert.equal(button([saved("m", { Yaddaş: "64 GB" })]), false);
  const block = renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial: [saved("m", { Yaddaş: "64 GB" })], storeId: "store-1", isNew: false }));
  assert.ok(block.includes(T.title) && block.includes("Bu məhsulun seçimləri köhnə qaydada saxlanıb.") && !block.includes(T.toSimple));
});

test("every button of the advanced form is at least 44 px", () => {
  const html = renderToStaticMarkup(createElement(VendorVariantEditor, { initial: COLOURS, storeId: "store-1", simpleOf: (rows) => fromAdvanced(rows, COLOURS), onSimple: () => undefined }));
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.ok(buttons.length > 20);
  for (const button of buttons) assert.match(button, /min-h-11|min-h-12|\bh-11\b/, button);
});
