/**
 * PRODUCT-LIFECYCLE-1 on real PostgreSQL (the 5433 verify cluster, scratch schema plc1 ONLY) and a running localhost
 * build of this branch started on the same schema and SESSION_SECRET.
 *   (1) the real foreign keys: an ordered product (cancelled order) cannot be deleted by the database; the lib archives it
 *   (2) a never-ordered product in another customer's cart: the database refuses a plain delete (CartItem RESTRICT); the
 *       lib removes the cart line, then the product; variants, stock, stock history, home slot and review go (CASCADE),
 *       the chat thread stays without the product (SET NULL)
 *   (3) race, delete first: the delete holds the product; a checkout of it waits, then gets 409 PRODUCT_UNAVAILABLE with
 *       the existing text (never a 500, never an order line pointing to nothing)
 *   (4) race, checkout first: the checkout holds the product (FOR SHARE); the delete waits, then sees the order line and
 *       archives instead
 *   (5) burst: 8 simultaneous checkouts + the seller's HTTP delete of the same product, 3 rounds: no 5xx, consistent end
 *   (6) photos (local driver): after the delete commits, the product's own unused file is removed, a file another
 *       product uses is kept
 * Orders in (1) are written directly; in (3)-(5) the checkouts run against the scratch server only (Epoint and e-mail
 * are off there). Every fixture uses fake .invalid e-mails and random tags.
 * Safety: database only through BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL (loopback, port 5433, name contains "verify")
 * with BAGATI_VERIFY_SCHEMA=plc1 (never migrates). Skips (NOT VERIFIED) without PLC1_BASE_URL / SESSION_SECRET / the cluster.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";
import { LEGAL_VERSIONS } from "../lib/legal-versions";
import { runProductAction, runProductActionInTransaction } from "../lib/product-removal";

function guarded(): { url: string; base: string; secret: Uint8Array } | { refuse: string } | { skip: string } {
  const raw = process.env.BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL;
  if (!raw) return { skip: "verify database URL is not set" };
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return { refuse: "the verify URL is not a valid URL" }; }
  if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) return { refuse: "verify database host must be loopback" };
  if (parsed.port !== "5433") return { refuse: "verify database port must be exactly 5433" };
  if (!decodeURIComponent(parsed.pathname).includes("verify")) return { refuse: "verify database name must contain \"verify\"" };
  if (process.env.BAGATI_VERIFY_SCHEMA !== "plc1") return { skip: "BAGATI_VERIFY_SCHEMA=plc1 is not set" };
  const base = process.env.PLC1_BASE_URL;
  if (!base) return { skip: "PLC1_BASE_URL is not set (needs a running localhost build)" };
  if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) return { refuse: "PLC1_BASE_URL must be localhost" };
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) return { skip: "SESSION_SECRET (same as the server) is not set" };
  parsed.searchParams.set("schema", "plc1");
  if (parsed.searchParams.getAll("schema").join() !== "plc1") return { refuse: "schema not replaced" };
  // The lib's after-commit photo cleanup uses the app's own client (lib/prisma.ts): it must point at plc1 too.
  const app = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
  if (!app || app.port !== "5433" || app.searchParams.getAll("schema").join() !== "plc1") return { refuse: "DATABASE_URL must be the same plc1 scratch URL" };
  return { url: parsed.toString(), base: base.replace(/\/$/, ""), secret: new TextEncoder().encode(secret) };
}

const guard = guarded();
let db: PrismaClient | null = null;
const createdUploadDirs: string[] = [];
after(async () => {
  for (const dir of createdUploadDirs) rmSync(dir, { recursive: true, force: true });
  await db?.$disconnect();
});

async function client(t: { skip: (message: string) => void }): Promise<PrismaClient | null> {
  if ("skip" in guard) { t.skip(`NOT VERIFIED: ${guard.skip}`); return null; }
  if ("refuse" in guard) throw new Error(`refusing: ${guard.refuse}`);
  if (!db) {
    db = new PrismaClient({ datasources: { db: { url: guard.url } } });
    const [where] = await db.$queryRaw<{ port: number; schema: string; db: string }[]>`SELECT inet_server_port() AS port, current_schema() AS schema, current_database() AS db`;
    if (Number(where.port) !== 5433 || where.schema !== "plc1" || !where.db.includes("verify")) throw new Error(`refusing: ${JSON.stringify(where)}`);
  }
  return db;
}
const g = () => guard as { url: string; base: string; secret: Uint8Array };

// ------------------------------------------------------------------------------------------------- fixtures
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
let shared: { cityId: string; categoryId: string; planId: string } | null = null;
async function base(p: PrismaClient) {
  if (shared) return shared;
  const tag = randomUUID().slice(0, 8);
  const city = await p.city.create({ data: { name: `Bakı ${tag}`, slug: `baki-${tag}` } });
  const category = await p.category.create({ data: { name: `Kateqoriya ${tag}`, slug: `cat-${tag}`, sortOrder: 10 } });
  const plan = await p.subscriptionPlan.findFirst({ where: { slug: "pro" } }) ?? await p.subscriptionPlan.create({ data: { name: `Pro ${tag}`, slug: "pro", monthlyPrice: 49 } });
  shared = { cityId: city.id, categoryId: category.id, planId: plan.id };
  return shared;
}
async function session(p: PrismaClient, userId: string) {
  const id = randomUUID(), expiresAt = new Date(Date.now() + 3_600_000);
  await p.authSession.create({ data: { id, userId, expiresAt } });
  return new SignJWT({ sub: userId, jti: id }).setProtectedHeader({ alg: "HS256" }).setIssuer("bagati").setAudience("bagati-session").setIssuedAt().setExpirationTime(Math.floor(expiresAt.getTime() / 1000)).sign(g().secret);
}
async function makeStore(p: PrismaClient) {
  const b = await base(p); const tag = randomUUID().slice(0, 8);
  const seller = await p.user.create({ data: { email: `seller-${tag}@plc1.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: `Mağaza ${tag}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `Satıcı ${tag}`, voen: "1234567890", legalAddress: "Bakı" } } }, include: { vendorProfile: true } });
  const store = await p.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: b.cityId, name: `Mağaza ${tag}`, slug: `store-${tag}`, status: "ACTIVE", origin: "SELLER_SUBMITTED", isActive: true, legalInfoApproved: true, deliveryFee: 0, freeDeliveryThreshold: 0, contactPhone: "+994501112233", address: "Bakı",
    subscription: { create: { planId: b.planId, status: "ACTIVE", startedAt: hoursAgo(480), currentPeriodStart: hoursAgo(480), currentPeriodEnd: hoursAgo(-240), accessSource: "ADMIN_MANUAL" } } } });
  return { store, sellerId: seller.id };
}
async function makeProduct(p: PrismaClient, storeId: string, opts: { stock?: number; images?: string[] } = {}) {
  const b = await base(p); const tag = randomUUID().slice(0, 8);
  return p.product.create({ data: { storeId, categoryId: b.categoryId, sku: `PLC1-${tag}`, name: `Məhsul ${tag}`, slug: `p-${tag}`, price: 10, status: "ACTIVE", images: opts.images ?? [], inventory: { create: { quantity: opts.stock ?? 50, lowStockThreshold: 0 } } }, include: { inventory: true } });
}
async function makeCustomer(p: PrismaClient, cart: { productId: string; quantity: number }[]) {
  const b = await base(p); const tag = randomUUID().slice(0, 8);
  const user = await p.user.create({ data: { email: `buyer-${tag}@plc1.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date(), customerProfile: { create: { firstName: "Test", lastName: "Alıcı" } } } });
  await p.legalAcceptance.create({ data: { userId: user.id, document: "CUSTOMER_TERMS", version: LEGAL_VERSIONS.CUSTOMER_TERMS, source: "REGISTER_EMAIL" } });
  const address = await p.address.create({ data: { userId: user.id, cityId: b.cityId, recipientName: "Test Alıcı", phone: "+994501234567", line1: "Test küçəsi 1", isDefault: true } });
  await p.cart.create({ data: { userId: user.id, items: { create: cart } } });
  return { id: user.id, addressId: address.id, token: await session(p, user.id) };
}
async function checkout(customer: { addressId: string; token: string }) {
  const response = await fetch(`${g().base}/api/orders`, { method: "POST", headers: { "content-type": "application/json", origin: g().base, cookie: `bagati_session=${customer.token}` }, body: JSON.stringify({ addressId: customer.addressId }) });
  const body = await response.json().catch(() => null) as { code?: string; error?: string } | null;
  return { status: response.status, code: body?.code ?? null, error: body?.error ?? null };
}
/** Waits until a statement matching `like` is blocked on a row lock (pg_stat_activity). */
async function waitForLockWait(p: PrismaClient, like: string) {
  for (let i = 0; i < 400; i++) {
    const [row] = await p.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE ${like}`;
    if (row.n > 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`nothing waited on: ${like}`);
}
async function orphanOrderLines(p: PrismaClient) {
  const [row] = await p.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "OrderItem" oi LEFT JOIN "Product" pr ON pr."id" = oi."productId" WHERE pr."id" IS NULL`;
  return row.n;
}
const SELLER = (userId: string) => ({ kind: "SELLER" as const, userId });
/** PostgreSQL answers an ON DELETE RESTRICT key with SQLSTATE 23001 (Prisma passes it on as an unknown request error). */
const restrictViolation = (constraint: string) => (error: unknown) => {
  const text = String((error as { message?: string })?.message ?? "");
  return text.includes("23001") && text.includes("violates RESTRICT setting of foreign key constraint") && text.includes(constraint);
};

// ------------------------------------------------------------------------------------------------- (1)
test("PLC1 (1): an ordered product (cancelled order) cannot be deleted by the database; the lib archives it", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const product = await makeProduct(p, store.id);
  const buyer = await makeCustomer(p, []);
  await p.order.create({ data: { userId: buyer.id, status: "CANCELLED", subtotal: 10, total: 10, addressSnapshot: { line1: "Test" }, storeOrders: { create: { storeId: store.id, status: "CANCELLED", subtotal: 10, items: { create: { productId: product.id, productName: product.name, unitPrice: 10, quantity: 1, lineTotal: 10 } } } } } });
  await assert.rejects(() => p.product.delete({ where: { id: product.id } }), restrictViolation("OrderItem_productId_fkey"));
  const { rows } = await p.$transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER(sellerId), action: "delete", ids: [product.id], storeId: store.id }));
  assert.deepEqual(rows, [{ id: product.id, result: "ARCHIVED", hadOrders: true }]);
  assert.equal((await p.product.findUniqueOrThrow({ where: { id: product.id } })).status, "ARCHIVED");
  const audit = await p.auditLog.findFirstOrThrow({ where: { entityId: product.id } });
  assert.equal(audit.action, "SELLER_PRODUCT_ARCHIVE");
});

// ------------------------------------------------------------------------------------------------- (2)
test("PLC1 (2): never ordered + in another customer's cart: RESTRICT refuses a plain delete; the lib deletes cleanly", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const product = await makeProduct(p, store.id);
  const other = await makeProduct(p, store.id);
  await p.productVariant.create({ data: { productId: product.id, name: "Qırmızı / M", options: { Rəng: "Qırmızı", Ölçü: "M" }, inventory: { create: { productId: product.id, quantity: 2 } } } });
  await p.inventoryAdjustment.create({ data: { inventoryId: product.inventory[0].id, actorUserId: sellerId, delta: 5, previousQuantity: 45, newQuantity: 50, reason: "PLC1" } });
  const buyer = await makeCustomer(p, [{ productId: product.id, quantity: 1 }, { productId: other.id, quantity: 1 }]);
  await p.review.create({ data: { userId: buyer.id, productId: product.id, rating: 5 } });
  const position = 9_000 + Math.floor(Math.random() * 900);
  await p.homepageFeaturedProduct.create({ data: { productId: product.id, position } });
  const chat = await p.conversation.create({ data: { storeId: store.id, customerId: buyer.id, context: "PRODUCT", contextKey: `product:${product.id}`, productId: product.id, lastMessagePreview: "Salam", lastSenderRole: "CUSTOMER" } });
  await assert.rejects(() => p.product.delete({ where: { id: product.id } }), restrictViolation("CartItem_productId_fkey"));

  const { rows, images } = await p.$transaction((tx) => runProductActionInTransaction(tx, { actor: SELLER(sellerId), action: "delete", ids: [product.id], storeId: store.id }));
  assert.deepEqual(rows, [{ id: product.id, result: "DELETED", hadOrders: false }]);
  assert.deepEqual(images, []);
  assert.equal(await p.product.count({ where: { id: product.id } }), 0);
  assert.deepEqual((await p.cartItem.findMany({ where: { cart: { userId: buyer.id } } })).map((row) => row.productId), [other.id], "only the deleted product's cart line went");
  assert.equal(await p.productVariant.count({ where: { productId: product.id } }), 0);
  assert.equal(await p.inventory.count({ where: { productId: product.id } }), 0);
  assert.equal(await p.inventoryAdjustment.count({ where: { inventoryId: product.inventory[0].id } }), 0);
  assert.equal(await p.review.count({ where: { productId: product.id } }), 0);
  assert.equal(await p.homepageFeaturedProduct.count({ where: { productId: product.id } }), 0);
  assert.equal((await p.conversation.findUniqueOrThrow({ where: { id: chat.id } })).productId, null, "the chat stays, without the product");
  assert.equal((await p.auditLog.findFirstOrThrow({ where: { entityId: product.id } })).action, "SELLER_PRODUCT_DELETE");
});

// ------------------------------------------------------------------------------------------------- (3)
test("PLC1 (3): delete first - the checkout waits on the product, then gets the existing 'unavailable' answer (409)", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const product = await makeProduct(p, store.id);
  const buyer = await makeCustomer(p, [{ productId: product.id, quantity: 1 }]);
  let release!: () => void; const released = new Promise<void>((resolve) => { release = resolve; });
  let deleted!: () => void; const isDeleted = new Promise<void>((resolve) => { deleted = resolve; });
  const holder = p.$transaction(async (tx) => {
    const { rows } = await runProductActionInTransaction(tx, { actor: SELLER(sellerId), action: "delete", ids: [product.id], storeId: store.id });
    assert.equal(rows[0].result, "DELETED");
    deleted();
    await released; // commit only after the checkout is seen waiting
  }, { timeout: 60_000, maxWait: 10_000 });
  await isDeleted;
  const pending = checkout(buyer);
  await waitForLockWait(p, '%FROM "Product" WHERE "id" = ANY%FOR SHARE%');
  release(); await holder;
  const answer = await pending;
  assert.equal(answer.status, 409);
  assert.equal(answer.code, "PRODUCT_UNAVAILABLE");
  assert.equal(answer.error, "Məhsul artıq satışda deyil. Səbəti yeniləyin.");
  assert.equal(await p.order.count({ where: { userId: buyer.id } }), 0);
  assert.equal(await p.product.count({ where: { id: product.id } }), 0);
  assert.equal(await orphanOrderLines(p), 0);
});

// ------------------------------------------------------------------------------------------------- (4)
test("PLC1 (4): checkout first - the delete waits on the product, then sees the order line and archives instead", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const product = await makeProduct(p, store.id);
  const buyer = await makeCustomer(p, [{ productId: product.id, quantity: 1 }]);
  // Hold the stock row, so the checkout stops AFTER it took the store / product locks.
  let releaseStock!: () => void; const stockReleased = new Promise<void>((resolve) => { releaseStock = resolve; });
  let stockLocked!: () => void; const isStockLocked = new Promise<void>((resolve) => { stockLocked = resolve; });
  const stockHolder = p.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "id" = ${product.inventory[0].id} FOR UPDATE`;
    stockLocked(); await stockReleased;
  }, { timeout: 60_000, maxWait: 10_000 });
  await isStockLocked;
  const pendingOrder = checkout(buyer);
  await waitForLockWait(p, '%FROM "Inventory" WHERE "id"%FOR UPDATE%');
  const pendingDelete = runProductAction({ transaction: (fn) => p.$transaction((tx) => fn(tx), { timeout: 60_000, maxWait: 10_000 }), cleanupImages: async () => undefined },
    { actor: SELLER(sellerId), action: "delete", ids: [product.id], storeId: store.id });
  await waitForLockWait(p, '%FROM "Product" WHERE "id" IN%FOR UPDATE%');
  releaseStock(); await stockHolder;
  const answer = await pendingOrder;
  const removal = await pendingDelete;
  assert.equal(answer.status, 201);
  assert.deepEqual(removal.rows, [{ id: product.id, result: "ARCHIVED", hadOrders: true }]);
  const kept = await p.product.findUniqueOrThrow({ where: { id: product.id } });
  assert.equal(kept.status, "ARCHIVED");
  assert.equal(await p.orderItem.count({ where: { productId: product.id } }), 1);
  assert.equal(await orphanOrderLines(p), 0);
});

// ------------------------------------------------------------------------------------------------- (5)
test("PLC1 (5): burst - 8 checkouts + the seller's HTTP delete at once, 10 rounds: never a 5xx, always consistent", async (t) => {
  const p = await client(t); if (!p) return;
  const seen: string[] = [];
  t.after(() => console.log(`PLC1 (5) rounds: ${seen.join(" | ")}`));
  for (let round = 0; round < 10; round++) {
    const { store, sellerId } = await makeStore(p);
    const product = await makeProduct(p, store.id, { stock: 100 });
    const buyers = await Promise.all(Array.from({ length: 8 }, () => makeCustomer(p, [{ productId: product.id, quantity: 1 }])));
    const sellerToken = await session(p, sellerId);
    // The delete starts a little later each round (0-270 ms), so both "delete first" and "checkouts first" happen.
    const remove = new Promise((resolve) => setTimeout(resolve, round * 30)).then(() => fetch(`${g().base}/api/vendor/${store.id}/products/actions`, { method: "POST", headers: { "content-type": "application/json", origin: g().base, cookie: `bagati_session=${sellerToken}` }, body: JSON.stringify({ action: "delete", ids: [product.id] }) })
      .then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) as { results?: { result: string }[] } | null })));
    const answers = await Promise.all([...buyers.map((buyer) => checkout(buyer)), remove]);
    const orders = answers.slice(0, 8) as { status: number; code: string | null }[];
    const removal = answers[8] as { status: number; body: { results?: { result: string }[] } | null };
    assert.equal(removal.status, 200, `round ${round}: delete answered ${removal.status}`);
    for (const answer of orders) {
      assert.ok(answer.status === 201 || (answer.status === 409 && answer.code === "PRODUCT_UNAVAILABLE") || (answer.status === 409 && answer.code === "CART_EMPTY"), `round ${round}: ${answer.status} ${answer.code}`);
    }
    const created = orders.filter((answer) => answer.status === 201).length;
    const result = removal.body?.results?.[0]?.result;
    seen.push(`${result} ${orders.map((answer) => answer.status === 201 ? "201" : `${answer.status}:${answer.code}`).join(",")}`);
    if (result === "DELETED") {
      assert.equal(created, 0, "deleted: no order may exist for it");
      assert.equal(await p.product.count({ where: { id: product.id } }), 0);
    } else {
      assert.equal(result, "ARCHIVED");
      assert.ok(created >= 1, "archived: at least one order came first");
      assert.equal((await p.product.findUniqueOrThrow({ where: { id: product.id } })).status, "ARCHIVED");
      assert.equal(await p.orderItem.count({ where: { productId: product.id } }), created);
    }
    assert.equal(await orphanOrderLines(p), 0);
  }
});

// ------------------------------------------------------------------------------------------------- (6)
test("PLC1 (6): photos (local driver) - after the commit the own unused file goes, a file another product uses stays", async (t) => {
  const p = await client(t); if (!p) return;
  if (process.env.BAGATI_STORAGE_DRIVER !== "local") { t.skip("NOT VERIFIED: needs BAGATI_STORAGE_DRIVER=local"); return; }
  const { productActionRuntime } = await import("../lib/product-actions-runtime");
  const { store, sellerId } = await makeStore(p);
  const dir = join(process.cwd(), "public", "uploads", "vendors", store.id);
  if (existsSync(dir)) throw new Error("refusing: the scratch store folder already exists");
  mkdirSync(dir, { recursive: true }); createdUploadDirs.push(dir);
  const own = `${randomUUID()}.webp`, sharedFile = `${randomUUID()}.webp`;
  writeFileSync(join(dir, own), "plc1"); writeFileSync(join(dir, sharedFile), "plc1");
  const url = (name: string) => `/uploads/vendors/${store.id}/${name}`;
  const product = await makeProduct(p, store.id, { images: [url(own), url(sharedFile)] });
  await makeProduct(p, store.id, { images: [url(sharedFile)] });
  const out = await runProductAction(productActionRuntime, { actor: SELLER(sellerId), action: "delete", ids: [product.id], storeId: store.id });
  assert.equal(out.summary.deleted, 1);
  assert.equal(existsSync(join(dir, own)), false, "the deleted product's own unused photo is removed");
  assert.equal(existsSync(join(dir, sharedFile)), true, "a photo another product still shows is kept");
});
