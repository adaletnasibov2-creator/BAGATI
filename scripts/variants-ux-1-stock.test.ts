/**
 * VARIANTS-UX-1 commit 2: sold stock does not come back when an open product page is saved (seller and admin). The flows
 * run the real pieces: the editor state (startEditor / payloadRows), the form helper, the request schemas and the update
 * function, on the in-memory database of scripts/product-patch-fake.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { handleAdminProductUpdate } from "../lib/admin-product-update";
import { changedStock, stockToStore, variantsWithChangedStock, withoutStockFields } from "../lib/stock-changes";
import { payloadRows, startEditor, toAdvancedInitial } from "../lib/variant-editor-state";
import type { ExistingVariant } from "../lib/variant-matrix";
import { VARIANTS_UX_TEXT } from "../lib/variants-ux-text";
import { runVendorProductPatch, VendorProductPatchError, vendorProductPatchSchema } from "../lib/vendor-product-patch";
import { adminBody, patchWorld } from "./product-patch-fake";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
type World = ReturnType<typeof patchWorld>;

function shop(ownStock?: number): World {
  return patchWorld({
    stores: [{ id: "store-1", plan: "basic" }],
    products: [{ id: "p1", storeId: "store-1", status: "DRAFT" }],
    variants: ownStock === undefined
      ? [["q-xl", "qara", "xl", 7], ["q-2xl", "qara", "2XL", 5], ["g-xl", "göy", "xl", 3], ["g-2xl", "göy", "2XL", 0]].map(([id, colour, size, quantity]) => ({ id: String(id), productId: "p1", colour: String(colour), size: String(size), quantity: Number(quantity) }))
      : [],
    ...(ownStock === undefined ? {} : { standardStock: { p1: ownStock } }),
  });
}
/** What the page loaded (a copy: later changes in the database are not seen by the page). */
const loaded = (w: World): ExistingVariant[] => structuredClone(w.state.variants).map((v) => ({ ...v, inventory: structuredClone(w.state.inventory.filter((row) => row.variantId === v.id)) }) as unknown as ExistingVariant);
const stockOf = (w: World, variantId: string | null) => w.state.inventory.find((row) => row.variantId === variantId)!;
function formRows(page: ExistingVariant[], typed: Record<string, number> = {}) {
  const start = startEditor(page);
  if (start.mode !== "simple") throw new Error("simple expected");
  return payloadRows(start.state).map((row) => (row.id && row.id in typed ? { ...row, quantity: typed[row.id] } : row));
}
const optionsBody = (w: World, page: ExistingVariant[], typed: Record<string, number> = {}) => adminBody(w, "p1", () => variantsWithChangedStock(formRows(page, typed), page), { description: "Yeni təsvir" });

const SAVES: Array<[string, (w: World, body: Record<string, unknown>) => Promise<string>]> = [
  ["seller", async (w, body) => {
    const { categoryParentId: _drop, ...rest } = body; void _drop;
    const values = vendorProductPatchSchema.parse(JSON.parse(JSON.stringify({ ...rest, status: "DRAFT" })));
    try { await runVendorProductPatch(w.db as never, { storeId: "store-1", productId: "p1", values, isOwnedImage: () => true, actorUserId: "seller-1" }); return "200"; }
    catch (error) { if (error instanceof VendorProductPatchError) return error.code; throw error; }
  }],
  ["admin", async (w, body) => {
    const response = await handleAdminProductUpdate("p1", { requireAdmin: async () => ({ id: "admin-1" }), csrf: () => null, readBody: async () => ({ body: JSON.parse(JSON.stringify(body)) }), db: w.db, isOwnedImage: () => true, onSaved: () => undefined });
    const json = await response.json() as { error?: string; reasons?: string[] };
    return response.status === 409 && json.error === VARIANTS_UX_TEXT.stockChanged ? "STOCK_CHANGED" : response.status === 200 ? "200" : `${response.status} ${JSON.stringify(json)}`;
  }],
];

test("V21 is exactly the approved text; both routes answer 409 with it; the form puts it in the block it belongs to", () => {
  assert.equal(VARIANTS_UX_TEXT.stockChanged, "Siz səhifədə olanda stok dəyişib (bəlkə satış olub). Səhifəni yeniləyin və stoku yenidən yazın.");
  assert.ok(read("app/api/vendor/[storeId]/products/[productId]/route.ts").includes('if (error.code === "STOCK_CHANGED") return NextResponse.json({ error: VARIANTS_UX_TEXT.stockChanged }, { status: 409 });'));
  assert.ok(read("lib/admin-product-update.ts").includes("STOCK_CHANGED: [409, VARIANTS_UX_TEXT.stockChanged],"));
  const editor = read("components/vendor-product-editor.tsx");
  assert.ok(editor.includes('setErrorField(text === VARIANTS_UX_TEXT.stockChanged ? (variantsEnabled ? "variants" : "stock") : optionErrorField(text, variants, variantsEnabled) ?? fieldForServerError(text));'));
  // One body for both: the changed stocks are worked out before the admin / seller payload is built, after the form checks.
  const at = (text: string) => { const index = editor.indexOf(text); assert.ok(index > 0, text); return index; };
  assert.ok(at("const problem = variantsEnabled ? optionProblems(") < at("variants = variantsWithChangedStock(variants, data?.product?.variants ?? []);"));
  assert.ok(at("variants = variantsWithChangedStock(") < at("const payload = admin"));
});

test("form: an unchanged stock is left out, a changed one goes with the number the page showed, a new one goes alone", () => {
  assert.deepEqual(changedStock(7, 7), {});
  assert.deepEqual(changedStock(0, 0), {});
  assert.deepEqual(changedStock(0, 7), { quantity: 0, seenQuantity: 7 });
  assert.deepEqual(changedStock(9, 0), { quantity: 9, seenQuantity: 0 });
  assert.deepEqual(changedStock(5, undefined), { quantity: 5 });
  assert.deepEqual(changedStock(null, undefined), {});
  assert.deepEqual(changedStock(null, 7), {});
  const saved = [{ id: "a", inventory: [{ quantity: 7 }] }, { id: "b", inventory: [{ quantity: 2 }] }, { id: "c", inventory: [] }];
  assert.deepEqual(variantsWithChangedStock([{ id: "a", quantity: 7, name: "A" }, { id: "b", quantity: 4, name: "B" }, { id: "c", quantity: 0, name: "C" }, { quantity: 0, name: "new" }], saved),
    [{ id: "a", name: "A" }, { id: "b", name: "B", quantity: 4, seenQuantity: 2 }, { id: "c", name: "C", quantity: 0 }, { name: "new", quantity: 0 }]);
  assert.deepEqual(withoutStockFields({ name: "x", quantity: "", lowStockThreshold: "5", status: "DRAFT" }), { name: "x", status: "DRAFT" });
});

test("server: the number to store for every combination", () => {
  assert.equal(stockToStore({}, 4), 4, "not sent: the database keeps its number");
  assert.equal(stockToStore({ quantity: 10, seenQuantity: 7 }, 7), 10);
  assert.equal(stockToStore({ quantity: 10, seenQuantity: 7 }, 4), "CHANGED");
  assert.equal(stockToStore({ quantity: 0, seenQuantity: 7 }, 4), "CHANGED");
  assert.equal(stockToStore({ quantity: 10, seenQuantity: 7 }, 10), 10, "the same save sent twice");
  assert.equal(stockToStore({ quantity: 7 }, 4), 7, "a page opened before this change: as before");
  assert.equal(stockToStore({ quantity: 3 }, undefined), 3, "an option without a stock row gets one");
  assert.equal(stockToStore({}, undefined), "CHANGED");
});

test("schema: a saved option may leave its stock out; a new one may not; an empty text is still refused; admin accepts seenQuantity", () => {
  const w = shop();
  const { categoryParentId: _drop, ...base } = adminBody(w, "p1"); void _drop;
  const body = (variant: Record<string, unknown>) => vendorProductPatchSchema.safeParse({ ...base, status: "DRAFT", variants: [{ name: "X", sku: null, options: { Ölçü: "S" }, lowStockThreshold: 5, ...variant }] });
  assert.equal(body({ id: "q-xl" }).success, true);
  assert.deepEqual(body({}).error?.issues.map((issue) => issue.path.join(".")), ["variants.0.quantity"]);
  assert.equal(body({ quantity: 0 }).success, true);
  for (const quantity of ["", null, "1.5", -1]) assert.equal(body({ id: "q-xl", quantity }).success, false, String(quantity));
  assert.equal(body({ id: "q-xl", quantity: 3, seenQuantity: "" }).success, false);
});

for (const [who, run] of SAVES) {
  test(`${who}: 3 pieces are sold while the page is open, only the description is saved -> the stock stays 4 (was: 7 again)`, async () => {
    const w = shop(), page = loaded(w);
    stockOf(w, "q-xl").quantity = 4;
    const body = optionsBody(w, page);
    assert.ok((body.variants as object[]).every((row) => !("quantity" in row) && !("seenQuantity" in row)), "no stock is sent");
    assert.equal(await run(w, body), "200");
    assert.equal(w.state.products[0].description, "Yeni təsvir");
    assert.deepEqual(["q-xl", "q-2xl", "g-xl", "g-2xl"].map((id) => stockOf(w, id).quantity), [4, 5, 3, 0]);
  });

  test(`${who}: another option's stock is changed on the page -> saved; the sold one keeps the database number`, async () => {
    const w = shop(), page = loaded(w);
    stockOf(w, "q-xl").quantity = 4;
    assert.equal(await run(w, optionsBody(w, page, { "g-2xl": 12 })), "200");
    assert.deepEqual(["q-xl", "q-2xl", "g-xl", "g-2xl"].map((id) => stockOf(w, id).quantity), [4, 5, 3, 12]);
  });

  test(`${who}: the sold option's own stock is changed on the page -> V21 and nothing at all is saved`, async () => {
    const w = shop(), page = loaded(w);
    stockOf(w, "q-xl").quantity = 4;
    const before = JSON.stringify(w.state);
    assert.equal(await run(w, optionsBody(w, page, { "q-xl": 20, "g-2xl": 12 })), "STOCK_CHANGED");
    assert.equal(JSON.stringify(w.state), before);
    // After reloading the page the same change is saved.
    const fresh = loaded(w);
    assert.equal(await run(w, optionsBody(w, fresh, { "q-xl": 20 })), "200");
    assert.equal(stockOf(w, "q-xl").quantity, 20);
  });

  test(`${who}: a product without options follows the same rule for its own stock`, async () => {
    const own = (w: World, typed: number, shown: number) => adminBody(w, "p1", () => [], { variantsEnabled: false, description: "Yeni təsvir", ...changedStock(typed, shown), lowStockThreshold: 5 });
    const kept = shop(7);
    stockOf(kept, null).quantity = 4;
    assert.equal(await run(kept, own(kept, 7, 7)), "200");
    assert.equal(stockOf(kept, null).quantity, 4);
    assert.equal(kept.state.products[0].description, "Yeni təsvir");
    const conflict = shop(7);
    stockOf(conflict, null).quantity = 4;
    const before = JSON.stringify(conflict.state);
    assert.equal(await run(conflict, own(conflict, 10, 7)), "STOCK_CHANGED");
    assert.equal(JSON.stringify(conflict.state), before);
    const normal = shop(7);
    assert.equal(await run(normal, own(normal, 10, 7)), "200");
    assert.equal(stockOf(normal, null).quantity, 10);
  });

  test(`${who}: old spellings (qara, göy, xl, 2XL) are byte for byte the same after a save; nothing is deleted`, async () => {
    const w = shop(), page = loaded(w);
    const variants = JSON.stringify(w.state.variants), inventory = JSON.stringify(w.state.inventory);
    assert.equal(await run(w, optionsBody(w, page)), "200");
    assert.equal(JSON.stringify(w.state.variants), variants);
    assert.equal(JSON.stringify(w.state.inventory), inventory);
  });
}

test("the advanced form sends its stocks through the same rule (its rows carry the same id and quantity)", () => {
  const w = shop(), page = loaded(w), start = startEditor(page);
  if (start.mode !== "simple") return assert.fail("simple expected");
  const advanced = toAdvancedInitial(start.state);
  const rows = advanced.map((row) => ({ id: row.id, name: row.name, quantity: row.inventory![0].quantity }));
  assert.ok(variantsWithChangedStock(rows, page).every((row) => !("quantity" in row)));
});

test("a page opened before this change (no seenQuantity) still saves as before", async () => {
  const w = shop(), page = loaded(w);
  const [, sellerSave] = SAVES[0];
  assert.equal(await sellerSave(w, adminBody(w, "p1", () => formRows(page, { "q-xl": 9 }))), "200");
  assert.equal(stockOf(w, "q-xl").quantity, 9);
});
