/**
 * PRODUCT-LIFECYCLE-1: archive / activate / delete products (seller own store, admin any store).
 * (a) the removal lib on an in-memory transaction fake (delete only when never ordered, else archive; cart lines,
 *     variants, stock go; audit rows; own-store limit; activation rules; G3 variant limit on leaving the archive);
 * (b) after-commit photo cleanup rules; (c) body parsing (1..50); (d) the HTTP guard order; (e) texts T1-T28 and the
 * confirm / result text choice; (f) G3 / G8 inside the seller edit (patch fake); (g) wiring pins (routes, limiter,
 * checkout lock order, store link, stock-page filter).
 * No database. The real-database proof (foreign keys, checkout race) is scripts/product-lifecycle-1.integration.test.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  cleanupUnusedProductImages,
  parseProductActionBody,
  runProductAction,
  runProductActionInTransaction,
  summarizeProductActions,
  type ProductActor,
} from "../lib/product-removal";
import { handleProductActions, PRODUCT_ACTIONS_RATE_LIMIT, type ProductActionsHttpDeps } from "../lib/product-actions-http";
import {
  PRODUCT_ACTION_MAX,
  PRODUCT_ARCHIVE_EXISTING_TEXT,
  PRODUCT_LIFECYCLE_AUDIT,
  PRODUCT_LIFECYCLE_TEXT as T,
  productActionConfirmLabel,
  productActionConfirmText,
  productActionResultText,
} from "../lib/product-lifecycle-text";
import { AUDIT_ACTION_LABELS, auditActionLabel } from "../lib/audit-action-labels";
import { activeVariantLimitWhere } from "../lib/subscription-entitlements";
import { LEGAL_GATE_MESSAGES } from "../lib/legal-gates";
import { updateVendorProduct, VendorProductPatchError } from "../lib/vendor-product-patch";
import { patchWorld } from "./product-patch-fake";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

// ------------------------------------------------------------------------------------------------ in-memory world
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type WorldStore = { id: string; plan: "basic" | "professional" | null; extraActiveProducts?: number; extraActiveVariants?: number };

function world(opts: { stores: WorldStore[]; products: Row[]; variants?: Row[]; orderItems?: Row[]; cartItems?: Row[]; sellerTerms?: boolean }) {
  const state = {
    products: opts.products.map((p) => ({ name: "Köynək", description: null, sku: `sku-${p.id}`, price: 30, discountPrice: null, categoryId: "cat-1", images: [], status: "DRAFT", ...p })) as Row[],
    variants: (opts.variants ?? []).map((v) => ({ name: "Qırmızı / M", options: { Rəng: "Qırmızı", Ölçü: "M" }, isActive: true, price: null, discountPrice: null, images: [], ...v })) as Row[],
    inventory: [] as Row[],
    orderItems: (opts.orderItems ?? []) as Row[],
    cartItems: (opts.cartItems ?? []) as Row[],
    audits: [] as Row[],
    locks: [] as string[],
  };
  for (const p of state.products) state.inventory.push({ id: `inv-${p.id}`, productId: p.id, variantId: null, quantity: p.stock ?? 5, reserved: 0 });
  for (const v of state.variants) state.inventory.push({ id: `inv-${v.id}`, productId: v.productId, variantId: v.id, quantity: 3, reserved: 0 });
  const storeOf = (id: unknown) => opts.stores.find((s) => s.id === id);
  const storeRow = (s: WorldStore) => ({
    id: s.id, status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false, city: { isActive: true },
    vendor: { sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Test", voen: "1234567890", legalAddress: "Bakı", user: { isActive: true } },
    subscription: s.plan ? { status: "ACTIVE", currentPeriodStart: null, currentPeriodEnd: null, plan: { slug: s.plan, isActive: true } } : null,
    complimentaryEntitlements: [],
  });
  const detail = (p: Row) => ({
    ...p,
    category: p.categoryId ? { isActive: true } : null,
    inventory: state.inventory.filter((i) => i.productId === p.id && i.variantId === null),
    variants: state.variants.filter((v) => v.productId === p.id).map((v) => ({ ...v, inventory: state.inventory.filter((i) => i.variantId === v.id) })),
    _count: { orderItems: state.orderItems.filter((o) => o.productId === p.id).length },
  });
  const matches = (p: Row, where: Row) => (!where.id?.in || where.id.in.includes(p.id)) && (!where.storeId || p.storeId === where.storeId);
  const statusOk = (productId: string, filter?: { not: string }) => !filter || state.products.some((p) => p.id === productId && p.status !== filter.not);
  const fk = () => Object.assign(new Error("Foreign key constraint failed"), { code: "P2003" });
  const tx = {
    $queryRaw: async (query: unknown, ...values: unknown[]) => {
      if (Array.isArray(query)) { state.locks.push(`${(query as string[]).join("?").replace(/\s+/g, " ").trim()} ${values.join(",")}`); return [{ id: "locked" }]; }
      state.locks.push(String((query as { sql: string }).sql).replace(/\s+/g, " ").trim());
      return [];
    },
    store: {
      findUnique: async ({ where }: Row) => { const s = storeOf(where.id); return s ? storeRow(s) : null; },
      findMany: async ({ where }: Row) => opts.stores.filter((s) => where.id.in.includes(s.id)).map(storeRow),
    },
    legalAcceptance: { findUnique: async () => (opts.sellerTerms === false ? null : { id: "acc" }) },
    product: {
      findMany: async ({ where }: Row) => state.products.filter((p) => matches(p, where)).map(detail),
      count: async ({ where }: Row) => state.products.filter((p) => p.storeId === where.storeId && p.status === where.status).length + (where.status === "ACTIVE" ? storeOf(where.storeId)?.extraActiveProducts ?? 0 : 0),
      updateMany: async ({ where, data }: Row) => { const p = state.products.find((r) => r.id === where.id && (!where.status || r.status === where.status)); if (!p) return { count: 0 }; Object.assign(p, data); return { count: 1 }; },
      delete: async ({ where }: Row) => {
        // The real foreign keys: OrderItem and CartItem -> Product are RESTRICT; variants and stock CASCADE.
        if (state.orderItems.some((o) => o.productId === where.id) || state.cartItems.some((c) => c.productId === where.id)) throw fk();
        const p = state.products.find((r) => r.id === where.id)!;
        state.products = state.products.filter((r) => r.id !== where.id);
        state.variants = state.variants.filter((v) => v.productId !== where.id);
        state.inventory = state.inventory.filter((i) => i.productId !== where.id);
        return p;
      },
    },
    productVariant: {
      count: async ({ where }: Row) => {
        const base = state.variants.filter((v) => v.isActive && statusOk(v.productId, where.product?.status));
        if (where.productId !== undefined) return base.filter((v) => v.productId === where.productId).length;
        const storeId = where.product.storeId;
        return (storeOf(storeId)?.extraActiveVariants ?? 0) + base.filter((v) => state.products.some((p) => p.id === v.productId && p.storeId === storeId)).length;
      },
    },
    cartItem: { deleteMany: async ({ where }: Row) => { const before = state.cartItems.length; state.cartItems = state.cartItems.filter((c) => c.productId !== where.productId); return { count: before - state.cartItems.length }; } },
    auditLog: { create: async ({ data }: Row) => { state.audits.push({ ...data }); return data; } },
  };
  const transaction = async <R>(fn: (client: typeof tx) => Promise<R>): Promise<R> => {
    const snapshot = JSON.stringify(state);
    try { return await fn(tx); } catch (error) { Object.assign(state, JSON.parse(snapshot)); throw error; }
  };
  return { tx, state, transaction };
}

const SELLER: ProductActor = { kind: "SELLER", userId: "seller-1" };
const ADMIN: ProductActor = { kind: "ADMIN", userId: "admin-1" };
const IMG = (n: number, store = "store1") => `/uploads/vendors/${store}/123e4567-e89b-12d3-a456-42661417400${n}.webp`;
/** PRODUCT-ENTRY-P2 H4: products that are activated in these tests need a photo (publishing needs one). */
const PHOTO = IMG(9);

// ------------------------------------------------------------------------------------------------ (a) the lib
test("PRODUCT-LIFECYCLE-1: delete of a never-ordered product (draft too) removes it, its cart lines, variants and stock", async () => {
  const w = world({
    stores: [{ id: "store1", plan: "basic" }],
    products: [{ id: "p1", storeId: "store1", status: "DRAFT", images: [IMG(1), IMG(2)] }, { id: "p2", storeId: "store1", status: "ACTIVE", images: [IMG(2)] }],
    variants: [{ id: "v1", productId: "p1", images: [IMG(3)] }],
    cartItems: [{ id: "c1", productId: "p1", cartId: "cart-a" }, { id: "c2", productId: "p1", cartId: "cart-b" }, { id: "c3", productId: "p2", cartId: "cart-a" }],
  });
  const out = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "delete", ids: ["p1"], storeId: "store1" }));
  assert.deepEqual(out.rows, [{ id: "p1", result: "DELETED", hadOrders: false }]);
  assert.deepEqual(w.state.products.map((p) => p.id), ["p2"]);
  assert.deepEqual(w.state.cartItems.map((c) => c.id), ["c3"], "only p1's cart lines (any customer) are removed");
  assert.equal(w.state.variants.length, 0);
  assert.equal(w.state.inventory.some((i) => i.productId === "p1"), false);
  assert.deepEqual(out.images.map((i) => i.url).sort(), [IMG(1), IMG(2), IMG(3)].sort());
  assert.equal(w.state.audits.length, 1);
  assert.equal(w.state.audits[0].action, "SELLER_PRODUCT_DELETE");
  assert.equal(w.state.audits[0].actorId, "seller-1");
  assert.deepEqual({ ...w.state.audits[0].metadata, name: undefined }, { storeId: "store1", name: undefined, sku: "sku-p1", previousStatus: "DRAFT", variants: 1, cartLinesRemoved: 2, imageCount: 3 });
  assert.match(w.state.locks.join("\n"), /FROM "Product" WHERE "id" IN \(\?\) ORDER BY "id" FOR UPDATE/);
  assert.doesNotMatch(w.state.locks.join("\n"), /"Store"/, "delete locks no store row (a checkout holds its stores FOR KEY SHARE)");
});

test("PRODUCT-LIFECYCLE-1: a product with ANY order line (also cancelled / expired) is archived, never deleted", async () => {
  const w = world({
    stores: [{ id: "store1", plan: "basic" }],
    products: [{ id: "p1", storeId: "store1", status: "ACTIVE", images: [IMG(1)] }, { id: "p2", storeId: "store1", status: "ARCHIVED" }],
    orderItems: [{ productId: "p1", status: "CANCELLED" }, { productId: "p2", status: "EXPIRED" }],
    cartItems: [{ id: "c1", productId: "p1" }],
  });
  const out = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "delete", ids: ["p1", "p2"], storeId: "store1" }));
  assert.deepEqual(out.rows, [{ id: "p1", result: "ARCHIVED", hadOrders: true }, { id: "p2", result: "ARCHIVED", hadOrders: true }]);
  assert.deepEqual(w.state.products.map((p) => [p.id, p.status]), [["p1", "ARCHIVED"], ["p2", "ARCHIVED"]]);
  assert.equal(w.state.cartItems.length, 1, "cart lines of an archived product stay (shown as unavailable)");
  assert.deepEqual(out.images, [], "photos of ordered products are kept (order pages show them)");
  assert.equal(w.state.audits.length, 1, "already archived: nothing written");
  assert.equal(w.state.audits[0].action, "SELLER_PRODUCT_ARCHIVE");
  assert.equal(w.state.audits[0].metadata.reason, "HAS_ORDERS");
  assert.equal(w.state.audits[0].metadata.orderLines, 1);
  assert.deepEqual(summarizeProductActions(out.rows), { deleted: 0, archived: 2, activated: 0, unchanged: 0, notFound: 0, refused: 0 });
});

test("PRODUCT-LIFECYCLE-1: admin delete / archive-instead / archive / activate write the admin audit codes", async () => {
  const w = world({
    stores: [{ id: "s1", plan: "basic" }, { id: "s2", plan: "basic" }],
    products: [{ id: "a", storeId: "s1" }, { id: "b", storeId: "s2", status: "ACTIVE" }, { id: "c", storeId: "s2", status: "ACTIVE" }, { id: "d", storeId: "s1", status: "ARCHIVED", images: [PHOTO] }],
    orderItems: [{ productId: "b" }],
  });
  const del = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: ADMIN, action: "delete", ids: ["a", "b"] }));
  assert.deepEqual(del.rows.map((r) => r.result), ["DELETED", "ARCHIVED"], "the admin may act on any store");
  const arc = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: ADMIN, action: "archive", ids: ["c"] }));
  assert.deepEqual(arc.rows, [{ id: "c", result: "ARCHIVED" }]);
  const act = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: ADMIN, action: "activate", ids: ["d"] }));
  assert.deepEqual(act.rows, [{ id: "d", result: "ACTIVATED" }]);
  assert.deepEqual(w.state.audits.map((a) => [a.action, a.entityId]), [["ADMIN_PRODUCT_DELETE", "a"], ["ADMIN_PRODUCT_ARCHIVE", "b"], ["PRODUCT_ARCHIVED", "c"], ["PRODUCT_ACTIVE", "d"]]);
  assert.deepEqual(w.state.audits[2].metadata, { previousStatus: "ACTIVE", nextStatus: "ARCHIVED" }, "same shape as the admin status route");
  assert.match(w.state.locks.join("\n"), /"Store" WHERE "id" = \? FOR UPDATE s1/, "activate locks the store first (lockStoreEntitlement)");
});

test("PRODUCT-LIFECYCLE-1: a seller never touches another store's product (NOT_FOUND, nothing written)", async () => {
  const w = world({ stores: [{ id: "store1", plan: "basic" }, { id: "store2", plan: "basic" }], products: [{ id: "mine", storeId: "store1" }, { id: "theirs", storeId: "store2", status: "ACTIVE" }] });
  for (const action of ["delete", "archive", "activate"] as const) {
    const out = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action, ids: ["theirs", "missing"], storeId: "store1" }));
    assert.deepEqual(out.rows.map((r) => r.result), ["NOT_FOUND", "NOT_FOUND"]);
  }
  assert.deepEqual(w.state.products.map((p) => [p.id, p.status]), [["mine", "DRAFT"], ["theirs", "ACTIVE"]]);
  assert.equal(w.state.audits.length, 0);
});

test("PRODUCT-LIFECYCLE-1: archive is reversible; archiving twice writes nothing; seller audit rows", async () => {
  const w = world({ stores: [{ id: "store1", plan: "basic" }], products: [{ id: "p1", storeId: "store1", status: "ACTIVE", images: [PHOTO] }] });
  const first = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "archive", ids: ["p1"], storeId: "store1" }));
  const again = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "archive", ids: ["p1"], storeId: "store1" }));
  const back = await w.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "activate", ids: ["p1"], storeId: "store1" }));
  assert.deepEqual([first.rows[0].result, again.rows[0].result, back.rows[0].result], ["ARCHIVED", "UNCHANGED", "ACTIVATED"]);
  assert.deepEqual(w.state.audits.map((a) => a.action), ["SELLER_PRODUCT_ARCHIVE", "SELLER_PRODUCT_STATUS"]);
  assert.deepEqual(w.state.audits[1].metadata, { storeId: "store1", previousStatus: "ARCHIVED", nextStatus: "ACTIVE" });
});

test("PRODUCT-LIFECYCLE-1: activation keeps today's rules (seller terms, readiness, plan, product limit)", async () => {
  const noTerms = world({ sellerTerms: false, stores: [{ id: "s", plan: "basic" }], products: [{ id: "p", storeId: "s" }] });
  assert.deepEqual((await noTerms.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "activate", ids: ["p"], storeId: "s" }))).rows,
    [{ id: "p", result: "REFUSED", reasons: [LEGAL_GATE_MESSAGES.sellerTermsRequired] }]);
  const notReady = world({ stores: [{ id: "s", plan: "basic" }], products: [{ id: "p", storeId: "s", categoryId: null, images: [PHOTO] }] });
  const refused = (await notReady.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "activate", ids: ["p"], storeId: "s" }))).rows[0];
  assert.equal(refused.result, "REFUSED");
  assert.deepEqual(refused.reasons, ["Məhsul üçün kateqoriya seçilməyib."]);
  const full = world({ stores: [{ id: "s", plan: "basic", extraActiveProducts: 1_000 }], products: [{ id: "p", storeId: "s", images: [PHOTO] }] });
  assert.match((await full.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "activate", ids: ["p"], storeId: "s" }))).rows[0].reasons![0], /BASIC paketində maksimum 1 000 aktiv məhsul/);
  const noPlan = world({ stores: [{ id: "s", plan: null }], products: [{ id: "p", storeId: "s" }] });
  const adminNoPlan = (await noPlan.transaction((tx) => runProductActionInTransaction(tx, { actor: ADMIN, action: "activate", ids: ["p"] }))).rows[0];
  assert.equal(adminNoPlan.result, "REFUSED");
  assert.equal(noPlan.state.products[0].status, "DRAFT");
  assert.equal(noPlan.state.audits.length + noTerms.state.audits.length + notReady.state.audits.length + full.state.audits.length, 0);
});

test("PRODUCT-LIFECYCLE-1 (G3): leaving the archive must fit the plan's variant limit; archived variants do not count", async () => {
  const make = (extra: number) => world({
    stores: [{ id: "s", plan: "basic", extraActiveVariants: extra }],
    products: [{ id: "p", storeId: "s", status: "ARCHIVED", images: [PHOTO] }],
    variants: [{ id: "v1", productId: "p" }, { id: "v2", productId: "p", options: { Rəng: "Mavi", Ölçü: "M" }, name: "Mavi / M" }],
  });
  const tight = make(2_999);
  const row = (await tight.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "activate", ids: ["p"], storeId: "s" }))).rows[0];
  assert.equal(row.result, "REFUSED");
  assert.match(row.reasons![0], /BASIC paketində maksimum 3 000 aktiv variant/);
  assert.equal(tight.state.products[0].status, "ARCHIVED");
  const room = make(2_998);
  assert.equal((await room.transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER, action: "activate", ids: ["p"], storeId: "s" }))).rows[0].result, "ACTIVATED");
  assert.deepEqual(activeVariantLimitWhere("s"), { isActive: true, product: { storeId: "s", status: { not: "ARCHIVED" } } });
  assert.equal(await make(0).tx.productVariant.count({ where: activeVariantLimitWhere("s") }), 0, "an archived product's variants free their slots");
});

// ------------------------------------------------------------------------------------------------ (b) photos
test("PRODUCT-LIFECYCLE-1: photo cleanup after commit - own keys, active driver, unused only, failures never stop it", async () => {
  const deleted: string[] = [], logged: string[] = [];
  const result = await cleanupUnusedProductImages([
    { storeId: "s1", url: "own-unused" }, { storeId: "s1", url: "own-unused" }, { storeId: "s1", url: "shared" },
    { storeId: "s1", url: "other-store" }, { storeId: "s1", url: "local-while-s3" }, { storeId: "s1", url: "boom" }, { storeId: "s1", url: "own-2" },
  ], {
    keyFor: (_s, url) => (url === "other-store" ? null : `vendors/s1/${url}`),
    onActiveDriver: (_s, url) => url !== "local-while-s3",
    isReferenced: async (_s, url) => url === "shared",
    deleteFile: async (_s, key) => { if (key.endsWith("boom")) throw new Error("network"); deleted.push(key); },
    log: (event) => logged.push(event),
  });
  assert.deepEqual(deleted, ["vendors/s1/own-unused", "vendors/s1/own-2"]);
  assert.deepEqual(result, { deleted: 2, kept: 3, failed: 1 });
  assert.deepEqual(logged, ["product_image_delete_failed"]);

  const w = world({ stores: [{ id: "store1", plan: "basic" }], products: [{ id: "p1", storeId: "store1", images: [IMG(1)] }] });
  const out = await runProductAction({ transaction: w.transaction, cleanupImages: async () => { throw new Error("storage down"); } }, { actor: SELLER, action: "delete", ids: ["p1"], storeId: "store1" });
  assert.equal(out.summary.deleted, 1, "a failed file delete never fails the product delete");
  assert.equal(w.state.products.length, 0);

  const runtime = read("lib/product-actions-runtime.ts");
  for (const table of ["product", "productVariant", "store", "category", "homeBanner", "siteSettings"]) assert.match(runtime, new RegExp(`prisma\\.${table}\\.findFirst`), table);
  assert.match(runtime, /keyFor: getOwnedStoreAssetKey/);
  assert.match(runtime, /getStoreAssetDriverForUrl\(storeId, url\) === activeStoreAssetDriver\(\)/);
});

// ------------------------------------------------------------------------------------------------ (c) body
test("PRODUCT-LIFECYCLE-1: action body - 1 to 50 unique ids, three actions", () => {
  assert.deepEqual(parseProductActionBody({ action: "delete", ids: ["a", "b", "a"] }), { ok: true, value: { action: "delete", ids: ["a", "b"] } });
  assert.deepEqual(parseProductActionBody({ action: "delete", ids: Array.from({ length: 51 }, (_, i) => `id${i}`) }), { ok: false, tooMany: true });
  assert.equal(parseProductActionBody({ action: "delete", ids: Array.from({ length: 50 }, (_, i) => `id${i}`) }).ok, true);
  for (const bad of [{ action: "purge", ids: ["a"] }, { action: "archive", ids: [] }, { action: "archive" }, null, { action: "archive", ids: [""] }]) {
    assert.deepEqual(parseProductActionBody(bad), { ok: false, tooMany: false });
  }
  assert.equal(PRODUCT_ACTION_MAX, 50);
});

// ------------------------------------------------------------------------------------------------ (d) HTTP
function httpDeps(overrides: Partial<ProductActionsHttpDeps> = {}) {
  const calls = { changed: 0, ran: 0 };
  const w = world({ stores: [{ id: "store1", plan: "basic" }], products: [{ id: "p1", storeId: "store1" }] });
  const deps: ProductActionsHttpDeps = {
    transaction: async (fn) => { calls.ran += 1; return w.transaction(fn); },
    cleanupImages: async () => undefined,
    actor: async () => ({ actor: SELLER, storeId: "store1" }),
    csrf: () => null,
    readBody: async () => ({ body: { action: "delete", ids: ["p1"] } }),
    allow: () => true,
    onChanged: () => { calls.changed += 1; },
    ...overrides,
  };
  return { deps, calls, w };
}

test("PRODUCT-LIFECYCLE-1: HTTP guard order - actor, cross-site, flood cap, body (T22), then the work", async () => {
  const none = httpDeps({ actor: async () => null });
  assert.equal((await handleProductActions(none.deps)).status, 403);
  const csrf = httpDeps({ csrf: () => new Response(null, { status: 403 }) });
  assert.equal((await handleProductActions(csrf.deps)).status, 403);
  const flood = httpDeps({ allow: () => false });
  const limited = await handleProductActions(flood.deps);
  assert.equal(limited.status, 429);
  const many = httpDeps({ readBody: async () => ({ body: { action: "archive", ids: Array.from({ length: 51 }, (_, i) => `x${i}`) } }) });
  const tooMany = await handleProductActions(many.deps);
  assert.equal(tooMany.status, 422);
  assert.equal((await tooMany.json()).error, T.tooMany);
  for (const blocked of [none, csrf, flood, many]) assert.equal(blocked.calls.ran, 0);

  const ok = httpDeps();
  const response = await handleProductActions(ok.deps);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { action: "delete", results: [{ id: "p1", result: "DELETED", hadOrders: false }], summary: { deleted: 1, archived: 0, activated: 0, unchanged: 0, notFound: 0, refused: 0 } });
  assert.equal(ok.calls.changed, 1);

  const conflict = httpDeps({ transaction: async () => { throw Object.assign(new Error("x"), { code: "P2034" }); } });
  assert.equal((await handleProductActions(conflict.deps)).status, 409);
  const broken = httpDeps({ transaction: async () => { throw new Error("db down"); } });
  const failed = await handleProductActions(broken.deps);
  assert.equal(failed.status, 500);
  assert.equal((await failed.json()).error, T.failed);
  assert.deepEqual(PRODUCT_ACTIONS_RATE_LIMIT, { limit: 30, windowMs: 600_000 });
});

// ------------------------------------------------------------------------------------------------ (e) texts
test("PRODUCT-LIFECYCLE-1: approved texts T1-T23 (exact)", () => {
  assert.deepEqual([T.archive, T.activate, T.remove, T.removeProduct, T.reactivate, T.selectAll, T.clearSelection, T.selected(3), T.selectRow("Köynək"), T.storeProductsLink], [
    "Arxivlə", "Aktiv et", "Sil", "Məhsulu sil", "Yenidən aktiv et", "Hamısını seç", "Seçimi təmizlə", "3 məhsul seçilib", "Seç: Köynək", "Bu mağazanın məhsullarını idarə et",
  ]);
  assert.equal(T.confirmDelete, "Məhsul tam silinsin? Şəkilləri, stoku və variantları da silinəcək. Bunu geri qaytarmaq olmur.");
  assert.equal(T.confirmDeleteHasOrders, "Bu məhsulun sifarişləri var, ona görə tam silinə bilməz. Arxivə keçsin? Alıcılar onu görməyəcək, sifariş tarixçəsi qalacaq.");
  assert.equal(T.confirmBulkDelete(4), "4 məhsul silinsin? Sifarişi olmayanlar tam silinəcək, sifarişi olanlar arxivə keçəcək. Silinəni geri qaytarmaq olmur.");
  assert.equal(T.confirmBulkArchive(4), "4 məhsul arxivə keçsin? Alıcılar onları görməyəcək. Sonra yenidən aktiv edə bilərsiniz.");
  assert.deepEqual([T.deleted, T.archivedInstead, T.bulkDeleted(2, 1), T.bulkArchived(5), T.bulkActivated(5), T.notActivated(2), T.failed, T.skuArchived, T.tooMany, T.showArchived], [
    "Məhsul silindi.", "Məhsulun sifarişləri olduğu üçün tam silinmədi, arxivə keçdi.", "2 məhsul silindi, 1 məhsul arxivə keçdi.", "5 məhsul arxivə keçdi.", "5 məhsul aktiv edildi.",
    "2 məhsul aktiv edilmədi: hazır deyil və ya plan limiti dolub.", "Məhsul silinmədi. Yenidən yoxlayın.",
    "Bu məhsul kodu arxivdəki məhsulda istifadə olunur. Həmin məhsulu silin və ya başqa kod yazın.", "Bir dəfədə ən çox 50 məhsul seçmək olar.", "Arxivdəkiləri göstər",
  ]);
});

test("PRODUCT-LIFECYCLE-1: audit labels T24-T28 (not the generic PRODUCT_ status label)", () => {
  assert.deepEqual(PRODUCT_LIFECYCLE_AUDIT, { adminDelete: "ADMIN_PRODUCT_DELETE", adminArchiveInstead: "ADMIN_PRODUCT_ARCHIVE", sellerDelete: "SELLER_PRODUCT_DELETE", sellerArchive: "SELLER_PRODUCT_ARCHIVE", sellerStatus: "SELLER_PRODUCT_STATUS" });
  assert.deepEqual(Object.values(PRODUCT_LIFECYCLE_AUDIT).map((code) => [code, auditActionLabel(code)]), [
    ["ADMIN_PRODUCT_DELETE", "Admin məhsulu sildi"],
    ["ADMIN_PRODUCT_ARCHIVE", "Admin məhsulu arxivə keçirdi (sifarişi var)"],
    ["SELLER_PRODUCT_DELETE", "Satıcı məhsulu sildi"],
    ["SELLER_PRODUCT_ARCHIVE", "Satıcı məhsulu arxivə keçirdi"],
    ["SELLER_PRODUCT_STATUS", "Satıcı məhsul statusunu dəyişdi"],
  ]);
  for (const code of Object.values(PRODUCT_LIFECYCLE_AUDIT)) assert.ok(AUDIT_ACTION_LABELS[code]);
});

test("PRODUCT-LIFECYCLE-1: the dialog text follows the server's order count (owner rule 5) and the result line the answer", () => {
  assert.equal(productActionConfirmText("delete", [0]), T.confirmDelete);
  assert.equal(productActionConfirmText("delete", [3]), T.confirmDeleteHasOrders);
  assert.equal(productActionConfirmText("delete", [0, 2]), T.confirmBulkDelete(2));
  assert.equal(productActionConfirmText("archive", [0]), PRODUCT_ARCHIVE_EXISTING_TEXT.confirm);
  assert.equal(productActionConfirmText("archive", [0, 0, 1]), T.confirmBulkArchive(3));
  assert.equal(productActionConfirmText("activate", [0]), null, "activating can be undone: no dialog");
  assert.deepEqual([productActionConfirmLabel("delete", [0]), productActionConfirmLabel("delete", [1]), productActionConfirmLabel("delete", [0, 1]), productActionConfirmLabel("archive", [0])], ["Sil", "Arxivlə", "Sil", "Arxivlə"]);
  const s = (o: Partial<Record<"deleted" | "archived" | "activated" | "refused", number>>) => ({ deleted: 0, archived: 0, activated: 0, unchanged: 0, notFound: 0, refused: 0, ...o });
  assert.equal(productActionResultText("delete", 1, s({ deleted: 1 })), T.deleted);
  assert.equal(productActionResultText("delete", 1, s({ archived: 1 })), T.archivedInstead);
  assert.equal(productActionResultText("delete", 3, s({ deleted: 2, archived: 1 })), T.bulkDeleted(2, 1));
  assert.equal(productActionResultText("archive", 1, s({ archived: 1 })), PRODUCT_ARCHIVE_EXISTING_TEXT.done);
  assert.equal(productActionResultText("archive", 4, s({ archived: 4 })), T.bulkArchived(4));
  assert.equal(productActionResultText("activate", 3, s({ activated: 1, refused: 2 })), `${T.bulkActivated(1)} ${T.notActivated(2)}`);
});

// ------------------------------------------------------------------------------------------------ (f) seller edit
const patchValues = (w: ReturnType<typeof patchWorld>, id: string, extra: Record<string, unknown>) => {
  const p = w.state.products.find((r) => r.id === id)!;
  return { name: p.name, description: null, sku: p.sku, price: 30, discountPrice: null, categoryId: "cat-1", brandId: null, images: [], status: p.status, ...extra } as Parameters<typeof updateVendorProduct>[1]["values"];
};

test("PRODUCT-LIFECYCLE-1 (G8 + audit): seller edit - archived code gets T21; a status change writes SELLER_PRODUCT_STATUS", async () => {
  const w = patchWorld({ stores: [{ id: "s1", plan: "basic" }], products: [{ id: "old", storeId: "s1", status: "ARCHIVED" }, { id: "live", storeId: "s1", status: "ACTIVE" }, { id: "draft", storeId: "s1", status: "DRAFT" }], standardStock: { old: 1, live: 1, draft: 1 } });
  await assert.rejects(() => w.db.$transaction((tx) => updateVendorProduct(tx as never, { storeId: "s1", productId: "draft", values: patchValues(w, "draft", { sku: "code-old" }), isOwnedImage: () => true, actorUserId: "seller-1" })),
    (error: unknown) => error instanceof VendorProductPatchError && error.code === "SKU_CONFLICT_ARCHIVED");
  await assert.rejects(() => w.db.$transaction((tx) => updateVendorProduct(tx as never, { storeId: "s1", productId: "draft", values: patchValues(w, "draft", { sku: "code-live" }), isOwnedImage: () => true, actorUserId: "seller-1" })),
    (error: unknown) => error instanceof VendorProductPatchError && error.code === "SKU_CONFLICT");
  await w.db.$transaction((tx) => updateVendorProduct(tx as never, { storeId: "s1", productId: "live", values: patchValues(w, "live", { status: "ARCHIVED" }), isOwnedImage: () => true, actorUserId: "seller-1" }));
  assert.deepEqual(w.state.audits.map((a) => [a.action, a.metadata]), [["SELLER_PRODUCT_STATUS", { storeId: "s1", previousStatus: "ACTIVE", nextStatus: "ARCHIVED" }]]);
  await w.db.$transaction((tx) => updateVendorProduct(tx as never, { storeId: "s1", productId: "live", values: patchValues(w, "live", { name: "Yeni ad" }), isOwnedImage: () => true, actorUserId: "seller-1" }));
  await w.db.$transaction((tx) => updateVendorProduct(tx as never, { storeId: "s1", productId: "live", values: patchValues(w, "live", { status: "DRAFT" }), isOwnedImage: () => true, actorUserId: "admin-1", actor: "ADMIN" }));
  assert.equal(w.state.audits.length, 1, "no row for an unchanged status, none for the admin edit");
  assert.match(read("lib/catalog-import-persistence.ts"), /product\."status"::text AS "status"/);
});

test("PRODUCT-LIFECYCLE-1 (G3): seller edit - taking a product out of the archive checks the variant limit", async () => {
  const w = patchWorld({ stores: [{ id: "s1", plan: "basic", activeVariantsElsewhere: 2_999 }], products: [{ id: "p", storeId: "s1", status: "ARCHIVED" }], variants: [{ id: "v1", productId: "p", colour: "Qırmızı", size: "M" }, { id: "v2", productId: "p", colour: "Mavi", size: "M" }] });
  await assert.rejects(() => w.db.$transaction((tx) => updateVendorProduct(tx as never, { storeId: "s1", productId: "p", values: patchValues(w, "p", { status: "DRAFT" }), isOwnedImage: () => true, actorUserId: "seller-1" })),
    (error: unknown) => error instanceof Error && error.message === "VARIANT_LIMIT_REACHED");
  assert.equal(w.state.products[0].status, "ARCHIVED");
  const roomy = patchWorld({ stores: [{ id: "s1", plan: "basic", activeVariantsElsewhere: 2_998 }], products: [{ id: "p", storeId: "s1", status: "ARCHIVED" }], variants: [{ id: "v1", productId: "p", colour: "Qırmızı", size: "M" }, { id: "v2", productId: "p", colour: "Mavi", size: "M" }] });
  await roomy.db.$transaction((tx) => updateVendorProduct(tx as never, { storeId: "s1", productId: "p", values: patchValues(roomy, "p", { status: "DRAFT" }), isOwnedImage: () => true, actorUserId: "seller-1" }));
  assert.equal(roomy.state.products[0].status, "DRAFT");
});
// The wiring pins (routes, checkout lock order, UI) are in scripts/product-lifecycle-1-wiring.test.ts.

