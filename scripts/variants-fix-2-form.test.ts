/**
 * VARIANTS-FIX-2 commits 2 and 3 (owner decisions 2026-12-25): every colour has its own sizes in the form; a colour without a size
 * next to colours with sizes, a size without a colour and a colour without any number are refused with a clear sentence, in the
 * form, the save and the publish checks (the import refused uneven rows before: scripts/size-2-s7a-3.test.ts). No database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { getProductPublicationBlockers } from "../lib/admin-store-product-publishing";
import { createStoreProduct } from "../lib/store-product-create";
import { unevenOptionErrors } from "../lib/uneven-options";
import { copyFirstColour, gridRows, hiddenOptions, payloadRows, rebuild, rowKey, setMainColour, startEditor, stockText, typeStock, type SavedOption, type SimpleState } from "../lib/variant-editor-state";
import { optionProblems } from "../lib/variant-form-check";
import { VARIANTS_FIX_2_TEXT as X } from "../lib/variants-fix-2-text";
import { variantsEnabledError } from "../lib/vendor-product-patch";

(globalThis as { React?: unknown }).React = React;
const STORE = "store-1";
const saved = (id: string, colour: string | null, size: string | null, quantity = 3, isActive = true): SavedOption => ({
  id, name: [colour, size].filter(Boolean).join(" / "), options: { ...(colour ? { Rəng: colour } : {}), ...(size ? { Ölçü: size } : {}) }, isActive, sku: null, price: null, discountPrice: null, images: [], inventory: [{ quantity, lowStockThreshold: 5 }], _count: { orderItems: 0 },
});
const must = (result: ReturnType<typeof rebuild>): SimpleState => { assert.ok(result.ok, JSON.stringify(result)); return (result as { state: SimpleState }).state; };
const open = (initial: SavedOption[]): SimpleState => { const start = startEditor(initial); assert.equal(start.mode, "simple"); return (start as { state: SimpleState }).state; };
const change = (state: SimpleState, values: Parameters<typeof rebuild>[1]) => must(rebuild(state, values, STORE));
const type = (state: SimpleState, values: Record<string, string>) => typeStock(state, Object.fromEntries(gridRows(state).filter((row) => row.name in values).map((row) => [rowKey(row), values[row.name]])), STORE);
const brief = (state: SimpleState) => payloadRows(state).map((row) => `${row.name}=${row.quantity}${row.isActive ? "" : " off"}`);
const block = (initial: SavedOption[]) => renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial, storeId: STORE, isNew: false }));
const NO_SIZE = "Bej rənginin ölçüsü yoxdur. Ölçü əlavə edin. Ölçüsü yoxdursa, “Tək ölçü” seçin.", NO_COLOUR = "M ölçüsünün rəngi yoxdur. Rəng əlavə edin.";
const uneven = [{ name: "Qara / S", options: { Rəng: "Qara", Ölçü: "S" } }, { name: "Bej", options: { Rəng: "Bej" } }];

test("texts T1-T4: exactly as approved on 2026-12-25", () => {
  assert.deepEqual([X.colourWithoutStock("Bej"), X.colourWithoutSize("Bej"), X.sizeWithoutColour("M"), X.publishWithoutStock],
    ["Bej: say yazın və ya bu rəngi çıxarın.", NO_SIZE, NO_COLOUR, "Stok 0-dır. Yayımlamaq üçün ən azı bir xanaya say yazın."]);
});

test("each colour has its own sizes: what is typed is what is sent, no empty combination is made", () => {
  let state = change(change(open([]), { colours: ["Qara"] }), { sizesOf: { qara: ["S", "M"] } });
  state = change(change(state, { colours: ["Qara", "Bej"] }), { sizesOf: { bej: ["XL", "M"] } });
  assert.deepEqual([gridRows(state).map((row) => row.name), state.sizes], [["Qara / S", "Qara / M", "Bej / M", "Bej / XL"], ["S", "M", "XL"]]);
  state = type(state, { "Qara / S": "2", "Qara / M": "3", "Bej / XL": "4" });
  assert.deepEqual(brief(state), ["Qara / S=2", "Qara / M=3", "Bej / XL=4"]);
  assert.deepEqual(brief(typeStock(state, copyFirstColour(state), STORE)), ["Qara / S=2", "Qara / M=3", "Bej / M=3", "Bej / XL=4"], "copied by size, not by place");
  // Another first colour: the typed ones keep their own sizes.
  assert.deepEqual(brief(must(setMainColour(state, "Bej", STORE))), ["Bej / XL=4", "Qara / S=2", "Qara / M=3"]);
});

test("a colour taken out and chosen again keeps its sizes; one saved earlier comes back with its saved sizes and stock", () => {
  const initial = [saved("a", "Qara", "S", 5), saved("b", "Bej", "M", 6, false), saved("c", "Bej", "L", 7, false)];
  assert.deepEqual(brief(change(open(initial), { colours: ["Qara", "Bej"] })), ["Qara / S=5", "Bej / M=6", "Bej / L=7"]);
  const all = [saved("b", "Bej", "M", 6, false), saved("c", "Bej", "L", 7, false)];
  assert.deepEqual(brief(must(setMainColour(open(all), "Bej", STORE))), ["Bej / M=6", "Bej / L=7"], "every option was off");
  const state = change(change(open([saved("a", "Qara", "S"), saved("b", "Bej", "M")]), { colours: ["Qara"] }), { colours: ["Qara", "Bej"] });
  assert.deepEqual(brief(state), ["Qara / S=3", "Bej / M=3"]);
});

test("the live product (colours only): sizes are added per colour, the old stock is asked for again, nothing is lost", () => {
  const initial = [saved("q", "Qara", null, 4), saved("b", "Bej", null, 2)];
  let state = change(open(initial), { sizesOf: { qara: ["S", "M"] } });
  assert.deepEqual(gridRows(state).map((row) => [row.name, stockText(state, row)]), [["Qara / S", ""], ["Qara / M", ""], ["Bej", "2"]]);
  assert.equal(optionProblems(payloadRows(type(state, { "Qara / S": "1" })), { mainPrice: 20, needsSize: false }).text, NO_SIZE);
  state = type(change(state, { sizesOf: { bej: ["Tək ölçü"] } }), { "Qara / S": "1", "Bej / Tək ölçü": "2" });
  assert.deepEqual(brief(state), ["Qara / S=1", "Bej / Tək ölçü=2", "Bej=2 off", "Qara=4 off"]);
  assert.equal(optionProblems(payloadRows(state), { mainPrice: 20, needsSize: false }).text, null);
  assert.ok(hiddenOptions(state, initial).every((item) => item.replaced && !item.gone));
});

test("an uneven saved product opens on cards: every colour with its own size step, Bej's number still in sight", () => {
  const cards = block([saved("a", "Qara", "S", 5), saved("b", "Bej", null, 6)]).split("data-colour-card=").slice(1);
  assert.equal(cards.length, 2);
  for (const card of cards) assert.equal(card.split("Bu rəngin ölçüləri</h3>").length, 2);
  assert.match(cards[1], /data-stock-input[^>]*value="6"/);
});

test("uneven options: one rule; switched-off options, simple, even and other-option products pass", () => {
  assert.deepEqual(unevenOptionErrors(uneven), [NO_SIZE]);
  assert.deepEqual(unevenOptionErrors([{ options: { Color: "Qara", Size: "S" } }, { options: { Ölçü: "M" } }]), [NO_COLOUR]);
  for (const fine of [[], [{ options: { Rəng: "Qara" } }, { options: { Rəng: "Bej" } }], [{ options: { Ölçü: "S" } }], [uneven[0], { ...uneven[1], isActive: false }], [{ options: { Yaddaş: "64 GB" } }, { options: { Yaddaş: "128 GB" } }]]) assert.deepEqual(unevenOptionErrors(fine), []);
});

test("the save (seller and admin), the new product and the publish check refuse it with the same words", async () => {
  assert.equal(variantsEnabledError({ variantsEnabled: true, variants: uneven }), NO_SIZE);
  assert.equal(variantsEnabledError({ variantsEnabled: true, variants: [uneven[0]] }), null);
  const variants = uneven.map((variant) => ({ ...variant, isActive: true, sku: null, price: null, discountPrice: null, images: [], quantity: 3, lowStockThreshold: 5 }));
  const db = new Proxy({}, { get: () => { throw new Error("no database read before the refusal"); } });
  const response = await createStoreProduct(db, { storeId: STORE, actor: { kind: "SELLER", userId: "u" }, body: { name: "Don", description: null, sku: null, categoryId: null, brandId: null, price: 20, discountPrice: null, images: [], status: "DRAFT", variantsEnabled: true, variants } });
  assert.deepEqual([response.status, (await response.json()).error], [422, NO_SIZE]);
  const blockers = getProductPublicationBlockers({ id: "p", name: "Don", description: null, price: "20", discountPrice: null, images: ["/a"], categoryId: "c", category: { isActive: true }, inventory: [], variants: variants.map((variant, index) => ({ ...variant, id: String(index), inventory: [{ variantId: String(index), quantity: 3, reserved: 0 }] })) } as never);
  assert.deepEqual(blockers, [NO_SIZE]);
});
