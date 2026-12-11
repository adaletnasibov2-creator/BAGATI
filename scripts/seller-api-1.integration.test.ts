/**
 * SELLER-API-1 on real PostgreSQL against a running localhost build (truly concurrent requests).
 *
 * Scenarios (each with its own store under a random tag, so limits and journals never mix):
 *   (a) who may use the API: BASIC plan, admin "Ödənişsiz satış" grant (PRO), DRAFT store -> allowed;
 *       ACTIVE store without a plan and a SUSPENDED store -> 403 STORE_NOT_ALLOWED; /ping still answers
 *   (b) oversell race: shelf 5, 20 buyers checking out at once while the API sends onHand=5 five times -> exactly 5 orders,
 *       stock 0, stock + open units = shelf, no 500
 *   (c) cancel after an API count: shelf 10, 2 ordered (8), API 10 again (unchanged), seller cancels (10), API 10 (unchanged)
 *   (d) two batches naming the same 60 products in opposite order, 5 rounds at once -> no deadlock, no BUSY_RETRY, no 500
 *   (e) idempotency: the same request 6 times at once -> written exactly once; replay; another body -> 409
 *   (f) latest change wins: a site change after the count wins over an older asOf (stock and price); a newer asOf applies
 *   (g) limits: 70 pings with one key spread over TWO server processes -> exactly 60 pass; 25 bad keys from one trusted IP
 *       -> 20 x 401, then 429 and a Security Center event
 *   (h) GET /orders: only this store, no buyer contact data, updatedSince sees the cancel
 *   (i) journal: rows for valid keys only; emergency switch OFF -> 503 API_DISABLED
 *
 * Safety: database only through BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL (loopback, port 5433, name contains "verify")
 * with BAGATI_VERIFY_SCHEMA = an already-migrated cat_* scratch schema (never migrates). The servers (SA1_BASE_URL,
 * SA1_BASE_URL_2) must be localhost builds on the same schema with the same SESSION_SECRET and
 * BAGATI_SELLER_API_KEY_PEPPER. Skips (NOT VERIFIED) without them. Not part of the unit run (*.integration.test.ts).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";
import { LEGAL_VERSIONS } from "../lib/legal-versions";
import { generateSellerApiKey, hashSellerApiSecret } from "../lib/seller-api-key";
import { updateStockRow } from "../lib/vendor-stock-update";

function guarded(): { url: string; base: string; base2: string | null; secret: Uint8Array; pepper: string } | { refuse: string } | { skip: string } {
  const raw = process.env.BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL;
  if (!raw) return { skip: "verify database URL is not set" };
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return { refuse: "the verify URL is not a valid URL" }; }
  if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) return { refuse: "verify database host must be loopback" };
  if (parsed.port !== "5433") return { refuse: "verify database port must be exactly 5433" };
  if (!decodeURIComponent(parsed.pathname).includes("verify")) return { refuse: "verify database name must contain \"verify\"" };
  const schema = process.env.BAGATI_VERIFY_SCHEMA;
  if (!schema) return { skip: "BAGATI_VERIFY_SCHEMA is not set" };
  if (!/^cat_[a-z0-9_]{1,40}$/.test(schema)) return { refuse: "BAGATI_VERIFY_SCHEMA must be a cat_* scratch schema" };
  const base = process.env.SA1_BASE_URL;
  if (!base) return { skip: "SA1_BASE_URL is not set (needs a running localhost build)" };
  for (const value of [base, process.env.SA1_BASE_URL_2].filter(Boolean) as string[]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(value).hostname)) return { refuse: "server URLs must be localhost" };
  }
  const secret = process.env.SESSION_SECRET;
  const pepper = process.env.BAGATI_SELLER_API_KEY_PEPPER;
  if (!secret || secret.length < 32 || !pepper || pepper.length < 32) return { skip: "SESSION_SECRET / pepper (same as the server) not set" };
  parsed.searchParams.set("schema", schema);
  return { url: parsed.toString(), base: base.replace(/\/$/, ""), base2: process.env.SA1_BASE_URL_2?.replace(/\/$/, "") ?? null, secret: new TextEncoder().encode(secret), pepper };
}

const guard = guarded();
let db: PrismaClient | null = null;
async function client(t: { skip: (message: string) => void }): Promise<PrismaClient | null> {
  if ("skip" in guard) { t.skip(`NOT VERIFIED: ${guard.skip}`); return null; }
  if ("refuse" in guard) throw new Error(`refusing: ${guard.refuse}`);
  if (!db) {
    db = new PrismaClient({ datasources: { db: { url: guard.url } } });
    const [where] = await db.$queryRaw<{ port: number; schema: string; db: string }[]>`SELECT inet_server_port() AS port, current_schema() AS schema, current_database() AS db`;
    if (Number(where.port) !== 5433 || where.schema !== process.env.BAGATI_VERIFY_SCHEMA || !where.db.includes("verify")) throw new Error(`refusing: ${JSON.stringify(where)}`);
    await db.siteSetting.upsert({ where: { key: "sellerApi.enabled" }, create: { key: "sellerApi.enabled", value: true }, update: { value: true } });
  }
  return db;
}
const g = () => guard as { url: string; base: string; base2: string | null; secret: Uint8Array; pepper: string };
test.after(async () => { await db?.$disconnect(); });

// ------------------------------------------------------------------------------------------------- fixtures
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
let shared: { cityId: string; categoryId: string; basicPlanId: string; adminId: string } | null = null;
async function base(p: PrismaClient) {
  if (shared) return shared;
  const tag = randomUUID().slice(0, 8);
  const city = await p.city.create({ data: { name: `Bakı ${tag}`, slug: `baki-${tag}` } });
  const category = await p.category.create({ data: { name: `Kateqoriya ${tag}`, slug: `cat-${tag}`, sortOrder: 10 } });
  const plan = await p.subscriptionPlan.upsert({ where: { slug: "basic" }, create: { name: "Basic", slug: "basic", monthlyPrice: 19 }, update: {} });
  const admin = await p.user.create({ data: { email: `admin-${tag}@sa1.invalid`, passwordHash: "x", role: "ADMIN", emailVerifiedAt: new Date() } });
  shared = { cityId: city.id, categoryId: category.id, basicPlanId: plan.id, adminId: admin.id };
  return shared;
}
type Access = "basic" | "complimentary-pro" | "none" | "draft" | "suspended";
async function makeStore(p: PrismaClient, access: Access = "basic") {
  const b = await base(p); const tag = randomUUID().slice(0, 8);
  // Seller legal details as in checkout-concurrency-1: a store without them is not open for sale (checkout answers 409).
  const seller = await p.user.create({ data: { email: `seller-${tag}@sa1.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: `Mağaza ${tag}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `Satıcı ${tag}`, voen: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)).slice(0, 10), legalAddress: "Bakı" } } }, include: { vendorProfile: true } });
  const status = access === "draft" ? "DRAFT" : access === "suspended" ? "SUSPENDED" : "ACTIVE";
  const store = await p.store.create({ data: {
    vendorId: seller.vendorProfile!.id, cityId: b.cityId, name: `Mağaza ${tag}`, slug: `sa1-${tag}`, status, origin: "SELLER_SUBMITTED", isActive: status === "ACTIVE", legalInfoApproved: true, deliveryFee: 0, freeDeliveryThreshold: 0,
    ...(access === "basic" ? { subscription: { create: { planId: b.basicPlanId, status: "ACTIVE", startedAt: hoursAgo(480), currentPeriodStart: hoursAgo(480), currentPeriodEnd: hoursAgo(-240), accessSource: "ADMIN_MANUAL" } } } : {}),
  } });
  if (access === "complimentary-pro") {
    await p.storeComplimentaryEntitlement.create({ data: { storeId: store.id, grantedByAdminId: b.adminId, grantReason: "SELLER-API-1 test: Ödənişsiz satış", tier: "PRO" } });
  }
  return { store, sellerId: seller.id };
}
async function makeKey(p: PrismaClient, storeId: string, sellerId: string, stockMode: "ON_HAND" | "AVAILABLE" = "ON_HAND") {
  const generated = generateSellerApiKey();
  await p.sellerApiKey.create({ data: { storeId, createdByUserId: sellerId, name: "1C test", prefix: generated.prefix, secretHash: hashSellerApiSecret(generated.secret, g().pepper), scopes: ["catalog:read", "stock:write", "price:write", "orders:read"], stockMode, expiresAt: new Date(Date.now() + 30 * 86_400_000) } });
  return generated.key;
}
async function makeProduct(p: PrismaClient, storeId: string, stock: number, price = 10) {
  const b = await base(p); const tag = randomUUID().slice(0, 8);
  return p.product.create({ data: { storeId, categoryId: b.categoryId, sku: `sa1-${tag}`, name: `Məhsul ${tag}`, slug: `p-${tag}`, price, status: "ACTIVE", images: ["/images/categories/home.webp"], inventory: { create: { quantity: stock, lowStockThreshold: 0 } } }, include: { inventory: true } });
}
async function sessionFor(p: PrismaClient, userId: string) {
  const sessionId = randomUUID(), expiresAt = new Date(Date.now() + 3_600_000);
  await p.authSession.create({ data: { id: sessionId, userId, expiresAt } });
  return new SignJWT({ sub: userId, jti: sessionId }).setProtectedHeader({ alg: "HS256" }).setIssuer("bagati").setAudience("bagati-session").setIssuedAt().setExpirationTime(Math.floor(expiresAt.getTime() / 1000)).sign(g().secret);
}
async function makeCustomer(p: PrismaClient, cart: { productId: string; quantity: number }[]) {
  const b = await base(p); const tag = randomUUID().slice(0, 8);
  const user = await p.user.create({ data: { email: `buyer-${tag}@sa1.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date(), customerProfile: { create: { firstName: "Test", lastName: "Alıcı" } } } });
  await p.legalAcceptance.create({ data: { userId: user.id, document: "CUSTOMER_TERMS", version: LEGAL_VERSIONS.CUSTOMER_TERMS, source: "REGISTER_EMAIL" } });
  const address = await p.address.create({ data: { userId: user.id, cityId: b.cityId, recipientName: "Test Alıcı", phone: "+994501234567", line1: "Test küçəsi 1", isDefault: true } });
  await p.cart.create({ data: { userId: user.id, items: { create: cart } } });
  return { id: user.id, addressId: address.id, token: await sessionFor(p, user.id) };
}
/** Checkout codes other than 201 seen in this run (shown when an assertion about orders fails). */
const orderCodes: string[] = [];
async function order(customer: { addressId: string; token: string }) {
  const response = await fetch(`${g().base}/api/orders`, { method: "POST", headers: { "content-type": "application/json", origin: g().base, cookie: `bagati_session=${customer.token}` }, body: JSON.stringify({ addressId: customer.addressId }) });
  if (response.status !== 201) orderCodes.push(`${response.status} ${((await response.json().catch(() => null)) as { code?: string } | null)?.code ?? "?"}`);
  return response.status;
}
type ApiItem = { status: string; code?: string; productId?: string; stock: { quantity: number; openUnits: number }; items: Array<{ productId: string }> };
type ApiBody = { error: { code: string }; items: ApiItem[]; summary: { failed: number }; store: { allowed: boolean; plan: string | null } };
type ApiAnswer = { status: number; body: ApiBody; headers: Headers };
async function api(method: string, path: string, key: string | null, body?: unknown, extra: Record<string, string> = {}, base = g().base): Promise<ApiAnswer> {
  const headers: Record<string, string> = { ...extra };
  if (key) headers.authorization = `Bearer ${key}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}/api/seller/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => null) as ApiBody, headers: response.headers };
}
const stockPrice = (key: string, items: unknown[], idem: string = randomUUID()) => api("POST", "/stock-price", key, { items }, { "idempotency-key": idem });
const quantityOf = async (p: PrismaClient, inventoryId: string) => (await p.inventory.findUniqueOrThrow({ where: { id: inventoryId } })).quantity;
const openUnitsOf = async (p: PrismaClient, productId: string) => {
  const [row] = await p.$queryRaw<{ n: number }[]>`SELECT COALESCE(SUM(item."quantity"), 0)::int AS n FROM "OrderItem" item JOIN "StoreOrder" so ON so."id" = item."storeOrderId" WHERE item."productId" = ${productId} AND so."status"::text IN ('PENDING','NEW','CONFIRMED','PREPARING','PROCESSING','READY')`;
  return row.n;
};

// ------------------------------------------------------------------------------------------------- scenarios
test("(a) access: BASIC, the admin's free PRO grant and DRAFT stores may use the API; no plan / suspended may not", async (t) => {
  const p = await client(t); if (!p) return;
  for (const [access, allowed] of [["basic", true], ["complimentary-pro", true], ["draft", true], ["none", false], ["suspended", false]] as const) {
    const { store, sellerId } = await makeStore(p, access);
    const key = await makeKey(p, store.id, sellerId);
    const catalog = await api("GET", "/catalog", key);
    assert.equal(catalog.status, allowed ? 200 : 403, access);
    if (!allowed) assert.equal(catalog.body.error.code, "STORE_NOT_ALLOWED");
    const ping = await api("GET", "/ping", key);
    assert.equal(ping.status, 200, `${access}: ping always answers`);
    assert.equal(ping.body.store.allowed, allowed, access);
    if (access === "complimentary-pro") assert.equal(ping.body.store.plan, "PRO", "the free grant's tier");
  }
});

test("(b) oversell race: 20 buyers + 5 API counts at once never sell more than the shelf", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const key = await makeKey(p, store.id, sellerId);
  const product = await makeProduct(p, store.id, 0);
  const first = await stockPrice(key, [{ productId: product.id, onHand: 5 }]);
  assert.equal(first.body.items[0].stock.quantity, 5);
  const buyers = await Promise.all(Array.from({ length: 20 }, () => makeCustomer(p, [{ productId: product.id, quantity: 1 }])));
  const results = await Promise.all([
    ...buyers.map((buyer) => order(buyer)),
    ...Array.from({ length: 5 }, (_, i) => new Promise<number>((resolve) => setTimeout(() => resolve(stockPrice(key, [{ productId: product.id, onHand: 5 }]).then((answer) => answer.status)), i * 15))),
  ]);
  const orders = results.slice(0, 20), apiCalls = results.slice(20);
  assert.equal(orders.filter((status) => status === 201).length, 5, orderCodes.join(", "));
  assert.ok(orders.every((status) => status === 201 || status === 409), JSON.stringify(orders));
  assert.ok(apiCalls.every((status) => status === 200), JSON.stringify(apiCalls));
  const quantity = await quantityOf(p, product.inventory[0].id);
  assert.equal(quantity, 0);
  assert.equal(quantity + await openUnitsOf(p, product.id), 5, "stock + open units = shelf");
});

test("(c) cancel after an API count: the cancelled units come back once, the next count keeps them", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const key = await makeKey(p, store.id, sellerId);
  const product = await makeProduct(p, store.id, 0);
  const inventoryId = product.inventory[0].id;
  await stockPrice(key, [{ productId: product.id, onHand: 10 }]);
  const buyer = await makeCustomer(p, [{ productId: product.id, quantity: 2 }]);
  assert.equal(await order(buyer), 201, orderCodes.join(", "));
  assert.equal(await quantityOf(p, inventoryId), 8);
  const again = await stockPrice(key, [{ productId: product.id, onHand: 10 }]);
  assert.equal(again.body.items[0].status, "UNCHANGED");
  assert.equal(again.body.items[0].stock.openUnits, 2);
  const storeOrder = await p.storeOrder.findFirstOrThrow({ where: { storeId: store.id } });
  const sellerToken = await sessionFor(p, sellerId);
  const cancel = await fetch(`${g().base}/api/vendor/${store.id}/orders`, { method: "PATCH", headers: { "content-type": "application/json", origin: g().base, cookie: `bagati_session=${sellerToken}` }, body: JSON.stringify({ id: storeOrder.id, status: "CANCELLED" }) });
  assert.equal(cancel.status, 200, await cancel.text());
  assert.equal(await quantityOf(p, inventoryId), 10, "the cancel restored the 2 units");
  const after = await stockPrice(key, [{ productId: product.id, onHand: 10 }]);
  assert.equal(after.body.items[0].status, "UNCHANGED");
  assert.equal(await quantityOf(p, inventoryId), 10);
});

test("(d) two batches naming the same 60 products in opposite order, 5 rounds at once: no deadlock, no busy, no 500", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const key = await makeKey(p, store.id, sellerId);
  const products = await Promise.all(Array.from({ length: 60 }, () => makeProduct(p, store.id, 1, 20)));
  for (let round = 0; round < 5; round += 1) {
    const forward = products.map((product, i) => ({ productId: product.id, onHand: 10 + round + i, price: 20 + round }));
    const backward = [...products].reverse().map((product, i) => ({ productId: product.id, onHand: 50 + round + i, price: 30 + round }));
    const [a, b] = await Promise.all([stockPrice(key, forward), stockPrice(key, backward)]);
    for (const answer of [a, b]) {
      assert.equal(answer.status, 200, JSON.stringify(answer.body).slice(0, 300));
      assert.equal(answer.body.summary.failed, 0, JSON.stringify(answer.body.items.filter((item: { status: string }) => item.status === "FAILED").slice(0, 3)));
    }
  }
});

test("(e) idempotency: the same request 6 times at once is written once; replay; same key with another body -> 409", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const key = await makeKey(p, store.id, sellerId);
  const product = await makeProduct(p, store.id, 3);
  const idem = `sync-${randomUUID()}`;
  const items = [{ productId: product.id, onHand: 9 }];
  const answers = await Promise.all(Array.from({ length: 6 }, () => stockPrice(key, items, idem)));
  const statuses = answers.map((answer) => answer.status);
  assert.ok(statuses.every((status) => status === 200 || status === 409), JSON.stringify(statuses));
  assert.equal(answers.filter((answer) => answer.status === 200 && answer.headers.get("idempotent-replayed") !== "true").length, 1, JSON.stringify(statuses));
  const history = await p.inventoryAdjustment.count({ where: { inventoryId: product.inventory[0].id, sellerApiKeyId: { not: null } } });
  assert.equal(history, 1, "written exactly once");
  const replay = await stockPrice(key, items, idem);
  assert.equal(replay.status, 200);
  assert.equal(replay.headers.get("idempotent-replayed"), "true");
  assert.equal(replay.body.items[0].status, "UPDATED", "the saved answer");
  const other = await stockPrice(key, [{ productId: product.id, onHand: 4 }], idem);
  assert.equal(other.status, 409);
  assert.equal(other.body.error.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(await quantityOf(p, product.inventory[0].id), 9);
});

test("(f) latest change wins: a site change after the count beats an older asOf; a newer asOf applies", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const key = await makeKey(p, store.id, sellerId);
  const product = await makeProduct(p, store.id, 3, 20);
  const inventoryId = product.inventory[0].id;
  const counted = new Date(Date.now() - 60_000).toISOString();
  await new Promise((resolve) => setTimeout(resolve, 50));
  // The seller changes the stock on the "Anbar" page (the real function of that page) after the count.
  await p.$transaction((tx) => updateStockRow(tx, { inventoryId, actorUserId: sellerId, reason: "Anbar sayımı", quantity: 6, seenQuantity: 3 }));
  await p.product.update({ where: { id: product.id }, data: { price: 21 } });
  const stale = await stockPrice(key, [{ productId: product.id, onHand: 40, price: 25, asOf: counted }]);
  assert.equal(stale.body.items[0].code, "STALE_UPDATE");
  assert.equal(await quantityOf(p, inventoryId), 6, "the seller's change stays");
  const fresh = await stockPrice(key, [{ productId: product.id, onHand: 40, price: 25, asOf: new Date().toISOString() }]);
  assert.equal(fresh.body.items[0].status, "UPDATED");
  assert.equal(await quantityOf(p, inventoryId), 40);
  const saved = await p.product.findUniqueOrThrow({ where: { id: product.id } });
  assert.equal(saved.price.toString(), "25");
  assert.equal(saved.apiPriceAt?.getTime(), saved.updatedAt.getTime(), "apiPriceAt = updatedAt of the API write");
  const older = await stockPrice(key, [{ productId: product.id, onHand: 41, asOf: counted }]);
  assert.equal(older.body.items[0].code, "STALE_UPDATE", "an older API count loses to a newer one");
  // Order-driven changes are not "site changes": a checkout after the count does not make the count stale.
  const buyer = await makeCustomer(p, [{ productId: product.id, quantity: 1 }]);
  assert.equal(await order(buyer), 201, orderCodes.join(", "));
  const afterOrder = await stockPrice(key, [{ productId: product.id, onHand: 40, asOf: new Date().toISOString() }]);
  assert.equal(afterOrder.body.items[0].status, "UNCHANGED", "40 on the shelf - 1 open = 39, already the stock");
});

test("(g) limits: 60 a minute per key across TWO server processes; 20 bad keys per trusted IP, then 429 + security event", async (t) => {
  const p = await client(t); if (!p) return;
  if (!g().base2) { t.skip("NOT VERIFIED: SA1_BASE_URL_2 (second process) not set"); return; }
  const { store, sellerId } = await makeStore(p);
  const key = await makeKey(p, store.id, sellerId);
  const statuses: number[] = [];
  for (let i = 0; i < 70; i += 1) statuses.push((await api("GET", "/ping", key, undefined, {}, i % 2 ? g().base2! : g().base)).status);
  assert.equal(statuses.filter((status) => status === 200).length, 60, JSON.stringify(statuses));
  assert.equal(statuses.filter((status) => status === 429).length, 10);
  const ip = `203.0.113.${10 + Math.floor(Math.random() * 200)}`;
  const before = await p.securityEvent.count({ where: { eventType: "RATE_LIMIT_VIOLATION", path: "/api/seller/v1/ping" } });
  const bad: number[] = [];
  for (let i = 0; i < 25; i += 1) bad.push((await api("GET", "/ping", `bgt_live_${"A".repeat(10)}_${"B".repeat(32)}`, undefined, { "cf-connecting-ip": ip, "x-real-ip": ip }, i % 2 ? g().base2! : g().base)).status);
  assert.deepEqual([bad.filter((s) => s === 401).length, bad.filter((s) => s === 429).length], [20, 5], JSON.stringify(bad));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.ok(await p.securityEvent.count({ where: { eventType: "RATE_LIMIT_VIOLATION", path: "/api/seller/v1/ping" } }) > before, "Security Center event");
});

test("(h) orders: only this store, no buyer contact data, updatedSince sees a later change", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const other = await makeStore(p);
  const key = await makeKey(p, store.id, sellerId);
  const mine = await makeProduct(p, store.id, 5), theirs = await makeProduct(p, other.store.id, 5);
  const buyer = await makeCustomer(p, [{ productId: mine.id, quantity: 1 }, { productId: theirs.id, quantity: 1 }]);
  assert.equal(await order(buyer), 201, orderCodes.join(", "));
  const list = await api("GET", "/orders", key);
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 1, "only this store's part of the two-store order");
  assert.equal(list.body.items[0].items[0].productId, mine.id);
  const text = JSON.stringify(list.body);
  for (const secret of ["Test küçəsi", "+994501234567", "Alıcı", "@sa1.invalid", theirs.id]) assert.equal(text.includes(secret), false, secret);
  const since = new Date().toISOString();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await api("GET", `/orders?updatedSince=${encodeURIComponent(since)}`, key)).body.items.length, 0);
  await p.storeOrder.updateMany({ where: { storeId: store.id }, data: { status: "CONFIRMED" } });
  const changed = await api("GET", `/orders?updatedSince=${encodeURIComponent(since)}`, key);
  assert.equal(changed.body.items.length, 1, "the trigger moved updatedAt");
  assert.equal(changed.body.items[0].status, "CONFIRMED");
});

test("(i) journal rows for valid keys only; the emergency switch stops everything at once", async (t) => {
  const p = await client(t); if (!p) return;
  const { store, sellerId } = await makeStore(p);
  const key = await makeKey(p, store.id, sellerId);
  const product = await makeProduct(p, store.id, 1);
  await api("GET", "/ping", key);
  await stockPrice(key, [{ productId: product.id, onHand: 2 }, { sku: "no-such-code", onHand: 1 }]);
  const rows = await p.sellerApiLog.findMany({ where: { storeId: store.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(rows.map((row) => [row.endpoint, row.httpStatus, row.itemsReceived, row.itemsChanged, row.itemsRefused, row.errorCodes]), [
    ["ping", 200, 0, 0, 0, []],
    ["stock-price", 200, 2, 1, 1, ["NOT_FOUND"]],
  ]);
  const journalText = JSON.stringify(rows);
  assert.equal(journalText.includes(key), false, "never the key");
  await p.siteSetting.update({ where: { key: "sellerApi.enabled" }, data: { value: false } });
  try {
    const off = await api("GET", "/ping", key);
    assert.equal(off.status, 503);
    assert.equal(off.body.error.code, "API_DISABLED");
  } finally {
    await p.siteSetting.update({ where: { key: "sellerApi.enabled" }, data: { value: true } });
  }
  assert.equal((await api("GET", "/ping", key)).status, 200);
});
