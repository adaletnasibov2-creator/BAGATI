/**
 * SELLER-SAVE-1: a seller can save a product that has colours / sizes and no own stock row. Its "Stok" field is empty in
 * the edit form (VARIANTS-FIX-1 D2), and the seller body sent that "" to the server, which refused every save with 422.
 * The seller body is taken from the component's own source line, so these tests run the real expression.
 * VARIANTS-UX-1 commit 2 replaced the first fix (withoutEmptyStockFields) by "only a changed stock is sent"
 * (lib/stock-changes.ts): an own stock that was not changed is now left out too; everything else in the body is the same.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { changedStock, withoutStockFields } from "../lib/stock-changes";
import { presentStockQuantity } from "../lib/stock-quantity";
import { runVendorProductPatch, vendorProductPatchSchema } from "../lib/vendor-product-patch";
import { adminBody, patchWorld } from "./product-patch-fake";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const editor = read("components/vendor-product-editor.tsx");
const NEW_BODY = /\n {6}: (\{ \.\.\.withoutStockFields\(form\), .*, \.\.\.stock \});\n/.exec(editor)?.[1] ?? "";
/** The seller body before the fix (main 438650c): the same line with the plain form fields and every readable stock. */
const OLD_BODY = NEW_BODY.replace("...withoutStockFields(form)", "...form").replace("...stock", "...oldStock");

type Fields = Record<string, string>;
/** The body the form sends for these fields, as JSON text (exactly what fetch sends). `shown` = the own stock loaded with the page. */
function body(expression: string, form: Fields, shown?: number): string {
  const quantity = presentStockQuantity(form.quantity), lowStockThreshold = presentStockQuantity(form.lowStockThreshold);
  const threshold = lowStockThreshold !== null ? { lowStockThreshold } : {};
  const scope = {
    form, price: 30, discountPrice: null, images: [], variantsEnabled: form.variantsEnabled === "true", variants: JSON.parse(form.variants),
    stock: { ...changedStock(quantity, shown), ...threshold }, oldStock: { ...(quantity !== null ? { quantity } : {}), ...threshold }, withoutStockFields,
  };
  return JSON.stringify(new Function(...Object.keys(scope), `return (${expression});`)(...Object.values(scope)));
}

function shop(ownStock?: number) {
  return patchWorld({
    stores: [{ id: "store-1", plan: "basic" }],
    products: [{ id: "p1", storeId: "store-1", status: "DRAFT" }],
    variants: [{ id: "q-s", productId: "p1", colour: "Qara", size: "S", quantity: 4 }, { id: "a-s", productId: "p1", colour: "Ağ", size: "S", quantity: 6 }],
    ...(ownStock === undefined ? {} : { standardStock: { p1: ownStock } }),
  });
}
/** The fields as the browser gives them (every value a text, in page order). */
function fields(world: ReturnType<typeof shop>, change: Fields = {}): Fields {
  const variants = adminBody(world, "p1").variants;
  return {
    images: "", name: "Test məhsul", sku: "code-p1", status: "DRAFT", brandId: "", categoryId: "cat-1", categoryParentId: "", description: "Yeni təsvir",
    price: "30", discountPrice: "", quantity: "", lowStockThreshold: "5", variants: JSON.stringify(variants), variantsEnabled: "true", ...change,
  };
}
const parse = (json: string) => vendorProductPatchSchema.safeParse(JSON.parse(json));
const save = (world: ReturnType<typeof shop>, json: string) =>
  runVendorProductPatch(world.db as never, { storeId: "store-1", productId: "p1", values: vendorProductPatchSchema.parse(JSON.parse(json)), isOwnedImage: () => true, actorUserId: "seller-1" });

test("the component's seller body is the line under test; the admin body is unchanged", () => {
  assert.ok(NEW_BODY, "seller body line not found");
  assert.equal(editor.split("withoutStockFields(form)").length - 1, 1);
  assert.ok(editor.includes("const stock = { ...changedStock(quantity, ownStock), ...(lowStockThreshold !== null ? { lowStockThreshold } : {}) };"));
  assert.match(editor, /const payload = admin\n {6}\? \{ name: String\(form\.name \|\| ""\), [^\n]*, variantsEnabled, variants, \.\.\.stock \}\n/);
});

test("BEFORE: options and no own stock row -> the body holds quantity \"\" and the server schema refuses it (the 422)", () => {
  const old = body(OLD_BODY, fields(shop()));
  assert.equal(JSON.parse(old).quantity, "");
  const result = parse(old);
  assert.equal(result.success, false);
  assert.deepEqual(result.error?.issues.map((issue) => issue.path.join(".")), ["quantity"], "the empty stock is the only problem");
});

test("AFTER: the same form is accepted; the save changes the description and no stock, and creates no own stock row", async () => {
  const world = shop();
  const now = body(NEW_BODY, fields(world));
  assert.equal("quantity" in JSON.parse(now), false);
  assert.equal(parse(now).success, true);
  const stockBefore = structuredClone(world.state.inventory);
  await save(world, now);
  assert.equal(world.state.products[0].description, "Yeni təsvir");
  assert.deepEqual(world.state.inventory, stockBefore);
  assert.deepEqual(world.state.variants.map((variant) => variant.isActive), [true, true]);
  assert.deepEqual(world.state.adjustments, []);
});

test("AFTER: both stock fields empty -> both left out, accepted", () => {
  const now = body(NEW_BODY, fields(shop(), { lowStockThreshold: "" }));
  assert.equal("quantity" in JSON.parse(now) || "lowStockThreshold" in JSON.parse(now), false);
  assert.equal(parse(now).success, true);
});

test("a product WITH an own stock row: the same body as before, only an unchanged stock is left out (with options and without)", async () => {
  const changes: Fields[] = [{ quantity: "7" }, { quantity: "0" }, { quantity: "7", variants: "[]", variantsEnabled: "false" }, { quantity: "0", lowStockThreshold: "0", variants: "[]", variantsEnabled: "false" }];
  for (const change of changes) {
    const form = fields(shop(7), change);
    const { quantity: oldQuantity, ...oldRest } = JSON.parse(body(OLD_BODY, form));
    assert.deepEqual(JSON.parse(body(NEW_BODY, form, 7)), { ...oldRest, ...(oldQuantity === 7 ? {} : { quantity: oldQuantity, seenQuantity: 7 }) });
    assert.equal(parse(body(NEW_BODY, form, 7)).success, true);
  }
  const world = shop(7);
  await save(world, body(NEW_BODY, fields(world, { quantity: "7" }), 7));
  assert.equal(world.state.inventory.find((row) => row.variantId === null)?.quantity, 7);
});

test("without options an empty stock is still stopped in the form, before the body is built", () => {
  const check = editor.indexOf('if ((!variantsEnabled || "quantity" in form) && quantity === null) { setError('), threshold = editor.indexOf("if (!variantsEnabled && lowStockThreshold === null) { setError(");
  assert.ok(check > 0 && threshold > check && threshold < editor.indexOf("const payload = admin"));
});

test("create form: an empty own stock is refused in the form, and with options it is not sent at all, so \"\" is never sent", () => {
  const create = read("components/vendor-product-create-form.tsx");
  // VARIANTS-UX-1 (D4): the own stock starts empty and must be typed; the field is in the block.
  const check = create.indexOf("if (!variantsEnabled && (quantity === null || lowStockThreshold === null)) { setError(");
  assert.ok(check > 0 && check < create.indexOf("const payload = {"));
  assert.ok(create.includes("...(variantsEnabled ? {} : { quantity, lowStockThreshold }),"));
  assert.doesNotMatch(create, /\.\.\.form\b/);
});

test("imports: every path creates the product's own stock row, also for a product with sizes (the field is never empty)", () => {
  assert.match(read("lib/catalog-import-persistence.ts"), /for \(const row of createRows\) \{\n[^}]*inventoryRows\.push\(\{\n\s+id: inventoryId,\n\s+productId,\n\s+variantId: null,/);
  assert.match(read("app/api/vendor/[storeId]/[section]/route.ts"), /const inv=await tx\.inventory\.create\(\{data:\{productId:product\.id,quantity:createdQuantity,/);
  assert.match(read("app/api/admin/stores/[storeId]/imports/route.ts"), /const inventory = await tx\.inventory\.create\(\{\n\s+data: \{\n\s+productId: product\.id,\n\s+quantity: value\.variants\.length \? 0 : /);
});
