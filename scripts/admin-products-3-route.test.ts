/**
 * ADMIN-PRODUCTS-3 commit 2: POST /api/admin/stores/[storeId]/products (lib/admin-store-product-create.ts) with injected
 * fakes and the in-memory store world (scripts/store-product-create-fake.ts): admin only, CSRF, id format, rate limit,
 * unknown store, forced DRAFT, no seller-terms gate, foreign images, variant limit, duplicate SKU, audit row and stock
 * history with the admin as actor, other stores untouched; route wiring; texts; scope.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ADMIN_STORE_PRODUCT_CREATE_RATE_LIMIT, handleAdminStoreProductCreate, type AdminStoreProductCreateDeps } from "../lib/admin-store-product-create";
import { AUDIT_ACTION_LABELS } from "../lib/audit-action-labels";
import { changedFiles, git, showAt, visibleDiff } from "./admin-products-1-scan";
import { fakeWorld, ownImage, productBody } from "./store-product-create-fake";

const BASE = "4705093";
const commitOf = (prefix: string) => git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const LIB_COMMIT = commitOf("ADMIN-PRODUCTS-3 lib:");
const TASK = commitOf("ADMIN-PRODUCTS-3 route:");
const at = (path: string) => showAt(TASK, path);
const FROM = LIB_COMMIT ?? BASE;
const ROUTE = "app/api/admin/stores/[storeId]/products/route.ts";
const HANDLER = "lib/admin-store-product-create.ts";

function setup(world: ReturnType<typeof fakeWorld>, body: unknown, over: Partial<AdminStoreProductCreateDeps> = {}) {
  const log = { bodies: 0 };
  const deps: AdminStoreProductCreateDeps = {
    requireAdmin: async () => ({ id: "admin-1" }),
    csrf: () => null,
    allow: () => true,
    storeExists: async (id) => id === "store-1" || id === "store-2",
    readBody: async () => { log.bodies++; return { body }; },
    db: world.db,
    ...over,
  };
  return { deps, log };
}
const call = async (storeId: string, deps: AdminStoreProductCreateDeps) => {
  const response = await handleAdminStoreProductCreate(storeId, deps);
  return { status: response.status, json: await response.json().catch(() => ({})) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

test("not admin / CSRF / bad id / rate limited / unknown store: nothing read, nothing created", async () => {
  const cases: Array<[string, Partial<AdminStoreProductCreateDeps>, string, number]> = [
    ["not admin", { requireAdmin: async () => null }, "store-1", 403],
    ["csrf", { csrf: () => new Response("{}", { status: 403 }) }, "store-1", 403],
    ["bad id", {}, "a b", 422],
    ["rate limited", { allow: () => false }, "store-1", 429],
    ["unknown store", {}, "store-404", 404],
  ];
  for (const [name, over, storeId, status] of cases) {
    const world = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }] });
    const { deps, log } = setup(world, productBody(), over);
    assert.equal((await call(storeId, deps)).status, status, name);
    assert.deepEqual([log.bodies, world.state.products.length], [0, 0], name);
  }
  assert.deepEqual(ADMIN_STORE_PRODUCT_CREATE_RATE_LIMIT, { limit: 30, windowMs: 60_000 });
});

test("an oversized body answers with the route's ready response (413 from the cap)", async () => {
  const world = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }] });
  const tooLarge = new Response(JSON.stringify({ code: "BODY_TOO_LARGE" }), { status: 413 });
  const { deps } = setup(world, null, { readBody: async () => ({ response: tooLarge }) });
  assert.equal((await call("store-1", deps)).status, 413);
});

test("always a DRAFT, even when the body says ACTIVE; no seller-terms gate; audit row + stock history by the admin", async () => {
  const world = fakeWorld({ stores: [{ id: "store-1", plan: null }, { id: "store-2", plan: "basic" }], sellerAccepted: false });
  const { deps } = setup(world, productBody({ status: "ACTIVE", sku: "ADM-1", images: [ownImage("store-1", 1), ownImage("store-1", 2)] }));
  const { status, json } = await call("store-1", deps);
  assert.equal(status, 201, "no plan, no terms: a draft is still allowed");
  assert.equal(json.product.status, "DRAFT");
  assert.equal(json.product.storeId, "store-1");
  assert.deepEqual(world.state.products.map((row) => [row.storeId, row.status]), [["store-1", "DRAFT"]], "nothing in other stores");
  assert.deepEqual(world.state.adjustments.map((row) => [row.actorUserId, row.delta]), [["admin-1", 3]]);
  assert.deepEqual(world.state.audits, [{
    actorId: "admin-1", action: "ADMIN_PRODUCT_CREATE", entityType: "Product", entityId: json.product.id,
    // The saved (normalised) product code, as the seller schema stores it.
    metadata: { storeId: "store-1", sku: json.product.sku, variantCount: 0, imageCount: 2 },
  }]);
  assert.equal(json.product.sku, "adm-1");
  assert.equal(AUDIT_ACTION_LABELS.ADMIN_PRODUCT_CREATE, "Admin məhsul yaratdı");
});

test("images must be this store's own uploads (seller texts)", async () => {
  const world = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }, { id: "store-2", plan: "basic" }] });
  for (const images of [[ownImage("store-2")], ["https://example.com/a.jpg"]]) {
    const { deps } = setup(world, productBody({ images }));
    const { status, json } = await call("store-1", deps);
    assert.deepEqual([status, json.error], [422, "Yalnız bu mağazaya yüklənmiş şəkillərdən istifadə edin"]);
  }
  const { deps } = setup(world, productBody({ variantsEnabled: true, variants: [{ name: "S", options: { ölçü: "S" }, images: [ownImage("store-2")] }] }));
  assert.deepEqual(Object.values(await call("store-1", deps)).slice(0, 1), [422]);
  assert.equal(world.state.products.length, 0);
});

test("variants: the variant limit and plan rule are the seller's; stock history per variant by the admin", async () => {
  const variants = [{ name: "S", options: { ölçü: "S" }, quantity: 2 }, { name: "M", options: { ölçü: "M" }, quantity: 0 }];
  const noPlan = fakeWorld({ stores: [{ id: "store-1", plan: null }] });
  const refused = await call("store-1", setup(noPlan, productBody({ variantsEnabled: true, variants })).deps);
  assert.deepEqual([refused.status, refused.json.code, refused.json.error], [409, "SUBSCRIPTION_REQUIRED", "Bu əməliyyat üçün aktiv mağaza və abunəlik tələb olunur."]);
  const full = fakeWorld({ stores: [{ id: "store-1", plan: "basic", activeVariants: 2999 }] });
  const limited = await call("store-1", setup(full, productBody({ variantsEnabled: true, variants })).deps);
  assert.deepEqual([limited.status, limited.json.code], [403, "VARIANT_LIMIT_REACHED"]);
  assert.equal(full.state.products.length + full.state.audits.length, 0, "rolled back, no audit row");
  const ok = fakeWorld({ stores: [{ id: "store-1", plan: "basic", activeVariants: 10 }] });
  const created = await call("store-1", setup(ok, productBody({ variantsEnabled: true, variants })).deps);
  assert.equal(created.status, 201);
  assert.deepEqual(ok.state.adjustments.map((row) => [row.actorUserId, row.delta]), [["admin-1", 2]], "only the variant with stock");
  assert.equal(ok.state.audits[0].metadata && (ok.state.audits[0].metadata as { variantCount: number }).variantCount, 2);
});

test("duplicate product code in the store -> the seller's 409 text; nothing created, no audit row", async () => {
  const world = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }], existing: [{ storeId: "store-1", sku: "DUP-1" }] });
  const { status, json } = await call("store-1", setup(world, productBody({ sku: "dup-1" })).deps);
  assert.deepEqual([status, json.error], [409, "Bu məhsul kodu mağazanızda artıq istifadə olunur"]);
  assert.deepEqual([world.state.products.length, world.state.audits.length], [1, 0], "only the existing product");
});

test("route wiring: admin role, CSRF, limiter scope, product body cap, store look-up, prisma", () => {
  const route = at(ROUTE);
  for (const part of [
    'requireAdmin: () => requireRole("ADMIN"),',
    "csrf: () => csrfRejection(request),",
    'allow: (adminId) => allowAdminRequest("admin-store-product-create", adminId, request.headers, ADMIN_STORE_PRODUCT_CREATE_RATE_LIMIT),',
    "storeExists: async (id) => Boolean(await prisma.store.findUnique({ where: { id }, select: { id: true } })),",
    "try { return { body: await readJsonCapped(request, JSON_BODY_LIMITS.product) }; }",
    'catch (error) { return { response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Məhsul məlumatı yanlışdır" }, { status: 400 }) }; }',
    "db: prisma,",
  ]) assert.ok(route.includes(part), part);
  assert.ok(at(HANDLER).includes('return createStoreProduct(deps.db, { storeId, actor: { kind: "ADMIN", userId: admin.id }, body: read.body });'));
  assert.ok(at("lib/admin-request-limit.ts").includes('| "admin-store-product-create",'));
});

test("texts: only the audit label is new; every answer reuses an existing text", () => {
  const { removed, added } = visibleDiff(FROM, TASK, [ROUTE, HANDLER, "lib/admin-request-limit.ts", "lib/audit-action-labels.ts"]);
  assert.deepEqual(removed, []);
  const reused = ["İcazə yoxdur", "Mağaza identifikatoru yanlışdır", "Mağaza tapılmadı", "Məhsul məlumatı yanlışdır"];
  const before = ["app/api/admin/stores/[storeId]/publish-drafts/route.ts", "lib/admin-store-publish-drafts.ts", "app/api/vendor/[storeId]/products/route.ts"].map((path) => showAt(BASE, path)).join("\n");
  for (const text of reused) assert.ok(before.includes(`"${text}"`), text);
  const fresh = added.map((line) => line.slice(line.indexOf(": ") + 2)).filter((text) => !reused.includes(text) && text !== "Promise");
  assert.deepEqual(fresh, ["Admin məhsul yaratdı"]);
});

test("scope: exact files after commit 1; no UI, customer, seller page, prisma or package file", () => {
  const expected = [ROUTE, HANDLER, "lib/admin-request-limit.ts", "lib/audit-action-labels.ts", "scripts/admin-products-3-route.test.ts", "scripts/multi-process.test.ts", "scripts/sec-fix-2.test.ts"].sort();
  const files = changedFiles(FROM, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(FROM, TASK, "components", "app/admin", "app/vendor", "app/(customer)", "app/api/vendor", "lib/store-product-create.ts", "prisma", "package.json", "package-lock.json"), []);
});
