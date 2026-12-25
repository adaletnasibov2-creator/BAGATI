/**
 * VARIANTS-SIMPLE-1: colours, sizes, one card per colour with number boxes. The texts, what a save would hide and when it is
 * asked, and the hard rules: saved options are kept, only hidden, never deleted; a stock changes only when a number is
 * typed; a sale made while the page is open is never overwritten; orders are not touched. The saves run the real request
 * schemas and update function (seller and admin) on the in-memory database of scripts/product-patch-fake.ts.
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
import { variantsWithChangedStock } from "../lib/stock-changes";
import { bringBack, gridRows, hiddenOptions, payloadRows, rebuild, rowKey, startEditor, stockText, typeStock, type SavedOption, type SimpleState } from "../lib/variant-editor-state";
import { VARIANTS_SIMPLE_TEXT as S } from "../lib/variants-simple-text";
import { VARIANTS_UX_TEXT } from "../lib/variants-ux-text";
import { runVendorProductPatch, VendorProductPatchError, vendorProductPatchSchema } from "../lib/vendor-product-patch";
import { adminBody, patchWorld } from "./product-patch-fake";

(globalThis as { React?: unknown }).React = React;
const STORE = "store-1";
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const saved = (id: string, colour: string | null, size: string | null, quantity: number, orders = 0, isActive = true): SavedOption => ({
  id, name: [colour, size].filter(Boolean).join(" / "), options: { ...(colour ? { Rəng: colour } : {}), ...(size ? { Ölçü: size } : {}) }, isActive, sku: null, price: null, discountPrice: null, images: [], inventory: [{ quantity, lowStockThreshold: 5 }], _count: { orderItems: orders },
});
const open = (initial: SavedOption[]): SimpleState => { const start = startEditor(initial); assert.equal(start.mode, "simple"); return (start as { state: SimpleState }).state; };
const change = (state: SimpleState, values: Parameters<typeof rebuild>[1]): SimpleState => { const result = rebuild(state, values, STORE); assert.ok(result.ok); return (result as { state: SimpleState }).state; };
const type = (state: SimpleState, values: Record<string, string>) => typeStock(state, Object.fromEntries(gridRows(state).filter((row) => row.name in values).map((row) => [rowKey(row), values[row.name]])), STORE);
const brief = (state: SimpleState) => payloadRows(state).map((row) => `${row.id ?? "new"} ${row.name}=${row.quantity}${row.isActive ? "" : " off"}`);
const hiddenBrief = (state: SimpleState, initial: SavedOption[]) => hiddenOptions(state, initial).map((item) => `${item.name}: ${item.stock}/${item.orders}${item.replaced ? " replaced" : ""}${item.gone ? " gone" : ""}`);

test("texts: S1-S12 exactly as approved", () => {
  assert.deepEqual([S.emptyMeans, S.sameForAll, S.write, S.copyToColours, S.before(4), S.willHide("Boz, S; Boz, M"), S.bringBack, S.hideTitle, S.hideStock("Boz, S", 3), S.hideSold("Boz, M"), S.ordersKept, S.keep, S.hide, S.noNumber, S.total(5)], [
    "Olmayanı boş saxlayın. Bitibsə, 0 yazın.", "Hamısına eyni say", "Yaz", "Bütün rənglərə də yaz", "Əvvəl cəmi 4 ədəd idi. İndi yenidən yazın.", "Yadda saxlayandan sonra saytda görünməyəcək: Boz, S; Boz, M", "Geri qaytar",
    "Bunlar saytda görünməsin?", "Boz, S: 3 ədəd", "Boz, M: satılıb", "Köhnə sifarişlər dəyişməyəcək.", "Saytda qalsın", "Gizlət", "Ən azı bir xanaya say yazın.", "Cəmi 5 ədəd",
  ]);
  for (const gone of ["gizlədiləcək", "Olmayanı seç", "seçim:", "Hər birindən"]) assert.ok(!read("components/vendor-variant-matrix-editor.tsx").includes(gone), gone);
});

// ---- What the save would hide ----------------------------------------------------------------------------------------

const THREE = [saved("v1", "Qara", null, 4, 1), saved("v2", "Qırmızı", null, 0), saved("v3", "Boz", null, 0, 2)];

test("the owner's case: sizes added to a product saved with colours only: the colours are replaced, not lost", () => {
  let state = change(open(THREE), { sizes: ["S", "M"] });
  assert.deepEqual(hiddenBrief(state, THREE), ["Qara: 4/1 replaced gone", "Qırmızı: 0/0 replaced gone", "Boz: 0/2 replaced gone"]);
  assert.ok(gridRows(state).every((row) => stockText(state, row) === ""), "the old 4 pieces are never spread by the page itself");
  state = type(state, { "Qara / S": "1", "Qara / M": "3" });
  assert.deepEqual(hiddenBrief(state, THREE), ["Qara: 4/1 replaced", "Qırmızı: 0/0 replaced gone", "Boz: 0/2 replaced gone"], "Qara has a number: nothing is lost");
  assert.deepEqual(brief(state), ["new Qara / S=1", "new Qara / M=3", "v1 Qara=4 off", "v2 Qırmızı=0 off", "v3 Boz=0 off"]);
  assert.deepEqual(brief(change(state, { sizes: [] })), brief(open(THREE)), "without the sizes everything is as it was saved");
});

test("a removed colour: every option of it by name; brought back with its saved stock; a new option needs no word", () => {
  const initial = [saved("a", "Qara", "S", 5), saved("b", "Boz", "S", 3), saved("c", "Boz", "M", 0, 4), saved("d", "Boz", "L", 7, 0, false)];
  const start = open(initial);
  let state = change(start, { colours: ["Qara"] });
  assert.deepEqual(hiddenBrief(state, initial), ["Boz, S: 3/0 gone", "Boz, M: 0/4 gone"], "an option that was already hidden is not named");
  const back = bringBack(state, hiddenOptions(state, initial), STORE);
  assert.ok(back);
  assert.deepEqual(hiddenOptions(back, initial), []);
  assert.deepEqual(brief(back), ["a Qara / S=5", "b Boz / S=3", "c Boz / M=0", "d Boz / L=7 off"]);
  state = change(start, { colours: [...start.colours, "Mavi"] });
  assert.deepEqual([hiddenOptions(state, initial), brief(state)], [[], brief(start)]);
});

test("sizes taken away altogether, colours added to a product with sizes only, and a full grid", () => {
  const both = [saved("a", "Qara", "S", 5), saved("b", "Qara", "M", 2)];
  const noSize = change(open(both), { sizes: [] });
  assert.deepEqual(hiddenBrief(noSize, both), ["Qara, S: 5/0 replaced gone", "Qara, M: 2/0 replaced gone"]);
  assert.deepEqual(hiddenBrief(type(noSize, { Qara: "7" }), both), ["Qara, S: 5/0 replaced", "Qara, M: 2/0 replaced"]);
  const sizesOnly = [saved("a", null, "S", 5)];
  assert.deepEqual(hiddenBrief(change(open(sizesOnly), { colours: ["Boz"] }), sizesOnly), ["S: 5/0 replaced gone"]);
  const wide = Array.from({ length: 11 }, (_, index) => saved(`r${index}`, `R${index}`, "S", 1));
  const full = change(open(wide), { colours: wide.slice(2).map((_, index) => `R${index + 2}`), sizes: ["S", ...Array.from({ length: 10 }, (_, index) => `X${index}`)] });
  assert.equal(bringBack(full, hiddenOptions(full, wide), STORE), null, "9 colours x 11 sizes and two more: no room, the block says so");
});

// ---- The block and the forms -----------------------------------------------------------------------------------------

test("markup: colours, then sizes, then one card per colour with its photos, boxes and the helper", () => {
  const html = renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial: [saved("a", "Qara", "S", 5), saved("b", "Qara", "M", 6), saved("c", "Ağ", "S", 7)], storeId: STORE, isNew: false }));
  const at = (text: string) => { const index = html.indexOf(text); assert.ok(index > 0, text); return index; };
  // PRODUCT-FORM-SIMPLE-1: the same order, with the titles of the main product.
  assert.ok(at("Məhsulun rəngi") < at("Bu rəngin ölçüləri") && at("Bu rəngin ölçüləri") < at(">Neçə ədəd var?<") && at(">Neçə ədəd var?<") < at(S.emptyMeans));
  const cards = html.split("data-colour-card=").slice(1);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map((card) => (card.match(/data-stock-input/g) ?? []).length), [2, 1], "VARIANTS-FIX-2: each colour has its own sizes");
  for (const card of cards) assert.ok(card.includes("data-colour-photos"));
  assert.ok(cards[0].includes(S.sameForAll));
  assert.ok(cards[0].includes(S.copyToColours) && !cards[1].includes(S.copyToColours));
  assert.ok(!html.includes("data-will-hide") && !html.includes("data-stock-before") && !html.includes("<dialog"), "an untouched product says nothing about hiding");
});

test("question: never at a tap; once, after every other check and right before the request; only stock or old orders", () => {
  const block = read("components/vendor-variant-matrix-editor.tsx"), editor = read("components/vendor-product-editor.tsx");
  assert.ok(!block.includes("window.confirm"));
  assert.equal(block.split("await confirm(").length - 1, 1);
  assert.ok(block.includes("const matters = (item: HiddenOption) => item.gone && (item.stock > 0 || item.orders > 0);") && block.includes("const list = hidden.filter(matters);"));
  const order = ["optionProblems(variants", "VARIANTS_FIX_1_TEXT.untickConfirm", "VARIANTS_FIX_2_TEXT.publishWithoutStock", "await confirmHidden.current?.()) === false) { setBusy(false); return; }", "variants = variantsWithChangedStock(", "method: \"PATCH\""].map((text) => { const index = editor.indexOf(text); assert.ok(index > 0, text); return index; });
  assert.deepEqual(order, [...order].sort((left, right) => left - right));
  // Both edit pages send how often an option was ordered; nothing else of an order is read.
  for (const path of ["app/api/vendor/[storeId]/products/[productId]/route.ts", "app/api/admin/products/[productId]/route.ts"]) assert.ok(read(path).includes("variants: { include: { inventory: true, _count: { select: { orderItems: true } } } }"), path);
});

// ---- Hard rules: real saves on the in-memory database ------------------------------------------------------------------

type World = ReturnType<typeof patchWorld>;
const world = () => patchWorld({ stores: [{ id: STORE, plan: "basic" }], products: [{ id: "p1", storeId: STORE, status: "DRAFT" }], variants: [["q-s", "Qara", "S", 5], ["q-m", "Qara", "M", 6], ["b-s", "Boz", "S", 3], ["b-m", "Boz", "M", 0]].map(([id, colour, size, quantity]) => ({ id: String(id), productId: "p1", colour: String(colour), size: String(size), quantity: Number(quantity) })) });
const page = (w: World) => structuredClone(w.state.variants).map((v) => ({ ...v, inventory: structuredClone(w.state.inventory.filter((row) => row.variantId === v.id)) })) as unknown as SavedOption[];
const stock = (w: World) => Object.fromEntries(w.state.inventory.map((row) => [row.variantId, row.quantity]));
const SAVES: Array<[string, (w: World, state: SimpleState, loaded: SavedOption[]) => Promise<string>]> = [
  ["seller", async (w, state, loaded) => {
    const { categoryParentId: _drop, ...rest } = adminBody(w, "p1", () => variantsWithChangedStock(payloadRows(state), loaded)); void _drop;
    const values = vendorProductPatchSchema.parse(JSON.parse(JSON.stringify({ ...rest, status: "DRAFT" })));
    try { await runVendorProductPatch(w.db as never, { storeId: STORE, productId: "p1", values, isOwnedImage: () => true, actorUserId: "seller-1" }); return "200"; }
    catch (error) { if (error instanceof VendorProductPatchError) return error.code; throw error; }
  }],
  ["admin", async (w, state, loaded) => {
    const body = adminBody(w, "p1", () => variantsWithChangedStock(payloadRows(state), loaded));
    const response = await handleAdminProductUpdate("p1", { requireAdmin: async () => ({ id: "admin-1" }), csrf: () => null, readBody: async () => ({ body: JSON.parse(JSON.stringify(body)) }), db: w.db, isOwnedImage: () => true, onSaved: () => undefined });
    const json = await response.json() as { error?: string };
    return response.status === 200 ? "200" : json.error === VARIANTS_UX_TEXT.stockChanged ? "STOCK_CHANGED" : `${response.status} ${JSON.stringify(json)}`;
  }],
];

for (const [who, save] of SAVES) {
  test(`${who}: opening and saving changes no option, no stock and writes no stock line`, async () => {
    const w = world(), loaded = page(w), before = JSON.stringify([w.state.variants, w.state.inventory]);
    assert.equal(await save(w, open(loaded), loaded), "200");
    assert.equal(JSON.stringify([w.state.variants, w.state.inventory]), before);
    assert.equal(w.state.adjustments.length, 0);
  });

  test(`${who}: a colour taken away is only hidden: same ids, same stock; choosing it again brings it back`, async () => {
    const w = world(), loaded = page(w), ids = w.state.variants.map((v) => v.id), numbers = stock(w);
    assert.equal(await save(w, change(open(loaded), { colours: ["Qara"] }), loaded), "200");
    assert.deepEqual(w.state.variants.map((v) => [v.id, v.isActive]), [["q-s", true], ["q-m", true], ["b-s", false], ["b-m", false]]);
    assert.deepEqual([stock(w), w.state.adjustments.length], [numbers, 0]);
    const again = page(w), state = open(again);
    assert.equal(await save(w, change(state, { colours: [...state.colours, "Boz"] }), again), "200");
    assert.deepEqual([w.state.variants.map((v) => v.id), w.state.variants.every((v) => v.isActive), stock(w)], [ids, true, numbers]);
  });

  test(`${who}: another kind of options: the old rows stay with their stock, only hidden; only typed numbers are written`, async () => {
    const w = world(), loaded = page(w), numbers = stock(w);
    const state = type(change(open(loaded), { sizes: [] }), { Qara: "2" });
    assert.equal(await save(w, state, loaded), "200");
    assert.deepEqual(w.state.variants.map((v) => [v.name, v.isActive]), [["Qara / S", false], ["Qara / M", false], ["Boz / S", false], ["Boz / M", false], ["Qara", true]], "Boz without a number is not made");
    for (const id of Object.keys(numbers)) assert.equal(stock(w)[id], numbers[id], id);
    assert.deepEqual(w.state.adjustments.map((row) => [row.previousQuantity, row.newQuantity]), [[0, 2]]);
  });

  test(`${who}: 2 pieces are sold while the page is open: an untouched box keeps the sale; a typed one stops the save`, async () => {
    const w = world(), loaded = page(w), sell = () => { w.state.inventory.find((row) => row.variantId === "q-s")!.quantity = 3; };
    sell();
    assert.equal(await save(w, type(open(loaded), { "Boz / M": "9" }), loaded), "200");
    assert.deepEqual([stock(w)["q-s"], stock(w)["b-m"]], [3, 9]);
    const other = world(), shown = page(other);
    other.state.inventory.find((row) => row.variantId === "q-s")!.quantity = 3;
    const before = JSON.stringify(other.state);
    assert.equal(await save(other, type(open(shown), { "Qara / S": "20" }), shown), "STOCK_CHANGED");
    assert.equal(JSON.stringify(other.state), before);
  });
}

test("1 000 random edits: no saved option is ever missing from what is sent; a stock differs only where a number was typed", () => {
  let seed = 5;
  const random = (max: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * max); };
  const some = (list: string[]) => list.filter(() => random(3) > 0);
  let hiddenSeen = 0, typedSeen = 0;
  for (let round = 0; round < 1000; round++) {
    const colours = [["Qara", "Boz"], ["Qara"], []][random(3)], sizes = colours.length ? [["S", "M"], []][random(2)] : ["S", "M"];
    const initial = (colours.length ? colours : [null]).flatMap((colour) => (sizes.length ? sizes : [null]).map((size) => saved(`${colour}-${size}`, colour, size, random(9), random(2), random(5) > 0)));
    const start = startEditor(initial);
    if (start.mode !== "simple") continue;
    let state = start.state;
    const typed = new Map<string, number>();
    for (let step = 0; step < 4; step++) {
      state = change(state, random(2) ? { colours: some(["Qara", "Boz", "Mavi"]) } : random(2) ? { sizes: some(["S", "M", "L"]) } : { sizesOf: { [["qara", "boz", "mavi"][random(3)]]: some(["S", "M", "L"]) } });
      const rows = gridRows(state);
      if (rows.length && random(2)) { const row = rows[random(rows.length)], value = random(20); typed.set(rowKey(row), value); state = typeStock(state, { [rowKey(row)]: String(value) }, STORE); }
    }
    const sent = payloadRows(state);
    for (const variant of initial) {
      const row = sent.find((item) => item.id === variant.id)!;
      assert.ok(row, `round ${round}: ${variant.id} is sent`);
      const own = variant.inventory![0].quantity!;
      assert.ok(row.quantity === own || (row.isActive && row.quantity === typed.get(rowKey(row))), `round ${round}: ${variant.id} ${own} -> ${row.quantity}`);
      if (row.quantity !== own) typedSeen++;
    }
    for (const row of sent.filter((item) => !item.id)) assert.equal(row.quantity, typed.get(rowKey(row)), `round ${round}: a new option has the typed number`);
    const off = new Set(sent.filter((row) => row.id && !row.isActive).map((row) => row.id));
    assert.deepEqual(hiddenOptions(state, initial).map((item) => item.id).sort(), initial.filter((variant) => variant.isActive && off.has(variant.id)).map((variant) => variant.id).sort(), `round ${round}: everything that will be hidden is named`);
    hiddenSeen += off.size;
  }
  assert.ok(hiddenSeen > 300 && typedSeen > 50, `${hiddenSeen} hidden, ${typedSeen} typed`);
});

test("hard rule: the server's save, checkout, prices, import, orders and the database are the old files", () => {
  assert.ok(!/productVariant\.delete|orderItem\.(update|delete)/.test(read("lib/vendor-product-patch.ts")));
  const BASE = "3b214dd";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  let end = "";
  try { git("cat-file", "-e", `${BASE}^{commit}`); end = git("log", "-1", "--format=%H", "--grep=^VARIANTS-SIMPLE-1", `${BASE}..HEAD`).trim(); } catch { return; }
  // The working files until the first commit; afterwards this task's own commit, so a later task never fails it.
  const changed = git("diff", "--name-only", "--no-renames", ...(end ? [BASE, end] : [BASE])).split("\n").filter((path) => path && !path.startsWith("scripts/"));
  const allowed = ["app/api/admin/products/[productId]/route.ts", "app/api/vendor/[storeId]/products/[productId]/route.ts", "components/use-product-options.tsx", "components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx",
    "components/vendor-variant-matrix-editor.tsx", "components/vendor-variant-stock-grid.tsx", "lib/variant-editor-state.ts", "lib/variant-form-check.ts", "lib/variants-simple-text.ts", "lib/variants-ux-text.ts"];
  assert.deepEqual(changed.filter((path) => !allowed.includes(path)), []);
  // Named for the reader: none of these is in the list above.
  for (const path of ["lib/vendor-product-patch.ts", "lib/admin-product-update.ts", "lib/store-product-create.ts", "lib/stock-changes.ts", "lib/variant-matrix.ts", "lib/product-variants.ts", "lib/product-import.ts", "lib/catalog-import-persistence.ts", "lib/stock-price-batch.ts", "app/api/orders/route.ts", "prisma/schema.prisma", "package.json"]) {
    assert.ok(!changed.includes(path) && read(path).length > 0, path);
  }
  // The two product routes: only the order count of an option was added to what the page reads.
  for (const path of allowed.slice(0, 2)) {
    const now = end ? git("show", `${end}:${path}`).replace(/\r\n/g, "\n") : read(path);
    assert.equal(now.replace("variants: { include: { inventory: true, _count: { select: { orderItems: true } } } }, inventory: true, _count", "variants: { include: { inventory: true } }, inventory: true, _count"), git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n"), path);
  }
});
