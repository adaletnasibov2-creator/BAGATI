/**
 * PRODUCT-FORM-SIMPLE-1: colour and size are asked once. First the main product's colour and sizes, then one card per colour; the
 * main colour's card is there by itself and every other colour gets the same sizes. The approved texts, the main colour's
 * rules, what is sent, and the hard rules on the real saves (seller and admin, scripts/product-patch-fake.ts): opening and
 * saving changes nothing, a replaced main colour is only hidden, a saved stock is never handed to another colour.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { handleAdminProductUpdate } from "../lib/admin-product-update";
import { PRODUCT_FORM_SIMPLE_TEXT as F } from "../lib/product-form-simple-text";
import { duplicatePrefill } from "../lib/seller-panel-3";
import { SIZE_1_TEXT } from "../lib/size-requirement";
import { variantsWithChangedStock } from "../lib/stock-changes";
import { gridRows, hiddenOptions, oldestFirst, payloadRows, rebuild, rowKey, setMainColour, startEditor, stockText, typeStock, type SavedOption, type SimpleState } from "../lib/variant-editor-state";
import { VARIANTS_UX_TEXT as T } from "../lib/variants-ux-text";
import { runVendorProductPatch, vendorProductPatchSchema } from "../lib/vendor-product-patch";
import { adminBody, patchWorld } from "./product-patch-fake";

(globalThis as { React?: unknown }).React = React;
const STORE = "store-1";
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const photo = (n: number) => `/uploads/vendors/${STORE}/0000000${n}-0000-0000-0000-000000000000.jpg`;
const saved = (id: string, colour: string | null, size: string | null, quantity: number, more: Partial<SavedOption> = {}): SavedOption => ({
  id, name: [colour, size].filter(Boolean).join(" / "), options: { ...(colour ? { Rəng: colour } : {}), ...(size ? { Ölçü: size } : {}) }, isActive: true, sku: null, price: null, discountPrice: null, images: [], inventory: [{ quantity, lowStockThreshold: 5 }], _count: { orderItems: 0 }, ...more,
});
const open = (initial: SavedOption[]): SimpleState => { const start = startEditor(oldestFirst(initial)); assert.equal(start.mode, "simple"); return (start as { state: SimpleState }).state; };
const must = (result: ReturnType<typeof rebuild>): SimpleState => { assert.ok(result.ok, JSON.stringify(result)); return (result as { state: SimpleState }).state; };
const change = (state: SimpleState, values: Parameters<typeof rebuild>[1]) => must(rebuild(state, values, STORE));
const main = (state: SimpleState, colour: string) => must(setMainColour(state, colour, STORE));
const type = (state: SimpleState, values: Record<string, string>) => typeStock(state, Object.fromEntries(gridRows(state).filter((row) => row.name in values).map((row) => [rowKey(row), values[row.name]])), STORE);
const brief = (state: SimpleState) => payloadRows(state).map((row) => `${row.id ?? "new"} ${row.name}=${row.quantity}${row.isActive ? "" : " off"}`);
const block = (initial: SavedOption[], props: Partial<React.ComponentProps<typeof VendorVariantMatrixEditor>> = {}) => renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial, storeId: STORE, ...props }));
const sends = (html: string) => /name="variantsEnabled" value="(true|false)"/.exec(html)?.[1];

test("texts: exactly as approved on 2026-12-16", () => {
  // PRODUCT-FORM-SIMPLE-2 T1 (owner, 2026-12-16): the block's title is now "Rəng, ölçü və stok", and Z3 names it.
  assert.deepEqual([T.title, ...Object.values(F), T.toAdvanced, SIZE_1_TEXT.noVariants], [
    "Rəng, ölçü və stok", "Məhsulun rəngi", "Məhsulun ölçüləri", "Bu rəngin ölçüləri", "Rəngi və ya ölçüsü yoxdursa, boş saxlayın.", "Başqa rəngi də varsa, əlavə edin. Hər rəngin öz ölçülərini seçin.", "+ Başqa rəng əlavə et", "Bu rəngi çıxar",
    "Yaddaş və ya material əlavə et", "Bu kateqoriyada ölçü göstərilməlidir. “Rəng, ölçü və stok” bölməsində ölçüləri seçin (bir ölçüdürsə “Tək ölçü”).",
  ]);
});

// ---- The main colour -------------------------------------------------------------------------------------------------

test("main colour and sizes once: its card is there by itself; another colour chooses its own sizes (VARIANTS-FIX-2)", () => {
  let state = change(main(open([]), "Qara"), { sizes: ["S", "M"] });
  assert.deepEqual(gridRows(state).map((row) => row.name), ["Qara / S", "Qara / M"]);
  state = change(type(state, { "Qara / S": "4" }), { colours: [...state.colours, "Qırmızı"] });
  assert.deepEqual(gridRows(state).map((row) => row.name), ["Qara / S", "Qara / M", "Qırmızı"]);
  state = change(state, { sizesOf: { qırmızı: ["S", "M"] } });
  assert.deepEqual(gridRows(state).map((row) => [row.name, stockText(state, row)]), [["Qara / S", "4"], ["Qara / M", ""], ["Qırmızı / S", ""], ["Qırmızı / M", ""]]);
  assert.deepEqual(brief(type(state, { "Qırmızı / M": "0" })), ["new Qara / S=4", "new Qırmızı / M=0"], "empty = does not exist, 0 = sold out");
});

test("a wrong first tap costs nothing: numbers, prices and photos of options never saved go along with the new main colour", () => {
  let state = type(change(main(open([]), "Ağ"), { sizes: ["S", "M"], colourPhotos: { Ağ: [photo(1)] } }), { "Ağ / S": "4", "Ağ / M": "0" });
  const key = rowKey(gridRows(state)[0]);
  state = { ...state, text: { ...state.text, [key]: { ...state.text[key], price: "30" } } };
  const right = main(state, "Qara");
  assert.deepEqual(brief(right), ["new Qara / S=4", "new Qara / M=0"]);
  assert.deepEqual(payloadRows(right).map((row) => [row.price, row.images]), [[30, [photo(1)]], [null, [photo(1)]]]);
  assert.deepEqual(brief(main(main(state, "Ağ"), "Qara")), ["new Qara / S=4", "new Qara / M=0"], "also when the wrong colour was switched off first");
  // Sizes and numbers first, the colour afterwards.
  assert.deepEqual(brief(main(type(change(open([]), { sizes: ["S"] }), { S: "7" }), "Boz")), ["new Boz / S=7"]);
});

test("a colour that already has a card becomes the main one; the main one taken away leaves its place to the next", () => {
  const state = type(change(open([]), { colours: ["Qara", "Boz"], sizes: ["S"] }), { "Qara / S": "1", "Boz / S": "2" });
  assert.deepEqual([main(state, "Boz").colours, brief(main(state, "Boz"))], [["Boz", "Qara"], ["new Boz / S=2", "new Qara / S=1"]]);
  assert.deepEqual([main(state, "Qara").colours, brief(main(state, "Qara"))], [["Boz"], ["new Boz / S=2"]], "Qara's number is never added to Boz");
});

test("a saved product: the replaced main colour keeps its own stock, is named and can come back; nothing is handed on", () => {
  const initial = [saved("q-s", "Qara", "S", 5), saved("q-m", "Qara", "M", 6)];
  const state = main(type(open(initial), { "Qara / S": "9" }), "Boz");
  assert.ok(gridRows(state).every((row) => stockText(state, row) === ""));
  assert.deepEqual(brief(state), ["q-s Qara / S=5 off", "q-m Qara / M=6 off"]);
  assert.deepEqual(hiddenOptions(state, initial).map((item) => [item.name, item.stock, item.gone]), [["Qara, S", 5, true], ["Qara, M", 6, true]]);
  assert.deepEqual(brief(main(state, "Qara")), ["q-s Qara / S=9", "q-m Qara / M=6"], "the same saved options again");
  // Sizes only, saved: a colour chosen later starts empty (the block shows the old numbers, S5).
  const sizes = main(open([saved("s", null, "S", 3)]), "Boz");
  assert.deepEqual(brief(sizes), ["s S=3 off"]);
});

test("the main colour of a saved product is its oldest option on sale, as on the buyer's page; a copy keeps it", () => {
  const at = (minute: number) => ({ createdAt: `2026-12-01T10:0${minute}:00.000Z` });
  const initial = [saved("c", "Boz", "S", 1, at(3)), saved("b", "Qara", "S", 2, at(2)), saved("a", "Ağ", "S", 3, { ...at(1), isActive: false })];
  assert.deepEqual(open(initial).colours, ["Qara", "Boz"], "a switched-off older one is not the main colour");
  assert.deepEqual(oldestFirst([saved("b", "B", null, 1, at(1)), saved("a", "A", null, 1, at(1))]).map((item) => item.id), ["a", "b"], "same moment: by id, as the buyer's page");
  assert.deepEqual(oldestFirst([saved("z", "Z", null, 1), saved("a", "A", null, 1, at(1))]).map((item) => item.id), ["z", "a"], "without a date the order stays");
  const copy = duplicatePrefill({ name: "X", description: null, categoryId: null, brandId: null, price: 1, discountPrice: null, images: [], variants: initial as never }).variants;
  assert.deepEqual(copy.map((item) => item.name), ["Qara / S", "Boz / S"]);
  assert.ok(read("app/(customer)/products/[productId]/page.tsx").includes('variants: { where: { isActive: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }]'));
});

// ---- The block -------------------------------------------------------------------------------------------------------

test("markup: one place for the main colour, the sizes on every colour card; the main card has no way out, every other card has", () => {
  const html = block([saved("a", "Qara", "S", 5), saved("b", "Boz", "S", 6)], { isNew: false });
  for (const text of [F.mainColour, F.emptyIsFine, F.otherColours, F.addColour]) assert.equal(html.split(text).length - 1, 1, text);
  const cards = html.split("data-colour-card=").slice(1);
  assert.equal(cards.length, 2);
  assert.ok(cards.every((card) => card.split(F.colourSizes + "</h3>").length === 2) && !html.includes(F.mainSizes));
  assert.ok(cards[0].startsWith('"Qara"') && !cards[0].includes(F.takeOut) && cards[1].includes(`>${F.takeOut}</button>`));
  assert.equal((html.match(/aria-pressed="true"[^>]*><span aria-hidden="true"/g) ?? []).length, 1, "one main colour is chosen");
  for (const gone of ["Bəli", "Xeyr", "1. ", "2. ", "3. ", "Hansı"]) assert.ok(!html.includes(`>${gone}`), gone);
  assert.ok(!block([saved("a", "Qara", null, 5)], { isNew: false }).includes(F.otherColours), "no sizes: the sentence about sizes is not shown");
});

test("nothing chosen: one plain stock box, no options sent, no way to add other colours; a size category has no plain stock", () => {
  const html = block([]);
  assert.equal(sends(html), "false");
  assert.ok(html.includes('name="quantity"') && html.includes(F.emptyIsFine) && !html.includes(F.addColour) && !html.includes("data-colour-card"));
  const size = block([], { requiresSize: true });
  assert.equal(sends(size), "true");
  assert.ok(!size.includes('name="quantity"') && !size.includes(F.emptyIsFine), "the size may not stay empty there");
  assert.equal(sends(block([saved("a", "Qara", null, 5)], { isNew: false })), "true");
  assert.equal(sends(block([saved("a", "Qara", null, 5, { isActive: false })], { isNew: false })), "false");
});

test("the older form (a second colour and size question): no link for clothes, shoes, a size category or once there is a size", () => {
  const link = `>${T.toAdvanced}</button>`;
  for (const categoryName of ["", "Telefonlar", "Çantalar"]) assert.ok(block([], { categoryName }).includes(link), categoryName);
  for (const categoryName of ["Qadın geyimi", "Uşaq geyimi", "Kişi ayaqqabısı"]) assert.ok(!block([], { categoryName }).includes(link), categoryName);
  assert.ok(!block([], { requiresSize: true }).includes(link));
  assert.ok(block([saved("a", "Qara", null, 5)], { isNew: false }).includes(link), "a phone with colours can still get memory");
  assert.ok(!block([saved("a", "Qara", "S", 5)], { isNew: false }).includes(link));
  // Saved memory or material: the older form itself, as before.
  assert.ok(block([{ ...saved("m", null, null, 2), name: "64 GB", options: { Yaddaş: "64 GB" } }], { isNew: false }).includes("Variant kombinasiyalarını yarat"));
});

test("both forms: the block stands between the product's own fields and the price, once", () => {
  for (const path of ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"]) {
    const source = read(path), at = (text: string) => { const index = source.indexOf(text); assert.ok(index > 0, text); return index; };
    assert.equal(source.split("<VendorVariantMatrixEditor ").length - 1, 1, path);
    assert.ok(at('title="Ümumi məlumat"') < at("<VendorVariantMatrixEditor ") && at("<VendorVariantMatrixEditor ") < at("title={P3.priceSection}"), path);
  }
});

// ---- Hard rules: real saves on the in-memory database ------------------------------------------------------------------

type World = ReturnType<typeof patchWorld>;
const world = () => patchWorld({ stores: [{ id: STORE, plan: "basic" }], products: [{ id: "p1", storeId: STORE, status: "DRAFT" }], variants: [["q-s", "Qara", "S", 5], ["q-m", "Qara", "M", 6], ["b-s", "Boz", "S", 3]].map(([id, colour, size, quantity]) => ({ id: String(id), productId: "p1", colour: String(colour), size: String(size), quantity: Number(quantity) })) });
const page = (w: World) => structuredClone(w.state.variants).map((v) => ({ ...v, inventory: structuredClone(w.state.inventory.filter((row) => row.variantId === v.id)) })) as unknown as SavedOption[];
const stock = (w: World) => Object.fromEntries(w.state.inventory.map((row) => [row.variantId, row.quantity]));
const SAVES: Array<[string, (w: World, state: SimpleState, loaded: SavedOption[]) => Promise<void>]> = [
  ["seller", async (w, state, loaded) => {
    const { categoryParentId: _drop, ...rest } = adminBody(w, "p1", () => variantsWithChangedStock(payloadRows(state), loaded)); void _drop;
    const values = vendorProductPatchSchema.parse(JSON.parse(JSON.stringify({ ...rest, status: "DRAFT" })));
    await runVendorProductPatch(w.db as never, { storeId: STORE, productId: "p1", values, isOwnedImage: () => true, actorUserId: "seller-1" });
  }],
  ["admin", async (w, state, loaded) => {
    const body = adminBody(w, "p1", () => variantsWithChangedStock(payloadRows(state), loaded));
    const response = await handleAdminProductUpdate("p1", { requireAdmin: async () => ({ id: "admin-1" }), csrf: () => null, readBody: async () => ({ body: JSON.parse(JSON.stringify(body)) }), db: w.db, isOwnedImage: () => true, onSaved: () => undefined });
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  }],
];

for (const [who, save] of SAVES) {
  test(`${who}: opening and saving changes no option, no stock and writes no stock line`, async () => {
    const w = world(), loaded = page(w), before = JSON.stringify([w.state.variants, w.state.inventory]);
    await save(w, open(loaded), loaded);
    assert.equal(JSON.stringify([w.state.variants, w.state.inventory]), before);
    assert.equal(w.state.adjustments.length, 0);
  });

  test(`${who}: only another place for the same colour (Boz becomes the main one): nothing changes in the database`, async () => {
    const w = world(), loaded = page(w), numbers = stock(w);
    await save(w, main(open(loaded), "Boz"), loaded);
    assert.deepEqual([w.state.variants.map((v) => [v.id, v.isActive]), stock(w), w.state.adjustments.length], [[["q-s", true], ["q-m", true], ["b-s", true]], numbers, 0]);
  });

  test(`${who}: the main colour replaced on a saved product: the old options stay with their stock, only hidden`, async () => {
    const w = world(), loaded = page(w), numbers = stock(w);
    await save(w, type(main(open(loaded), "Mavi"), { "Mavi / S": "2" }), loaded);
    assert.deepEqual(w.state.variants.map((v) => [v.name, v.isActive]), [["Qara / S", false], ["Qara / M", false], ["Boz / S", true], ["Mavi / S", true]]);
    for (const id of Object.keys(numbers)) assert.equal(stock(w)[id], numbers[id], id);
  });
}

test("hard rule: the saves, orders, checkout, import, prices and the database are the old files", () => {
  const BASE = "365db77";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  let end = "";
  try { git("cat-file", "-e", `${BASE}^{commit}`); end = git("log", "-1", "--format=%H", "--grep=^PRODUCT-FORM-SIMPLE-1", `${BASE}..HEAD`).trim(); } catch { return; }
  // The working files until the first commit; afterwards this task's own commit, so a later task never fails it.
  const changed = git("diff", "--name-only", "--no-renames", ...(end ? [BASE, end] : [BASE])).split("\n").filter((path) => path && !path.startsWith("scripts/"));
  const allowed = ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx", "components/vendor-variant-matrix-editor.tsx", "lib/product-form-simple-text.ts", "lib/seller-panel-3.ts", "lib/size-requirement.ts", "lib/variant-editor-state.ts", "lib/variants-ux-text.ts"];
  assert.deepEqual(changed.filter((path) => !allowed.includes(path)), []);
});
