/**
 * SIZE-1 S3: the publish rule for categories that need a size (getProductPublicationBlockers, every publish path, the
 * live checklist, seller create as active). Pins: old categories (no tick) behave exactly as before; parent -> child;
 * Z3 / Z4; the one-size value counts; the admin edit check of an already active product skips the rule.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getProductPublicationBlockers, type DraftProductCandidate } from "../lib/admin-store-product-publishing";
import { activeProductBlockersAfterEdit } from "../lib/admin-product-safety";
import { publishChecklist, type ProductFormState } from "../lib/seller-panel-3";
import { createStoreProduct } from "../lib/store-product-create";
import { SIZE_1_TEXT, sizePublicationBlockers, variantHasSize } from "../lib/size-requirement";
import { fakeWorld, ownImage, productBody } from "./store-product-create-fake";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
// VARIANTS-UX-1: only the block's name changed (owner, 2026-12-07).
const Z3 = "Bu kateqoriyada ölçü göstərilməlidir. “Rəng, ölçü və stok” bölməsində ölçüləri seçin (bir ölçüdürsə “Tək ölçü”).";
const Z4 = (name: string) => `${name} variantının ölçüsü göstərilməyib.`;

type Variant = DraftProductCandidate["variants"][number];
const variant = (id: string, options: Record<string, unknown>, isActive = true): Variant => ({
  id, name: Object.values(options).join(" / ") || id, options, isActive, price: null, discountPrice: null,
  inventory: [{ variantId: id, quantity: 3, reserved: 0 }],
});
const candidate = (category: DraftProductCandidate["category"], variants: Variant[] = []): DraftProductCandidate => ({
  id: "p1", name: "Köynək", description: null, price: 25, discountPrice: null, categoryId: "c1", category,
  images: ["/uploads/vendors/s1/a.jpg"],
  inventory: variants.length ? [] : [{ variantId: null, quantity: 3, reserved: 0 }],
  variants,
});

test("SIZE-1 S3: texts Z3 and Z4 are exactly the approved ones", () => {
  assert.equal(SIZE_1_TEXT.noVariants, Z3);
  assert.equal(SIZE_1_TEXT.variantWithoutSize("Qara"), "Qara variantının ölçüsü göstərilməyib.");
});

test("SIZE-1 S3: a category without the tick behaves exactly as before (old shape, false, parent false)", () => {
  const colourOnly = [variant("v1", { Rəng: "Qara" })];
  for (const category of [{ isActive: true }, { isActive: true, requiresSize: false }, { isActive: true, requiresSize: false, parent: { requiresSize: false } }, { isActive: true, requiresSize: false, parent: null }]) {
    assert.deepEqual(getProductPublicationBlockers(candidate(category)), [], "no variants is fine");
    assert.deepEqual(getProductPublicationBlockers(candidate(category, colourOnly)), [], "colour-only is fine");
  }
  // No category at all: only the existing category blocker.
  assert.deepEqual(getProductPublicationBlockers({ ...candidate(null), categoryId: null }), ["Məhsul üçün kateqoriya seçilməyib."]);
});

test("SIZE-1 S3: ticked category: no variants -> Z3; all variants switched off -> Z3", () => {
  const sized = { isActive: true, requiresSize: true, parent: null };
  assert.deepEqual(getProductPublicationBlockers(candidate(sized)), [Z3]);
  const off = [variant("v1", { Ölçü: "M" }, false)];
  assert.ok(getProductPublicationBlockers(candidate(sized, off)).includes(Z3));
});

test("SIZE-1 S3: ticked category: Z4 for every active variant without a size; inactive ones are not checked", () => {
  const sized = { isActive: true, requiresSize: true, parent: null };
  const rows = [
    variant("v1", { Rəng: "Qara", Ölçü: "M" }),
    variant("v2", { Rəng: "Ağ" }),
    variant("v3", { Rəng: "Göy", Material: "Pambıq" }),
    variant("v4", { Rəng: "Boz" }, false),
  ];
  assert.deepEqual(getProductPublicationBlockers(candidate(sized, rows)), [Z4("Ağ"), Z4("Göy / Pambıq")]);
});

test("SIZE-1 S3: the one-size value and every size key count; inheritance parent -> child", () => {
  assert.equal(variantHasSize({ Ölçü: "Tək ölçü" }), true);
  assert.equal(variantHasSize({ Size: "M" }), true);
  assert.equal(variantHasSize({ "Ayaqqabı ölçüsü": "38" }), true);
  assert.equal(variantHasSize({ ölçü: "S" }), true);
  assert.equal(variantHasSize({ Rəng: "Qara" }), false);
  assert.equal(variantHasSize({ Ölçü: "" }), false);
  assert.equal(variantHasSize(null), false);
  assert.equal(variantHasSize(["Ölçü"]), false);
  const child = { isActive: true, requiresSize: false, parent: { requiresSize: true } };
  assert.deepEqual(getProductPublicationBlockers(candidate(child, [variant("v1", { Ölçü: "Tək ölçü" })])), []);
  assert.deepEqual(getProductPublicationBlockers(candidate(child)), [Z3]);
  assert.deepEqual(sizePublicationBlockers({ requiresSize: false, variants: [] }), []);
});

test("SIZE-1 S3: requireSize false (admin edit of an already active product) skips the rule; publishing does not", async () => {
  const sized = { isActive: true, requiresSize: true, parent: null };
  assert.deepEqual(getProductPublicationBlockers(candidate(sized), { requireSize: false }), []);
  const tx = { product: { findUnique: async () => ({ ...candidate(sized), status: "ACTIVE" }) } };
  assert.deepEqual(await activeProductBlockersAfterEdit(tx as never, "p1"), [], "old live product stays editable");
  assert.match(read("lib/admin-product-safety.ts"), /getProductPublicationBlockers\(product, \{ requirePhoto: false, requireSize: false(, requireStock: false)? \}\)/);
});

test("SIZE-1 S3: the live checklist shows Z3 / Z4 only when the form's category needs a size", () => {
  const state: ProductFormState = { name: "Köynək", description: "", price: "25", discountPrice: "", categoryId: "c1", categoryActive: true, quantity: "3", reserved: 0, images: ["/a.jpg"], variantsEnabled: false, variants: [] };
  assert.deepEqual(publishChecklist(state), []);
  assert.deepEqual(publishChecklist({ ...state, categoryRequiresSize: false }), []);
  assert.deepEqual(publishChecklist({ ...state, categoryRequiresSize: true }), [Z3]);
  const colourOnly = { ...state, categoryRequiresSize: true, variantsEnabled: true, variants: [{ name: "Qara", options: { Rəng: "Qara" }, isActive: true, quantity: 2 }] };
  assert.deepEqual(publishChecklist(colourOnly), [Z4("Qara")]);
  const oneSize = { ...colourOnly, variants: [{ name: "Qara / Tək ölçü", options: { Rəng: "Qara", Ölçü: "Tək ölçü" }, isActive: true, quantity: 2 }] };
  assert.deepEqual(publishChecklist(oneSize), []);
});

function sizedWorld(requiresSize: boolean, parentTicked = false) {
  const world = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }], sellerAccepted: true });
  (world.db as { category: unknown }).category = {
    findMany: async () => [
      { id: "cat-top", parentId: null, isActive: true, requiresSize: parentTicked },
      { id: "cat-1", parentId: "cat-top", isActive: true, requiresSize },
    ],
  };
  return world;
}
const seller = { kind: "SELLER" as const, userId: "user-1" };

test("SIZE-1 S3: seller create as active in a size category: refused with Z3 / Z4 (blockers listed); draft still saves", async () => {
  const active = productBody({ categoryId: "cat-1", categoryParentId: "cat-top", status: "ACTIVE", images: [ownImage("store-1")] });
  let world = sizedWorld(true);
  let response = await createStoreProduct(world.db, { storeId: "store-1", actor: seller, body: active });
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: Z3, blockers: [Z3] });
  assert.equal(world.state.products.length, 0);

  world = sizedWorld(false, true);
  const colourOnly = { ...active, variantsEnabled: true, variants: [{ name: "Qara", options: { Rəng: "Qara" }, quantity: 2 }] };
  response = await createStoreProduct(world.db, { storeId: "store-1", actor: seller, body: colourOnly });
  assert.equal(response.status, 422, "inherited from the parent");
  assert.deepEqual((await response.json()).blockers, [Z4("Qara")]);

  world = sizedWorld(true);
  response = await createStoreProduct(world.db, { storeId: "store-1", actor: seller, body: { ...active, status: "DRAFT" } });
  assert.equal(response.status, 201, "a draft can always be saved");

  world = sizedWorld(true);
  const withSize = { ...active, variantsEnabled: true, variants: [{ name: "Tək ölçü", options: { Ölçü: "Tək ölçü" }, quantity: 2 }] };
  response = await createStoreProduct(world.db, { storeId: "store-1", actor: seller, body: withSize });
  assert.equal(response.status, 201, "one size is a size");
  assert.equal(world.state.products[0].status, "ACTIVE");
});

test("SIZE-1 S3: seller create as active in a category without the tick is unchanged", async () => {
  const world = sizedWorld(false);
  const response = await createStoreProduct(world.db, { storeId: "store-1", actor: seller, body: productBody({ categoryParentId: "cat-top", status: "ACTIVE", images: [ownImage("store-1")] }) });
  assert.equal(response.status, 201);
});

test("SIZE-1 S3: every publish path reads the size tick of the category and its parent", () => {
  const select = /category: \{ select: \{ isActive: true, \.\.\.sizeCategorySelect \} \}/;
  for (const path of ["lib/admin-store-product-publishing.ts", "lib/admin-product-safety.ts", "lib/product-removal.ts", "lib/vendor-product-patch.ts", "app/api/admin/[...resource]/route.ts"]) {
    assert.match(read(path), select, path);
  }
  assert.match(read("lib/vendor-product-patch.ts"), /select: \{ isActive: true, \.\.\.sizeCategorySelect \} \}\)/, "changed category on publish");
  assert.match(read("lib/size-requirement.ts"), /export const sizeCategorySelect = \{ requiresSize: true, parent: \{ select: \{ requiresSize: true \} \} \} as const;/);
  // The forms' category lists carry the tick (checklist + size block).
  for (const path of ["app/api/vendor/[storeId]/products/route.ts", "app/api/vendor/[storeId]/products/[productId]/route.ts", "app/api/admin/products/[productId]/route.ts", "app/admin/_sections/store-product-new.tsx"]) {
    assert.match(read(path), /imageUrl: true, (isActive: true, )?requiresSize: true \}/, path);
  }
  for (const path of ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"]) {
    assert.match(read(path), /categoryRequiresSize: \(id\) => categoryIdRequiresSize\(/, path);
  }
});
