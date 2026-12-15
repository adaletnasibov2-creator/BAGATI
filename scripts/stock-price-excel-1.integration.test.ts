/**
 * STOCK-PRICE-EXCEL-1 on real PostgreSQL through a running localhost build (real routes, truly concurrent requests).
 *
 *   (a) the whole way: download, edit, upload, preview (nothing written), apply, stock history, audit row, undo = the old state
 *   (b) who may: no session, a customer, another seller, a DRAFT store, a store without a plan; another store's batch and ids
 *   (c) sales while the file is applied: 20 buyers at once, several rounds; no oversell, no lost sale. NO ORDER is placed
 *       anywhere in this file: a "sale" is checkout's own stock part (the same locks, order and conditional decrement as
 *       app/api/orders/route.ts; a check below fails when those statements change there), in parallel transactions
 *       SMALL-FOLLOWUPS-1: the same 20 buyers against a file that changes only the price: always applied, and its undo too
 *   (d) two tabs press apply (and undo) together: every row is written once
 *   (e) undo after a sale skips that row; an older update cannot be undone; 24 hours
 *   (f) a half applied update: a new file is refused, "stop" keeps what is done, the rest is untouched
 *   (g) sales of several products at once against a file naming the same products: no deadlock, no 500
 *   (h) 10 000 rows: time of the upload, the apply and the undo; limit of rows per hour
 *
 * Safety: database only through BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL (loopback, port 5433, name contains "verify")
 * with BAGATI_VERIFY_SCHEMA = an already-migrated cat_* scratch schema (never migrates). SPE1_BASE_URL must be a localhost
 * build on the same schema with the same SESSION_SECRET. Skips (NOT VERIFIED) without them. Not part of the unit run.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";
import { LEGAL_VERSIONS } from "../lib/legal-versions";
import { readStockPriceFile, STOCK_PRICE_ROWS_PER_REQUEST, stockPriceRows, type StockPriceFileRow } from "../lib/stock-price-file";
import { STOCK_PRICE_TEXT as T } from "../lib/stock-price-text";

function guarded(): { url: string; base: string; secret: Uint8Array } | { refuse: string } | { skip: string } {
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
  const base = process.env.SPE1_BASE_URL;
  if (!base) return { skip: "SPE1_BASE_URL is not set (needs a running localhost build)" };
  if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) return { refuse: "server URL must be localhost" };
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) return { skip: "SESSION_SECRET (same as the server) not set" };
  parsed.searchParams.set("schema", schema);
  return { url: parsed.toString(), base: base.replace(/\/$/, ""), secret: new TextEncoder().encode(secret) };
}

const guard = guarded();
const g = () => guard as { url: string; base: string; secret: Uint8Array };
let db: PrismaClient | null = null;
async function client(t: { skip: (message: string) => void }): Promise<PrismaClient | null> {
  if ("skip" in guard) { t.skip(`NOT VERIFIED: ${guard.skip}`); return null; }
  if ("refuse" in guard) throw new Error(`refusing: ${guard.refuse}`);
  if (!db) {
    db = new PrismaClient({ datasources: { db: { url: guard.url } } });
    const [where] = await db.$queryRaw<{ port: number; schema: string; db: string }[]>`SELECT inet_server_port() AS port, current_schema() AS schema, current_database() AS db`;
    if (Number(where.port) !== 5433 || where.schema !== process.env.BAGATI_VERIFY_SCHEMA || !where.db.includes("verify")) throw new Error(`refusing: ${JSON.stringify(where)}`);
  }
  return db;
}
test.after(async () => { await db?.$disconnect(); });

// ------------------------------------------------------------------------------------------------- fixtures
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
let shared: { cityId: string; categoryId: string; planId: string; proPlanId: string } | null = null;
async function base(p: PrismaClient) {
  if (shared) return shared;
  const tag = randomUUID().slice(0, 8);
  const city = await p.city.create({ data: { name: `Bakı ${tag}`, slug: `baki-${tag}` } });
  const category = await p.category.create({ data: { name: `Kateqoriya ${tag}`, slug: `cat-${tag}`, sortOrder: 10 } });
  const plan = await p.subscriptionPlan.upsert({ where: { slug: "basic" }, create: { name: "Basic", slug: "basic", monthlyPrice: 19 }, update: {} });
  const pro = await p.subscriptionPlan.upsert({ where: { slug: "pro" }, create: { name: "Pro", slug: "pro", monthlyPrice: 39 }, update: {} });
  shared = { cityId: city.id, categoryId: category.id, planId: plan.id, proPlanId: pro.id };
  return shared;
}
async function session(p: PrismaClient, userId: string) {
  const id = randomUUID(), expiresAt = new Date(Date.now() + 3_600_000);
  await p.authSession.create({ data: { id, userId, expiresAt } });
  return new SignJWT({ sub: userId, jti: id }).setProtectedHeader({ alg: "HS256" }).setIssuer("bagati").setAudience("bagati-session").setIssuedAt().setExpirationTime(Math.floor(expiresAt.getTime() / 1000)).sign(g().secret);
}
type Seller = { storeId: string; userId: string; token: string };
async function makeSeller(p: PrismaClient, kind: "basic" | "pro" | "none" | "draft" = "basic"): Promise<Seller> {
  const b = await base(p); const tag = randomUUID().slice(0, 8);
  const user = await p.user.create({ data: { email: `seller-${tag}@spe1.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: `Mağaza ${tag}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Satıcı Test", legalAddress: "Bakı", voen: "1234567892" } } }, include: { vendorProfile: true } });
  const status = kind === "draft" ? "DRAFT" : "ACTIVE";
  const store = await p.store.create({ data: {
    vendorId: user.vendorProfile!.id, cityId: b.cityId, name: `Mağaza ${tag}`, slug: `spe1-${tag}`, status, origin: "SELLER_SUBMITTED", isActive: status === "ACTIVE", legalInfoApproved: true, deliveryFee: 0,
    ...(kind === "basic" || kind === "pro" ? { subscription: { create: { planId: kind === "pro" ? b.proPlanId : b.planId, status: "ACTIVE", startedAt: hoursAgo(480), currentPeriodStart: hoursAgo(480), currentPeriodEnd: hoursAgo(-240), accessSource: "ADMIN_MANUAL" } } } : {}),
  } });
  await p.legalAcceptance.create({ data: { userId: user.id, document: "SELLER_TERMS", version: LEGAL_VERSIONS.SELLER_TERMS, source: "SELLER_PANEL" } });
  return { storeId: store.id, userId: user.id, token: await session(p, user.id) };
}
async function makeProduct(p: PrismaClient, storeId: string, input: { stock?: number; price?: number; discount?: number; sizes?: { size: string; stock: number; price?: number }[] } = {}) {
  const b = await base(p); const tag = randomUUID().slice(0, 8);
  const product = await p.product.create({ data: { storeId, categoryId: b.categoryId, sku: `K-${tag}`, name: `Məhsul ${tag}`, slug: `p-${tag}`, price: input.price ?? 40, discountPrice: input.discount ?? null, status: "ACTIVE", images: ["/images/categories/home.webp"], inventory: { create: { quantity: input.stock ?? 0 } } } });
  for (const { size, stock, price } of input.sizes ?? []) {
    const variant = await p.productVariant.create({ data: { productId: product.id, name: size, options: { "Ölçü": size }, price: price ?? null } });
    await p.inventory.create({ data: { productId: product.id, variantId: variant.id, quantity: stock } });
  }
  return p.product.findUniqueOrThrow({ where: { id: product.id }, include: { inventory: true, variants: { orderBy: { name: "asc" } } } });
}
const CHECKOUT_STATEMENTS = [
  `'SELECT "id" FROM "Store" WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR KEY SHARE'`,
  `'SELECT "id", "status"::text AS "status" FROM "Product" WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR SHARE'`,
  "normalized.sort((a:any,b:any)=>a.inventoryId.localeCompare(b.inventoryId));",
  `'SELECT "id" FROM "Inventory" WHERE "id" = $1 FOR UPDATE'`,
  "tx.inventory.updateMany({where:{id:current.id,quantity:{gte:current.reserved+row.item.quantity},reserved:current.reserved},data:{quantity:{decrement:row.item.quantity}}})",
  'reason:"Customer order stock deduction"',
];
/** The stock part of one checkout (see the module comment); "sold", "out" (sold out) or the error's code. */
async function sell(p: PrismaClient, seller: Seller, items: { productId: string; inventoryId: string; quantity: number }[]): Promise<string> {
  try {
    await p.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "Store" WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR KEY SHARE', [seller.storeId]);
      await tx.$queryRawUnsafe('SELECT "id", "status"::text AS "status" FROM "Product" WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR SHARE', [...new Set(items.map((item) => item.productId))].sort());
      for (const item of [...items].sort((left, right) => left.inventoryId.localeCompare(right.inventoryId))) {
        await tx.$queryRawUnsafe('SELECT "id" FROM "Inventory" WHERE "id" = $1 FOR UPDATE', item.inventoryId);
        const current = await tx.inventory.findUniqueOrThrow({ where: { id: item.inventoryId } });
        const changed = await tx.inventory.updateMany({ where: { id: current.id, quantity: { gte: current.reserved + item.quantity }, reserved: current.reserved }, data: { quantity: { decrement: item.quantity } } });
        if (changed.count !== 1) throw new Error("SOLD_OUT");
        await tx.inventoryAdjustment.create({ data: { inventoryId: current.id, actorUserId: seller.userId, delta: -item.quantity, previousQuantity: current.quantity, newQuantity: current.quantity - item.quantity, reason: "Customer order stock deduction" } });
      }
    }, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 20_000 });
    return "sold";
  } catch (error) {
    if (error instanceof Error && error.message === "SOLD_OUT") return "out";
    return `error ${(error as { code?: string }).code ?? ""} ${String((error as Error).message).slice(0, 200)}`;
  }
}
const unit = (product: Made, quantity = 1) => ({ productId: product.id, inventoryId: product.inventory[0].id, quantity });

type View = { id: string; state: string; changeRows: number; unchangedRows: number; notFoundRows: number; refusedRows: number; appliedRows: number; skippedRows: number; undoneRows: number; undoSkippedRows: number };
type Body = { error?: string; code?: string; id: string; done: boolean; batch: View; open: View | null; undo: { id: string } | null; recent: View[]; rows: { n: number; reason: string | null; stock: { old: number; new: number }; price: { old: string; new: string } }[]; total: number };
async function call(seller: Pick<Seller, "storeId" | "token">, path: string, body?: object, storeId = seller.storeId) {
  const response = await fetch(`${g().base}/api/vendor/${storeId}/stock-price${path}`, { method: body ? "POST" : "GET", headers: { origin: g().base, ...(body ? { "content-type": "application/json" } : {}), ...(seller.token ? { cookie: `bagati_session=${seller.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, body: await response.json().catch(() => ({})) as Body, headers: response.headers };
}
async function upload(seller: Seller, rows: StockPriceFileRow[]) {
  const created = await call(seller, "/batches", { sourceName: "test.xlsx", totalRows: rows.length });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const path = `/batches/${created.body.id}`;
  for (let at = 0; at < rows.length; at += STOCK_PRICE_ROWS_PER_REQUEST) {
    const answer = await call(seller, `${path}/rows`, { rows: rows.slice(at, at + STOCK_PRICE_ROWS_PER_REQUEST) });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  }
  const ready = await call(seller, path, { action: "ready" });
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  return path;
}
/** Repeats the step like the page does (503 BUSY = again). */
async function finish(seller: Seller, path: string, action: "apply" | "undo"): Promise<View> {
  for (let step = 0; step < 500; step++) {
    const answer = await call(seller, path, { action });
    if (answer.status === 503) continue;
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    if (answer.body.done) return answer.body.batch;
  }
  throw new Error("never done");
}
const snapshot = async (p: PrismaClient, storeId: string) => JSON.stringify(await p.product.findMany({ where: { storeId }, orderBy: { id: "asc" }, select: {
  id: true, name: true, status: true, price: true, discountPrice: true, sku: true, images: true,
  variants: { orderBy: { id: "asc" }, select: { id: true, sku: true, price: true, discountPrice: true, isActive: true } },
  inventory: { orderBy: { id: "asc" }, select: { id: true, quantity: true, reserved: true, lowStockThreshold: true } },
} }));
/** The stock history is one unbroken chain that ends at today's number: no change was ever lost. */
async function assertChain(p: PrismaClient, inventoryId: string, start: number) {
  const rows = await p.inventoryAdjustment.findMany({ where: { inventoryId } });
  const end = (await p.inventory.findUniqueOrThrow({ where: { id: inventoryId } })).quantity;
  assert.equal(start + rows.reduce((sum, row) => sum + row.delta, 0), end);
  for (const row of rows) { assert.equal(row.previousQuantity + row.delta, row.newQuantity); assert.ok(row.newQuantity >= 0); }
  return { rows, end };
}

// ------------------------------------------------------------------------------------------------- scenarios
test("(a) download, edit, upload, preview writes nothing, apply, history + audit, undo = the old state", async (t) => {
  const p = await client(t); if (!p) return;
  const seller = await makeSeller(p);
  const plain = await makeProduct(p, seller.storeId, { stock: 5, price: 20 });
  const shirt = await makeProduct(p, seller.storeId, { price: 40, discount: 35, sizes: [{ size: "M", stock: 3 }, { size: "S", stock: 4 }] });
  const archived = await makeProduct(p, seller.storeId, { stock: 1 });
  await p.product.update({ where: { id: archived.id }, data: { status: "ARCHIVED" } });
  for (const format of ["xlsx", "csv"]) await wholeWay(p, format, seller, plain, shirt, archived);
});
type Made = Awaited<ReturnType<typeof makeProduct>>;
async function wholeWay(p: PrismaClient, format: string, seller: Seller, plain: Made, shirt: Made, archived: Made) {
  const response = await fetch(`${g().base}/api/vendor/${seller.storeId}/stock-price/export?format=${format}`, { headers: { cookie: `bagati_session=${seller.token}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition") ?? "", new RegExp(`bagati-stok-qiymet-\\d{4}-\\d{2}-\\d{2}\\.${format}`));
  const bytes = await response.arrayBuffer();
  const table = await readStockPriceFile({ name: `a.${format}`, size: bytes.byteLength, arrayBuffer: async () => bytes });
  assert.equal(table.exact, true);
  const rows = stockPriceRows(table, table.mapping);
  assert.deepEqual(rows.map((row) => row.id).sort(), [plain.id, ...shirt.variants.map((row) => row.id)].sort());
  const path = await upload(seller, rows);
  const untouched = await call(seller, path);
  assert.deepEqual([untouched.body.batch.changeRows, untouched.body.batch.unchangedRows, untouched.body.batch.refusedRows], [0, 3, 0], `${format}: the unedited file changes nothing`);

  const before = await snapshot(p, seller.storeId);
  const historyBefore = await p.inventoryAdjustment.count({ where: { inventory: { product: { storeId: seller.storeId } } } });
  const edited = rows.map((row) => (row.id === plain.id ? { ...row, stock: "11", price: "25,50" } : { ...row, price: "45" })).map(({ num: _num, ...row }) => { void _num; return row; });
  const next = await upload(seller, [...edited, { n: 900, code: archived.sku! , stock: "9" }, { n: 901, code: "yoxdur", stock: "9" }]);
  const preview = await call(seller, next);
  assert.deepEqual([preview.body.batch.changeRows, preview.body.batch.notFoundRows, preview.body.batch.refusedRows], [3, 1, 1]);
  assert.deepEqual((await call(seller, `${next}?filter=problems`)).body.rows.map((row) => row.reason), ["ARCHIVED", "NOT_FOUND"]);
  assert.equal(await snapshot(p, seller.storeId), before, "the preview writes nothing");
  const result = await finish(seller, next, "apply");
  assert.deepEqual([result.state, result.appliedRows, result.skippedRows], ["APPLIED", 3, 0]);
  const now = await p.product.findUniqueOrThrow({ where: { id: shirt.id }, include: { variants: true } });
  assert.ok(now.price.eq(45) && now.discountPrice!.eq(35) && now.listPrice!.eq(35) && now.variants.every((row) => row.price === null), "all sizes at 45: the product's own price moved");
  const saved = await p.product.findUniqueOrThrow({ where: { id: plain.id }, include: { inventory: { include: { adjustments: { orderBy: { createdAt: "desc" }, take: 1 } } } } });
  assert.ok(saved.price.eq("25.5") && saved.inventory[0].quantity === 11);
  const [adjustment] = saved.inventory[0].adjustments;
  assert.deepEqual([adjustment.reason, adjustment.actorUserId, adjustment.previousQuantity, adjustment.newQuantity, adjustment.sellerApiKeyId], [T.stockReason(result.id.slice(-6).toUpperCase()), seller.userId, 5, 11, null]);
  assert.equal(await p.auditLog.count({ where: { action: "SELLER_STOCK_PRICE_APPLY", entityId: seller.storeId, actorId: seller.userId, metadata: { path: ["batchId"], equals: result.id } } }), 1);

  const overview = await call(seller, "/batches");
  assert.equal(overview.body.undo?.id, result.id);
  const undone = await finish(seller, next, "undo");
  assert.deepEqual([undone.state, undone.undoneRows, undone.undoSkippedRows], ["UNDONE", 3, 0]);
  assert.equal(await snapshot(p, seller.storeId), before, "undo = exactly the old state");
  assert.equal(await p.inventoryAdjustment.count({ where: { inventory: { product: { storeId: seller.storeId } } } }), historyBefore + 2, "one stock line for the update, one for the undo");
}

test("(b) who may use it; another store's batch, ids and codes do not exist here", async (t) => {
  const p = await client(t); if (!p) return;
  const [seller, stranger, draft, noPlan] = await Promise.all([makeSeller(p), makeSeller(p), makeSeller(p, "draft"), makeSeller(p, "none")]);
  const own = await makeProduct(p, seller.storeId, { stock: 5 }), foreign = await makeProduct(p, stranger.storeId, { stock: 5, sizes: [{ size: "M", stock: 3 }] });
  const customer = await p.user.create({ data: { email: `buyer-${randomUUID().slice(0, 8)}@spe1.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date() } });
  const customerToken = await session(p, customer.id);
  const start = { sourceName: "a.csv", totalRows: 1 };
  assert.equal((await call({ storeId: seller.storeId, token: "" }, "/batches", start)).status, 403);
  assert.equal((await call({ storeId: seller.storeId, token: customerToken }, "/batches", start)).status, 403);
  assert.equal((await call(stranger, "/batches", start, seller.storeId)).status, 403);
  assert.equal((await call(draft, "/batches", start)).status, 409);
  assert.equal((await call(noPlan, "/batches", start)).status, 409);
  assert.equal((await call(stranger, "/export", undefined, seller.storeId)).status, 403);
  for (const [who, status] of [[seller, 200], [draft, 404], [noPlan, 404]] as const) {
    const page = await fetch(`${g().base}/vendor/${who.storeId}/stock-price`, { headers: { cookie: `bagati_session=${who.token}` } });
    const html = await page.text();
    assert.equal(page.status === 200 && html.includes("data-stock-price-page"), status === 200, `${status}`);
    const menu = await (await fetch(`${g().base}/vendor/${who.storeId}`, { headers: { cookie: `bagati_session=${who.token}` } })).text();
    assert.equal(menu.includes(`/vendor/${who.storeId}/stock-price"`), status === 200, "menu");
  }
  const before = await snapshot(p, stranger.storeId);
  const path = await upload(seller, [{ n: 2, id: foreign.id, stock: "0" }, { n: 3, id: foreign.variants[0].id, stock: "0" }, { n: 4, code: foreign.sku!, stock: "0" }, { n: 5, code: own.sku!, stock: "6" }]);
  const problems = await call(seller, `${path}?filter=problems`);
  assert.deepEqual(problems.body.rows.map((row) => row.reason), ["NOT_FOUND", "NOT_FOUND", "NOT_FOUND"]);
  for (const action of ["apply", "undo", "stop", "ready"]) assert.equal((await call(stranger, path, { action })).status, 404, action);
  assert.equal((await call(stranger, path)).status, 404);
  await finish(seller, path, "apply");
  assert.equal(await snapshot(p, stranger.storeId), before);
});

test("(c) sales while the file is applied: never below zero, no sale lost, a sold row is skipped", async (t) => {
  const p = await client(t); if (!p) return;
  const checkout = readFileSync(join(process.cwd(), "app/api/orders/route.ts"), "utf8");
  for (const statement of CHECKOUT_STATEMENTS) assert.ok(checkout.includes(statement), `checkout still does: ${statement}`);
  let applied = 0, skipped = 0;
  for (let round = 0; round < RACE_DELAYS.length; round++) { if (await saleRace(p, round)) applied++; else skipped++; }
  assert.ok(applied > 0 && skipped > 0, `both orders must happen: file first ${applied}, sale first ${skipped}`);
  t.diagnostic(`file first: ${applied}, sale first: ${skipped}`);
});
/** Milliseconds before the apply request and before the 20 sales of each round, so that both orders happen. */
const RACE_DELAYS = [[0, 0], [20, 0], [0, 10], [0, 20], [0, 30], [0, 40], [0, 60], [0, 90]] as const;
const after = <Result,>(ms: number, work: () => Promise<Result>) => new Promise((resolve) => setTimeout(resolve, ms)).then(work);
async function saleRace(p: PrismaClient, round: number): Promise<boolean> {
  const seller = await makeSeller(p);
  const product = await makeProduct(p, seller.storeId, { stock: 10 });
  const path = await upload(seller, [{ n: 2, id: product.id, stock: "3" }]);
  const [fileDelay, saleDelay] = RACE_DELAYS[round];
  const [result, ...orders] = await Promise.all([after(fileDelay, () => finish(seller, path, "apply")), ...Array.from({ length: 20 }, () => after(saleDelay, () => sell(p, seller, [unit(product)])))]);
  const sold = orders.filter((answer) => answer === "sold").length;
  assert.ok(orders.every((answer) => answer === "sold" || answer === "out"), JSON.stringify(orders));
  const { end } = await assertChain(p, product.inventory[0].id, 10);
  if (result.appliedRows) assert.equal(sold, 3, "the file came first: 3 were left to sell"); else assert.equal(sold, 10, "a sale came first: the file did not touch the stock");
  assert.equal(end, 0);
  return result.appliedRows > 0;
}

test("(c2) sales while a price-only file is applied and undone: the price always goes through, the stock is only sold", async (t) => {
  const p = await client(t); if (!p) return;
  for (let round = 0; round < RACE_DELAYS.length; round++) await priceRace(p, round);
});
async function priceRace(p: PrismaClient, round: number) {
  const seller = await makeSeller(p), product = await makeProduct(p, seller.storeId, { stock: 30 });
  // The unchanged stock number next to the new price, like in an edited download.
  const path = await upload(seller, [{ n: 2, id: product.id, price: "55", stock: "30" }]);
  assert.equal(await sell(p, seller, [unit(product)]), "sold");
  const [fileDelay, saleDelay] = RACE_DELAYS[round];
  let left = 29;
  for (const [action, price] of [["apply", 55], ["undo", 40]] as const) {
    const [result, ...orders] = await Promise.all([after(fileDelay, () => finish(seller, path, action)), ...Array.from({ length: 20 }, () => after(saleDelay, () => sell(p, seller, [unit(product)])))]);
    const sold = orders.filter((answer) => answer === "sold").length;
    assert.ok(orders.every((answer) => answer === "sold" || answer === "out"), JSON.stringify(orders));
    assert.equal(sold, Math.min(20, left), `${action}: nothing oversold, nothing refused that was there`);
    left -= sold;
    assert.deepEqual(action === "apply" ? [result.appliedRows, result.skippedRows] : [result.undoneRows, result.undoSkippedRows], [1, 0], action);
    const now = await p.product.findUniqueOrThrow({ where: { id: product.id }, include: { inventory: true } });
    assert.ok(now.price.eq(price) && now.inventory[0].quantity === left, action);
  }
  const { rows } = await assertChain(p, product.inventory[0].id, 30);
  assert.ok(rows.every((row) => row.reason === "Customer order stock deduction"), "the file wrote no stock line");
}

test("(c3) one file, three kinds of rows, all sold after the preview: only the price-only row is written", async (t) => {
  const p = await client(t); if (!p) return;
  const seller = await makeSeller(p);
  const [price, stock, both] = await Promise.all(Array.from({ length: 3 }, () => makeProduct(p, seller.storeId, { stock: 5 })));
  const path = await upload(seller, [{ n: 2, id: price.id, price: "50" }, { n: 3, id: stock.id, stock: "9" }, { n: 4, id: both.id, stock: "9", price: "50" }]);
  for (const product of [price, stock, both]) assert.equal(await sell(p, seller, [unit(product)]), "sold");
  const result = await finish(seller, path, "apply");
  assert.deepEqual([result.appliedRows, result.skippedRows], [1, 2]);
  const now = await p.product.findMany({ where: { storeId: seller.storeId }, include: { inventory: true } });
  const state = (id: string) => { const row = now.find((item) => item.id === id)!; return [Number(row.price), row.inventory[0].quantity]; };
  assert.deepEqual([state(price.id), state(stock.id), state(both.id)], [[50, 4], [40, 4], [40, 4]]);
});

test("(d) two tabs apply and undo together: every row is written exactly once", async (t) => {
  const p = await client(t); if (!p) return;
  const seller = await makeSeller(p);
  const products = await Promise.all(Array.from({ length: 260 }, () => makeProduct(p, seller.storeId, { stock: 5 })));
  const before = await snapshot(p, seller.storeId);
  const path = await upload(seller, products.map((product, index) => ({ n: index + 2, id: product.id, stock: "8", price: "41" })));
  const [one, two, three] = await Promise.all([finish(seller, path, "apply"), finish(seller, path, "apply"), finish(seller, path, "apply")]);
  for (const result of [one, two, three]) assert.deepEqual([result.state, result.appliedRows, result.skippedRows], ["APPLIED", 260, 0]);
  const count = () => p.inventoryAdjustment.count({ where: { inventory: { product: { storeId: seller.storeId } } } });
  assert.equal(await count(), 260);
  await Promise.all([finish(seller, path, "undo"), finish(seller, path, "undo")]);
  assert.equal(await count(), 520);
  assert.equal(await snapshot(p, seller.storeId), before);
  assert.equal(await p.auditLog.count({ where: { entityId: seller.storeId, action: { startsWith: "SELLER_STOCK_PRICE_" } } }), 2);
});

test("(e) undo: a sold row is skipped; only the latest update; 24 hours", async (t) => {
  const p = await client(t); if (!p) return;
  const seller = await makeSeller(p);
  const [sold, quiet] = [await makeProduct(p, seller.storeId, { stock: 5 }), await makeProduct(p, seller.storeId, { stock: 5 })];
  const first = await upload(seller, [{ n: 2, id: sold.id, stock: "7" }]);
  await finish(seller, first, "apply");
  const second = await upload(seller, [{ n: 2, id: sold.id, stock: "20" }, { n: 3, id: quiet.id, stock: "30", price: "99" }]);
  await finish(seller, second, "apply");
  assert.equal((await call(seller, first, { action: "undo" })).status, 409, "an older update");
  assert.equal(await sell(p, seller, [unit(sold, 2)]), "sold");
  await p.stockPriceBatch.update({ where: { id: first.split("/")[2] }, data: { appliedAt: hoursAgo(25) } });
  await p.stockPriceBatch.update({ where: { id: second.split("/")[2] }, data: { appliedAt: hoursAgo(24.1) } });
  const late = await call(seller, second, { action: "undo" });
  assert.deepEqual([late.status, late.body.error], [409, T.undoTooLate]);
  assert.equal((await call(seller, "/batches")).body.undo, null);
  await p.stockPriceBatch.update({ where: { id: second.split("/")[2] }, data: { appliedAt: hoursAgo(23.9) } });
  const undone = await finish(seller, second, "undo");
  assert.deepEqual([undone.undoneRows, undone.undoSkippedRows], [1, 1]);
  assert.equal((await p.inventory.findUniqueOrThrow({ where: { id: sold.inventory[0].id } })).quantity, 18, "the sale stays");
  const back = await p.product.findUniqueOrThrow({ where: { id: quiet.id }, include: { inventory: true } });
  assert.ok(back.price.eq(40) && back.inventory[0].quantity === 5);
  assert.deepEqual((await call(seller, `${second}?filter=untouched`)).body.rows.map((row) => row.reason), ["CHANGED_AFTER"]);
  assert.equal((await call(seller, "/batches")).body.undo, null, "undone once: the update before it is not offered");
});

test("(f) a half applied update: a new file must wait; stop keeps what is done", async (t) => {
  const p = await client(t); if (!p) return;
  const seller = await makeSeller(p);
  const products = await Promise.all(Array.from({ length: 150 }, () => makeProduct(p, seller.storeId, { stock: 5 })));
  const rows = products.map((product, index) => ({ n: index + 2, id: product.id, stock: "8" }));
  const path = await upload(seller, rows);
  const step = await call(seller, path, { action: "apply" });
  assert.deepEqual([step.body.done, step.body.batch.state, step.body.batch.appliedRows], [false, "APPLYING", 100]);
  const other = await call(seller, "/batches", { sourceName: "b.csv", totalRows: 1 });
  assert.deepEqual([other.status, other.body.error], [409, T.openBatch]);
  assert.equal((await call(seller, "/batches")).body.open?.state, "APPLYING", "the page offers to continue");
  const stopped = await call(seller, path, { action: "stop" });
  assert.deepEqual([stopped.body.batch.state, stopped.body.batch.appliedRows, stopped.body.batch.skippedRows], ["APPLIED", 100, 50]);
  const stocks = await p.inventory.findMany({ where: { product: { storeId: seller.storeId } }, select: { quantity: true } });
  assert.deepEqual([stocks.filter((row) => row.quantity === 8).length, stocks.filter((row) => row.quantity === 5).length], [100, 50]);
  assert.equal((await finish(seller, path, "undo")).undoneRows, 100);
  // Two new files at once: one unfinished batch at most; a preview that was not applied is replaced.
  await Promise.all([call(seller, "/batches", { sourceName: "b.csv", totalRows: 1 }), call(seller, "/batches", { sourceName: "c.csv", totalRows: 1 })]);
  assert.equal(await p.stockPriceBatch.count({ where: { storeId: seller.storeId, state: { in: ["PREPARING", "READY", "APPLYING", "UNDOING"] } } }), 1);
});

test("(g) sales of several products at once against a file with the same products: no deadlock, no 500", async (t) => {
  const p = await client(t); if (!p) return;
  const seller = await makeSeller(p);
  const products = await Promise.all(Array.from({ length: 40 }, () => makeProduct(p, seller.storeId, { stock: 100 })));
  for (let round = 0; round < 4; round++) await cartRace(p, round, seller, products);
  for (const product of products) await assertChain(p, product.inventory[0].id, 100);
});
async function cartRace(p: PrismaClient, round: number, seller: Seller, products: Made[]) {
  const path = await upload(seller, products.map((product, index) => ({ n: index + 2, id: product.id, stock: String(200 + round), price: String(50 + round) })));
  const carts = Array.from({ length: 12 }, (_, i) => Array.from({ length: 15 }, (_item, at) => unit(products[(i % 2 ? 39 - at * 2 : at * 2 + i) % 40])));
  const [result, ...orders] = await Promise.all([finish(seller, path, "apply"), ...carts.map((cart) => sell(p, seller, cart))]);
  assert.equal(result.appliedRows + result.skippedRows, 40);
  assert.ok(orders.every((answer) => answer === "sold" || answer === "out"), JSON.stringify(orders));
}

test("(h) 10 000 rows: timing, and the hourly limit", async (t) => {
  const p = await client(t); if (!p) return;
  const b = await base(p);
  const seller = await makeSeller(p, "pro");
  const tag = randomUUID().slice(0, 8);
  const productIds = Array.from({ length: 2500 }, () => randomUUID());
  await p.product.createMany({ data: productIds.map((id, i) => ({ id, storeId: seller.storeId, categoryId: b.categoryId, sku: `B-${tag}-${i}`, name: `Köynək ${i}`, slug: `b-${tag}-${i}`, price: 40, status: "ACTIVE" as const, images: ["/images/categories/home.webp"] })) });
  const variants = productIds.flatMap((productId, i) => ["S", "M", "L", "XL"].map((size) => ({ id: randomUUID(), productId, name: size, sku: `B-${tag}-${i}-${size}`, options: { "Ölçü": size } })));
  for (let at = 0; at < variants.length; at += 2500) await p.productVariant.createMany({ data: variants.slice(at, at + 2500) });
  for (let at = 0; at < variants.length; at += 2500) await p.inventory.createMany({ data: variants.slice(at, at + 2500).map((row) => ({ productId: row.productId, variantId: row.id, quantity: 5 })) });
  await p.$executeRawUnsafe('ANALYZE "Product", "ProductVariant", "Inventory"');
  const time = async <Result,>(name: string, work: () => Promise<Result>) => { const start = Date.now(); const result = await work(); t.diagnostic(`${name}: ${((Date.now() - start) / 1000).toFixed(1)} s`); return result; };
  const bytes = await time("download 10 000 rows (xlsx)", async () => (await fetch(`${g().base}/api/vendor/${seller.storeId}/stock-price/export?format=xlsx`, { headers: { cookie: `bagati_session=${seller.token}` } })).arrayBuffer());
  const table = await time("read the file", () => readStockPriceFile({ name: "a.xlsx", size: bytes.byteLength, arrayBuffer: async () => bytes }));
  const rows = stockPriceRows(table, table.mapping).map((row) => ({ ...row, stock: "9", price: "44" }));
  assert.equal(rows.length, 10_000);
  const path = await time("upload and check 10 000 rows", () => upload(seller, rows));
  const result = await time("apply 10 000 changes (stock and price)", () => finish(seller, path, "apply"));
  assert.deepEqual([result.appliedRows, result.skippedRows], [10_000, 0]);
  assert.equal(await p.product.count({ where: { storeId: seller.storeId, price: 44 } }), 2500);
  const undone = await time("undo 10 000 changes", () => finish(seller, path, "undo"));
  assert.deepEqual([undone.undoneRows, undone.undoSkippedRows], [10_000, 0]);
  assert.equal(await p.product.count({ where: { storeId: seller.storeId, price: 40 } }), 2500);
  for (let i = 0; i < 3; i++) assert.equal((await call(seller, "/batches", { sourceName: "a.csv", totalRows: 15_000 })).status, 201);
  const limited = await call(seller, "/batches", { sourceName: "a.csv", totalRows: 15_000 });
  assert.equal(limited.status, 429, "10 000 + 3 x 15 000 + 15 000 rows in an hour");
});

test("no order exists: this run never placed one", async (t) => {
  const p = await client(t); if (!p) return;
  assert.deepEqual([await p.order.count(), await p.storeOrder.count(), await p.payment.count()], [0, 0, 0]);
});
