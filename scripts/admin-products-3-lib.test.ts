/**
 * ADMIN-PRODUCTS-3 commit 1: the seller create transaction moved to lib/store-product-create.ts with an actor parameter.
 * The seller path runs through the lib against an in-memory fake (scripts/store-product-create-fake.ts) and behaves
 * exactly as before; the moved code equals the BASE route except the two renames and the admin-only lines.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createStoreProduct } from "../lib/store-product-create";
import { changedFiles, git, showAt, visibleStrings } from "./admin-products-1-scan";
import { fakeWorld, ownImage, productBody } from "./store-product-create-fake";

const BASE = "4705093";
const TASK = git("log", "--format=%H", "--grep=^ADMIN-PRODUCTS-3 lib:", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const at = (path: string) => showAt(TASK, path);
const ROUTE = "app/api/vendor/[storeId]/products/route.ts";
const LIB = "lib/store-product-create.ts";
const seller = { kind: "SELLER" as const, userId: "seller-1" };
const run = async (world: ReturnType<typeof fakeWorld>, body: unknown, storeId = "store-1") => {
  const response = await createStoreProduct(world.db, { storeId, actor: seller, body });
  return { status: response.status, json: await response.json() as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

test("seller DRAFT: created with a generated code, stock row and stock history by the seller; no audit row", async () => {
  const world = fakeWorld({ stores: [{ id: "store-1", plan: null }] });
  const { status, json } = await run(world, productBody({ images: [ownImage("store-1")] }));
  assert.equal(status, 201);
  assert.equal(json.product.status, "DRAFT");
  assert.equal(json.product.storeId, "store-1");
  assert.match(String(json.product.sku), /\S/, "a product code is generated");
  assert.deepEqual(world.state.inventory.map((row) => [row.productId, row.quantity]), [[json.product.id, 3]]);
  assert.deepEqual(world.state.adjustments.map((row) => [row.actorUserId, row.delta, row.reason]), [["seller-1", 3, "İlkin stok təyin edildi"]]);
  assert.equal(world.state.audits.length, 0, "the seller path writes no audit row (as before)");
});

test("seller ACTIVE: needs the current seller terms (409 SELLER_TERMS_REQUIRED), then eligibility and the product limit", async () => {
  const noTerms = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }], sellerAccepted: false });
  const gated = await run(noTerms, productBody({ status: "ACTIVE", images: [ownImage("store-1")] }));
  assert.equal(gated.status, 409);
  assert.equal(gated.json.code, "SELLER_TERMS_REQUIRED");
  assert.equal(noTerms.state.products.length, 0);

  const ok = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }], sellerAccepted: true });
  const published = await run(ok, productBody({ status: "ACTIVE", images: [ownImage("store-1")] }));
  assert.equal(published.status, 201);
  assert.equal(published.json.product.status, "ACTIVE");

  const full = fakeWorld({ stores: [{ id: "store-1", plan: "basic", activeProducts: 1000 }], sellerAccepted: true });
  const limited = await run(full, productBody({ status: "ACTIVE", images: [ownImage("store-1")] }));
  assert.equal(limited.status, 403);
  assert.equal(limited.json.code, "PRODUCT_LIMIT_REACHED");
  assert.equal(limited.json.error, "BASIC paketində maksimum 1 000 aktiv məhsul yerləşdirə bilərsiniz. Daha çox məhsul üçün PRO paketinə keçin.");
  assert.equal(full.state.products.length, 0, "rolled back");

  const ineligible = fakeWorld({ stores: [{ id: "store-1", plan: null }], sellerAccepted: true });
  const refused = await run(ineligible, productBody({ status: "ACTIVE", images: [ownImage("store-1")] }));
  assert.equal(refused.status, 409);
  assert.equal(refused.json.error, "Məhsul yalnız aktiv mağaza, satıcı hesabı və abunəlik olduqda yayımlana bilər");
});

test("seller SKU conflicts: same product code in the same store; variant code anywhere", async () => {
  const world = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }, { id: "store-2", plan: "basic" }], existing: [{ storeId: "store-1", sku: "ABC-1", variantSku: "V-RED" }] });
  const clash = await run(world, productBody({ sku: " abc-1 " }));
  assert.deepEqual([clash.status, clash.json.error], [409, "Bu məhsul kodu mağazanızda artıq istifadə olunur"]);
  const otherStore = await run(world, productBody({ sku: "ABC-1" }), "store-2");
  assert.equal(otherStore.status, 201, "product codes are per store");
  const variantClash = await run(world, productBody({ variantsEnabled: true, variants: [{ name: "Qırmızı", options: { rəng: "Qırmızı" }, sku: "v-red" }] }), "store-2");
  assert.deepEqual([variantClash.status, variantClash.json.error], [409, "Bu seçim məhsul kodu başqa seçimdə istifadə olunur"]);
  const duplicateInBody = await run(world, productBody({ variantsEnabled: true, variants: [{ name: "A", options: { ölçü: "S" }, sku: "X1" }, { name: "B", options: { ölçü: "M" }, sku: "x1" }] }));
  assert.deepEqual([duplicateInBody.status, duplicateInBody.json.error], [409, "Seçimlərin məhsul kodları təkrarlana bilməz"]);
});

test("seller variant limit and plan: active variants need a plan and fit the limit (existing answers)", async () => {
  const variants = [{ name: "S", options: { ölçü: "S" }, quantity: 2 }];
  const noPlan = fakeWorld({ stores: [{ id: "store-1", plan: null }] });
  const refused = await run(noPlan, productBody({ variantsEnabled: true, variants }));
  assert.deepEqual([refused.status, refused.json.code], [409, "SUBSCRIPTION_REQUIRED"]);
  const full = fakeWorld({ stores: [{ id: "store-1", plan: "basic", activeVariants: 3000 }] });
  const limited = await run(full, productBody({ variantsEnabled: true, variants }));
  assert.deepEqual([limited.status, limited.json.code], [403, "VARIANT_LIMIT_REACHED"]);
  assert.equal(full.state.products.length, 0);
  const ok = fakeWorld({ stores: [{ id: "store-1", plan: "basic", activeVariants: 2999 }] });
  const created = await run(ok, productBody({ variantsEnabled: true, variants }));
  assert.equal(created.status, 201);
  assert.deepEqual(ok.state.adjustments.map((row) => [row.actorUserId, row.delta]), [["seller-1", 2]]);
});

test("seller image ownership and other early checks keep their texts", async () => {
  const world = fakeWorld({ stores: [{ id: "store-1", plan: "basic" }] });
  const foreign = await run(world, productBody({ images: [ownImage("store-2")] }));
  assert.deepEqual([foreign.status, foreign.json.error], [422, "Yalnız bu mağazaya yüklənmiş şəkillərdən istifadə edin"]);
  const external = await run(world, productBody({ images: ["https://example.com/a.jpg"] }));
  assert.equal(external.status, 422);
  const discount = await run(world, productBody({ discountPrice: 30 }));
  assert.deepEqual([discount.status, discount.json.error], [422, "Endirimli qiymət əsas qiymətdən aşağı olmalıdır"]);
  const brand = await run(world, productBody({ brandId: "brand-x" }));
  assert.deepEqual([brand.status, brand.json.error], [422, "Brend tapılmadı"]);
  const invalid = await run(world, { name: "x" });
  assert.deepEqual([invalid.status, invalid.json.error], [422, "Məhsul məlumatlarını yoxlayın"]);
  assert.equal(world.state.products.length, 0);
});

test("the moved code equals the BASE seller route (renames: access.storeId -> storeId, access.user.id -> actor.userId)", () => {
  const base = showAt(BASE, ROUTE);
  const from = base.indexOf("  const parsed = vendorProductCreateSchema.safeParse(body);");
  const baseBody = base.slice(from, base.lastIndexOf("}")).replaceAll("access.storeId", "storeId").replaceAll("access.user.id", "actor.userId");
  const lib = at(LIB);
  const libBody = lib.slice(lib.indexOf("  const parsed = vendorProductCreateSchema.safeParse(body);"), lib.lastIndexOf("}"))
    .replace("  // Admin: always a draft.\n  const value = actor.kind === \"ADMIN\" ? { ...parsed.data, status: \"DRAFT\" as const } : parsed.data;\n", "  const value = parsed.data;\n")
    .replace(/      if \(actor\.kind === "ADMIN"\) \{\n        await tx\.auditLog\.create\([^\n]*\n      \}\n/, "");
  assert.equal(libBody, baseBody);
  // The seller route keeps auth and the body cap, then delegates.
  const route = at(ROUTE);
  assert.ok(route.includes('if (!access || access.user.role !== "VENDOR") return NextResponse.json({ error: "Mağazaya giriş icazəsi yoxdur" }, { status: 403 });'));
  assert.ok(route.includes("try { body = await readJsonCapped(request, JSON_BODY_LIMITS.product); }"));
  assert.ok(route.includes('return createStoreProduct(db, { storeId: access.storeId, actor: { kind: "SELLER", userId: access.user.id }, body });'));
  // The GET part is untouched.
  const getPart = (text: string) => text.slice(text.indexOf("export async function GET"), text.indexOf("export async function POST"));
  assert.equal(getPart(route), getPart(base));
});

const PINS = ["scripts/cleanup-1.test.ts", "scripts/legal-acceptance-b.test.ts", "scripts/product-category-choice.test.ts", "scripts/public-store-eligibility.test.ts", "scripts/stock-quantity.test.ts"];

test("no new visible text (texts moved from the route to the lib); exact files", () => {
  const count = new Map<string, number>();
  for (const path of [ROUTE, LIB]) {
    for (const text of visibleStrings(showAt(BASE, path))) count.set(text, (count.get(text) ?? 0) - 1);
    for (const text of visibleStrings(at(path))) count.set(text, (count.get(text) ?? 0) + 1);
  }
  const added = [...count].filter(([, n]) => n > 0).map(([text]) => text);
  // Code only: the audit entity type of the admin branch.
  assert.deepEqual(added.sort(), ["Product"]);
  assert.deepEqual([...count].filter(([, n]) => n < 0), []);
  const expected = [ROUTE, LIB, ...PINS, "scripts/admin-products-3-lib.test.ts", "scripts/store-product-create-fake.ts"].sort();
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(BASE, TASK, "components", "app/vendor", "app/(customer)", "prisma", "package.json", "package-lock.json"), []);
});
