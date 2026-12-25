/**
 * VARIANTS-SIMPLE-2: the first (plain) stock of a product that has colours or sizes. It is always shown and editable, never
 * for sale and never in a total; every total is what buyers can buy. The texts, the box, the totals, and the hard rules on
 * the real save (seller and admin, in-memory database of scripts/product-patch-fake.ts): no double counting, no number
 * changes unless it was typed, nothing is deleted, a change in between is never overwritten.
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
import { productExportLine } from "../lib/admin-products-export";
import { resolveVariantInventory } from "../lib/product-variants";
import { changedStock, variantsWithChangedStock } from "../lib/stock-changes";
import { productStockSummary } from "../lib/stock-level";
import { payloadRows, startEditor, type SavedOption } from "../lib/variant-editor-state";
import { optionSummary } from "../lib/variant-form-check";
import { PLAIN_STOCK_TEXT as P } from "../lib/variants-simple-text";
import { VARIANTS_UX_TEXT } from "../lib/variants-ux-text";
import { runVendorProductPatch, VendorProductPatchError, vendorProductPatchSchema } from "../lib/vendor-product-patch";
import { adminBody, patchWorld } from "./product-patch-fake";

(globalThis as { React?: unknown }).React = React;
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");

test("texts: P1-P5 exactly as approved", () => {
  assert.deepEqual({ ...P }, {
    title: "Əvvəlki say", help: "Bu say rəng və ölçüdən əvvəl yazılıb. İndi satılmır və cəmə düşmür. Aşağıdakı xanalara bölün, sonra bunu 0 edin.",
    setZero: "0 et", notForSale: "Satışda deyil", stockRow: "Əvvəlki say (rəngsiz, ölçüsüz)",
  });
});

// ---- Totals ----------------------------------------------------------------------------------------------------------

/** The owner's product: first stock 4, then colours (3 + 1, switched off since), then sizes (2 + 1 + 1). */
const stock = (variantId: string | null, quantity: number) => ({ variantId, quantity, reserved: 0, lowStockThreshold: 5 });
const option = (id: string, options: Record<string, string>, quantity: number, isActive = true) => ({ id, name: Object.values(options).join(" / "), sku: null, options, price: null, discountPrice: null, images: [], isActive, inventory: [stock(id, quantity)] });
const VARIANTS = [option("q", { Rəng: "Qara" }, 3, false), option("r", { Rəng: "Qırmızı" }, 1, false), option("qs", { Rəng: "Qara", Ölçü: "S" }, 2), option("qm", { Rəng: "Qara", Ölçü: "M" }, 1), option("rs", { Rəng: "Qırmızı", Ölçü: "S" }, 1)];
const PRODUCT = { id: "p1", name: "Köynək", sku: "k-1", description: null, price: 25, discountPrice: null, status: "ACTIVE", images: [], category: null, store: { name: "S" }, inventory: [stock(null, 4), ...VARIANTS.flatMap((item) => item.inventory)], variants: VARIANTS };

test("one total everywhere: the form bar, the lists and the CSV say 4, not 12; sold out is 0", () => {
  const start = startEditor(VARIANTS as unknown as SavedOption[]);
  assert.equal(start.mode, "simple");
  const bar = optionSummary(payloadRows((start as { state: Parameters<typeof payloadRows>[0] }).state)).total;
  // The flat list of the admin store page and the nested rows of the other screens give the same number.
  const flat = productStockSummary({ inventory: PRODUCT.inventory, variants: VARIANTS.map(({ id, isActive }) => ({ id, isActive })) }).available;
  const csv = productExportLine(PRODUCT as unknown as Parameters<typeof productExportLine>[0]).match(/"?ACTIVE"?,"?(\d+)"?/)?.[1];
  assert.deepEqual([bar, productStockSummary(PRODUCT).available, flat, csv], [4, 4, 4, "4"]);
  const soldOut = { ...PRODUCT, variants: VARIANTS.map((item) => (item.isActive ? { ...item, inventory: [stock(item.id, 0)] } : item)) };
  assert.equal(productStockSummary(soldOut).available, 0, "the first 4 pieces never make it look available");
  assert.equal(productStockSummary({ inventory: [stock(null, 4)], variants: [] }).available, 4, "without options the plain stock is the stock");
});

test("no overselling: checkout's own rule never sells the first stock of a product with options", () => {
  const rows = PRODUCT.inventory.map((row, index) => ({ id: `i${index}`, ...row })), variants = VARIANTS.map(({ id, isActive }) => ({ id, productId: "p1", isActive }));
  assert.throws(() => resolveVariantInventory("p1", null, variants, rows, 1), /VARIANT_REQUIRED/);
  assert.throws(() => resolveVariantInventory("p1", "qs", variants, rows, 3), /VARIANT_OUT_OF_STOCK/);
  assert.equal(resolveVariantInventory("p1", "qs", variants, rows, 2).available, 2);
});

test("every screen that adds up a product's stock uses the shared rule", () => {
  const files = execFileSync("git", ["ls-files", "app", "components", "lib"], { encoding: "utf8" }).split("\n").filter((path) => /\.tsx?$/.test(path));
  const sums = files.flatMap((path) => [...read(path).matchAll(/[\w.]*\binventory(?:\s*\|\|\s*\[\])?\)?\.reduce\(/g)].map(([text]) => `${path}: ${text}`));
  assert.deepEqual(sums, [
    "app/admin/_sections/product-detail.tsx: r.inventory.reduce(", // one option's own row in the options table
    // The seller list: only when the API sends no total; it always does (checked below).
    "components/vendor-section.tsx: p.inventory||[]).reduce(", "components/vendor-section.tsx: p.inventory||[]).reduce(",
    "lib/admin-products-export.ts: variant.inventory.reduce(", // one option's own row in the CSV's options column
  ]);
  assert.match(read("app/api/vendor/[storeId]/products/route.ts"), /productStockSummary\(/);
  for (const path of ["app/admin/_sections/product-detail.tsx", "app/admin/_sections/store-detail.tsx", "app/admin/_sections/products.tsx", "lib/admin-products-export.ts", "components/favorites-client.tsx"]) assert.match(read(path), /productStockSummary\(\w+\)\.available/, path);
  // The buyer's favourites: the answer holds the own row and the rows of the options on sale, each with its option.
  assert.match(read("lib/public-product-batch.ts"), /variants: \{ where: \{ isActive: true \}, include: \{ inventory: [^\n]*\n  category: true,\n  brand: true,\n  inventory: \{ where: \{ variantId: null \}, select: \{ variantId: true,/);
});

test("stock page: the first stock of a product with options is named, marked and left out of the counters", () => {
  const panel = read("components/vendor-inventory-panel.tsx");
  assert.ok(panel.includes("rows.flatMap((row) => (row.variant?.isActive ? [row.productId] : []))"));
  assert.ok(panel.includes("const isPlainLeft = useCallback((row: Row) => !row.variant && withOptions.has(row.productId), [withOptions]);"));
  assert.ok(panel.includes(': isPlainLeft(row) ? PLAIN_STOCK_TEXT.stockRow : "Əsas məhsul";'));
  assert.ok(panel.includes("{PLAIN_STOCK_TEXT.notForSale}</Badge>"));
});

// ---- The box in the form ---------------------------------------------------------------------------------------------

const block = (initial: unknown[], props: Partial<React.ComponentProps<typeof VendorVariantMatrixEditor>>) => renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial: initial as SavedOption[], storeId: "store-1", isNew: false, ...props }));
const fields = (html: string) => (html.match(/<input[^>]*name="quantity"[^>]*>/g) ?? []).map((input) => /value="([^"]*)"/.exec(input)?.[1]);

test("the box: above the number boxes for every product with options and a first stock, in the simple and the older form; once", () => {
  const own = { quantity: "4", threshold: "5" }, simple = block(VARIANTS, { ownStock: own });
  assert.deepEqual(fields(simple), ["4"]);
  assert.ok(simple.includes(P.title) && simple.includes(P.help) && simple.includes(`>${P.setZero}</button>`));
  assert.ok(simple.indexOf("data-plain-stock") < simple.indexOf("data-stock-input"));
  const older = block([option("m", { Yaddaş: "64 GB" }, 2)], { ownStock: own });
  assert.deepEqual(fields(older), ["4"]);
  assert.ok(older.includes("data-plain-stock"));
  // An empty field's message stands in the box.
  assert.ok(block(VARIANTS, { ownStock: own, ownError: createElement("p", null, "xəta") }).includes("<p>xəta</p>"));
});

test("the box is not there without a first stock, for a new product, and for a product without options (its normal field is)", () => {
  for (const quantity of ["0", ""]) assert.ok(!block(VARIANTS, { ownStock: { quantity, threshold: "5" } }).includes("data-plain-stock"), quantity);
  assert.ok(!block(VARIANTS, { ownStock: { quantity: "4", threshold: "5" }, isNew: true }).includes("data-plain-stock"));
  const without = block([], { ownStock: { quantity: "4", threshold: "5" } });
  assert.ok(!without.includes("data-plain-stock"));
  assert.deepEqual(fields(without), ["4"]);
});

// ---- Hard rules: real saves ------------------------------------------------------------------------------------------

type World = ReturnType<typeof patchWorld>;
const world = () => patchWorld({ stores: [{ id: "store-1", plan: "basic" }], products: [{ id: "p1", storeId: "store-1", status: "DRAFT" }], variants: [["q-s", "Qara", "S", 2], ["q-m", "Qara", "M", 1]].map(([id, colour, size, quantity]) => ({ id: String(id), productId: "p1", colour: String(colour), size: String(size), quantity: Number(quantity) })), standardStock: { p1: 4 } });
const page = (w: World) => structuredClone(w.state.variants).map((v) => ({ ...v, inventory: structuredClone(w.state.inventory.filter((row) => row.variantId === v.id)) })) as unknown as SavedOption[];
const numbers = (w: World) => Object.fromEntries(w.state.inventory.map((row) => [row.variantId ?? "plain", row.quantity]));
const plainRow = (w: World) => w.state.inventory.find((row) => row.variantId === null)!;
/** What the form sends: `typed` = the box, `shown` = the number loaded with the page. */
const body = (w: World, loaded: SavedOption[], typed: number, shown = 4) => {
  const start = startEditor(loaded);
  if (start.mode !== "simple") throw new Error("simple expected");
  return adminBody(w, "p1", () => variantsWithChangedStock(payloadRows(start.state), loaded), { ...changedStock(typed, shown) });
};
const SAVES: Array<[string, (w: World, sent: Record<string, unknown>) => Promise<string>]> = [
  ["seller", async (w, sent) => {
    const { categoryParentId: _drop, ...rest } = sent; void _drop;
    const values = vendorProductPatchSchema.parse(JSON.parse(JSON.stringify({ ...rest, status: "DRAFT" })));
    try { await runVendorProductPatch(w.db as never, { storeId: "store-1", productId: "p1", values, isOwnedImage: () => true, actorUserId: "seller-1" }); return "200"; }
    catch (error) { if (error instanceof VendorProductPatchError) return error.code; throw error; }
  }],
  ["admin", async (w, sent) => {
    const response = await handleAdminProductUpdate("p1", { requireAdmin: async () => ({ id: "admin-1" }), csrf: () => null, readBody: async () => ({ body: JSON.parse(JSON.stringify(sent)) }), db: w.db, isOwnedImage: () => true, onSaved: () => undefined });
    const json = await response.json() as { error?: string };
    return response.status === 200 ? "200" : json.error === VARIANTS_UX_TEXT.stockChanged ? "STOCK_CHANGED" : `${response.status} ${JSON.stringify(json)}`;
  }],
];

for (const [who, save] of SAVES) {
  test(`${who}: an existing mixed product opens and saves without any change`, async () => {
    const w = world(), before = JSON.stringify([w.state.variants, w.state.inventory]);
    assert.equal(await save(w, body(w, page(w), 4)), "200");
    assert.equal(JSON.stringify([w.state.variants, w.state.inventory]), before);
    assert.equal(w.state.adjustments.length, 0);
  });

  test(`${who}: "0 et": only the first stock becomes 0, with one history line; its row and the options stay`, async () => {
    const w = world(), id = plainRow(w).id;
    assert.equal(await save(w, body(w, page(w), 0)), "200");
    assert.deepEqual(numbers(w), { "q-s": 2, "q-m": 1, plain: 0 });
    assert.equal(plainRow(w).id, id, "never deleted");
    assert.deepEqual(w.state.adjustments.map((row) => [row.inventoryId, row.previousQuantity, row.newQuantity, row.delta]), [[id, 4, 0, -4]]);
  });

  test(`${who}: the number changed while the page was open (an old order was cancelled): nothing is overwritten`, async () => {
    const w = world(), loaded = page(w);
    plainRow(w).quantity = 5;
    const before = JSON.stringify(w.state);
    assert.equal(await save(w, body(w, loaded, 0)), "STOCK_CHANGED");
    assert.equal(JSON.stringify(w.state), before);
    assert.equal(await save(w, body(w, loaded, 4)), "200", "an untouched box does not stop the save");
    assert.equal(plainRow(w).quantity, 5);
  });

  test(`${who}: the first stock is never created or changed without the number the page showed`, async () => {
    const w = world();
    assert.equal(await save(w, adminBody(w, "p1", () => variantsWithChangedStock(payloadRows((startEditor(page(w)) as { state: Parameters<typeof payloadRows>[0] }).state), page(w)), { quantity: 9 })), "200");
    assert.equal(plainRow(w).quantity, 4);
    w.state.inventory.splice(w.state.inventory.indexOf(plainRow(w)), 1);
    assert.equal(await save(w, body(w, page(w), 7)), "200");
    assert.equal(w.state.inventory.some((row) => row.variantId === null), false);
  });
}

test("form: an emptied box is refused (never saved as 0); the box's number is sent only when it was changed", () => {
  const editor = read("components/vendor-product-editor.tsx");
  assert.ok(editor.includes('if ((!variantsEnabled || "quantity" in form) && quantity === null) { setError("Stok miqdarı boş qala bilməz.'));
  assert.ok(editor.includes("const stock = { ...changedStock(quantity, ownStock),"));
  assert.deepEqual([changedStock(4, 4), changedStock(0, 4)], [{}, { quantity: 0, seenQuantity: 4 }]);
});

test("hard rule: checkout, cart, cancel, import, Excel, seller API and the database are the old files", () => {
  const BASE = "64e4aeb";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  let end = "";
  try { git("cat-file", "-e", `${BASE}^{commit}`); end = git("log", "-1", "--format=%H", "--grep=^VARIANTS-SIMPLE-2", `${BASE}..HEAD`).trim(); } catch { return; }
  // The working files until the first commit; afterwards this task's own commit, so a later task never fails it.
  const changed = git("diff", "--name-only", "--no-renames", ...(end ? [BASE, end] : [BASE])).split("\n").filter((path) => path && !path.startsWith("scripts/"));
  const allowed = ["app/admin/_sections/product-detail.tsx", "app/admin/_sections/store-detail.tsx", "components/favorites-client.tsx", "components/vendor-inventory-panel.tsx", "components/vendor-product-editor.tsx", "components/vendor-variant-editor.tsx",
    "components/vendor-variant-matrix-editor.tsx", "lib/admin-products-export.ts", "lib/public-product-batch.ts", "lib/variants-simple-text.ts", "lib/vendor-product-patch.ts"];
  assert.deepEqual(changed.filter((path) => !allowed.includes(path)), []);
  // Named for the reader: none of these is in the list above.
  for (const path of ["app/api/orders/route.ts", "app/api/cart/items/route.ts", "lib/product-variants.ts", "lib/order-fulfillment.ts", "lib/stock-level.ts", "lib/vendor-stock-update.ts", "lib/product-import.ts", "lib/catalog-import-persistence.ts", "lib/stock-price-batch.ts", "lib/seller-api-catalog.ts", "lib/seller-api-stock-price-write.ts", "prisma/schema.prisma", "package.json"]) {
    assert.ok(!changed.includes(path) && read(path).length > 0, path);
  }
  assert.doesNotMatch(read("lib/vendor-product-patch.ts"), /inventory\.delete|productVariant\.delete/);
});
