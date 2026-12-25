/**
 * VARIANTS-FIX-3 D (owner decision 2026-12-25): a product with nothing to sell is refused with T4 everywhere a product goes
 * live. A live product that sells out stays live and can be edited. Drafts can always be saved. No database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { activeProductBlockersAfterEdit } from "../lib/admin-product-safety";
import { getProductPublicationBlockers, publishEligibleDraftProducts, type DraftProductCandidate } from "../lib/admin-store-product-publishing";
import { publishChecklist, readProductForm } from "../lib/seller-panel-3";
import { createStoreProduct } from "../lib/store-product-create";
import { checkVendorProductActivation } from "../lib/vendor-product-publication";
import { fakeWorld, ownImage, productBody } from "./store-product-create-fake";

const T4 = "Stok 0-dır. Yayımlamaq üçün ən azı bir xanaya say yazın.";
const variant = (id: string, quantity: number, isActive = true) => ({ id, name: id, options: { Ölçü: id }, isActive, price: null, discountPrice: null, inventory: [{ variantId: id, quantity, reserved: 0 }] });
const product = (own: number, variants: ReturnType<typeof variant>[] = []): DraftProductCandidate => ({ id: "p", name: "Köynək", description: null, price: "20.00", discountPrice: null, categoryId: "c", category: { isActive: true }, images: ["/uploads/vendors/s/a.jpg"], inventory: [{ variantId: null, quantity: own, reserved: 0 }], variants });

test("the shared check: 0 everywhere is refused, one piece is enough, only what is on sale counts", () => {
  assert.deepEqual(getProductPublicationBlockers(product(0)), [T4]);
  assert.deepEqual(getProductPublicationBlockers(product(1)), []);
  assert.deepEqual(getProductPublicationBlockers(product(0, [variant("S", 0), variant("M", 1)])), []);
  assert.deepEqual(getProductPublicationBlockers(product(9, [variant("S", 0), variant("M", 0)])), [T4], "the first stock is not for sale");
  assert.deepEqual(getProductPublicationBlockers(product(0, [variant("S", 0), variant("M", 5, false)])), [T4], "a switched-off size is not for sale");
  assert.ok(!getProductPublicationBlockers({ ...product(0), inventory: [] }).includes(T4), "no stock row has its own message");
});

test("seller Aktiv et (one or many) goes through it", () => {
  const store = { status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false, vendorActive: true, cityActive: true, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Synthetic Seller", voen: "1234567890", legalAddress: null, subscriptionStatus: "ACTIVE", planSlug: "basic", planActive: true, periodStart: null, periodEnd: null, complimentary: null };
  assert.deepEqual(checkVendorProductActivation({ store, product: product(0), activeProductCount: 0 }), { ok: false, reason: "PRODUCT_NOT_READY", blockers: [T4] });
});

test("store approval: a draft with stock 0 stays a draft with T4, the others go live", async () => {
  const live: string[] = [], drafts = [{ ...product(0), id: "a", status: "DRAFT" }, { ...product(2), id: "b", status: "DRAFT" }];
  const tx = { $queryRaw: async () => [], auditLog: { create: async () => ({}) }, product: { findMany: async () => drafts, count: async () => 0, updateMany: async ({ where }: { where: { id: string } }) => { live.push(where.id); return { count: 1 }; } } };
  const result = await publishEligibleDraftProducts(tx as never, { storeId: "s", actorId: "u", plan: "BASIC", storeBlockers: [] });
  assert.deepEqual([live, result.skipped.map((item) => item.reasons)], [["b"], [[T4]]]);
});

test("a live product that sold out: the admin edit and the form's list do not complain; a draft's list does", async () => {
  const tx = { product: { findUnique: async () => ({ ...product(0), status: "ACTIVE" }) } };
  assert.deepEqual(await activeProductBlockersAfterEdit(tx as never, "p"), []);
  const form = new Map([["name", "Köynək"], ["price", "20"], ["categoryId", "c"], ["quantity", "0"], ["images", "/uploads/vendors/s/a.jpg"]]);
  const state = (live: boolean) => readProductForm({ get: (key) => form.get(key) ?? null }, { categoryActive: () => true, live });
  assert.deepEqual([publishChecklist(state(false)), publishChecklist(state(true))], [[T4], []]);
});

test("a new product: created as active with stock 0 is refused, as a draft it is saved", async () => {
  const save = async (over: Record<string, unknown>) => {
    const world = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }], sellerAccepted: true });
    (world.db as { category: unknown }).category = { findMany: async () => [{ id: "cat-top", parentId: null, isActive: true, requiresSize: false }, { id: "cat-1", parentId: "cat-top", isActive: true, requiresSize: false }] };
    const response = await createStoreProduct(world.db, { storeId: "store-1", actor: { kind: "SELLER", userId: "user-1" }, body: productBody({ categoryId: "cat-1", categoryParentId: "cat-top", images: [ownImage("store-1")], ...over }) });
    return { status: response.status, body: await response.json(), saved: world.state.products.length };
  };
  const refused = { status: 422, body: { error: T4, blockers: [T4] }, saved: 0 };
  assert.deepEqual(await save({ status: "ACTIVE", quantity: 0 }), refused);
  const sizes = (quantity: number) => ({ variantsEnabled: true, variants: [{ name: "S", options: { Ölçü: "S" }, quantity: 0 }, { name: "M", options: { Ölçü: "M" }, quantity }] });
  assert.deepEqual(await save({ status: "ACTIVE", ...sizes(0) }), refused);
  assert.equal((await save({ status: "ACTIVE", ...sizes(1) })).status, 201);
  assert.equal((await save({ status: "DRAFT", quantity: 0 })).status, 201);
});
