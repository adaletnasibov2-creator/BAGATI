/**
 * EPOINT-B1: one Payment per store order, GOODS ONLY; data layer, Epoint stays off.
 * (a) payment rows: single store, two stores, no commission rate, over 500, zero goods, sums, delivery never included,
 *     never throws; (b) order creation writes them in the order transaction (source pins);
 * (c) legacy whole-order flow: keeps working for storeOrderId NULL, refuses / ignores per-store payments
 *     (in-memory Prisma fake, fake Epoint transport, no network);
 * (d) schema and migration (additive, guarded, sha256, order); (e) audit label; (f) readers left unchanged (task B2).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { EPOINT_MAX_PAYMENT_AZN, SPLIT_ERROR_CODE, storeOrderPaymentRows } from "../lib/payments/store-order-payments";
import { AUDIT_ACTION_LABELS, auditActionLabel } from "../lib/audit-action-labels";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const D = (value: string) => new Prisma.Decimal(value);
const AT = new Date("2026-11-30T12:00:00.000Z");

const ROWS = "lib/payments/store-order-payments.ts";
const ORDERS_ROUTE = "app/api/orders/route.ts";
const CHECKOUT = "lib/payments/epoint-checkout.ts";
const MIGRATION = "prisma/migrations/20261130180000_payment_store_order/migration.sql";

// ---------------------------------------------------------------- (a) payment rows

test("(a) single store: one PENDING row, amount = goods, split = goods minus commission / commission", () => {
  const rows = storeOrderPaymentRows("order-1", [{ id: "so-1", subtotal: D("103.99"), commissionRateSnapshot: D("0.1000") }], AT);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.deepEqual({ ...row, amount: row.amount.toFixed(2) }, {
    orderId: "order-1", storeOrderId: "so-1", status: "PENDING", currency: "AZN", amount: "103.99",
    sellerAmount: "93.59", platformAmount: "10.40", commissionRateSnapshot: "0.1", splitRefusal: null, createdAt: AT,
    splitUser: null, // EPOINT-B3: the store's Epoint ID snapshot (none given here)
  });
  assert.ok(D(row.sellerAmount!).add(row.platformAmount!).eq(row.amount), "seller + platform = payment amount");
  assert.ok(D(row.commissionRateSnapshot!).eq("0.1000"));
});

test("(a) two stores: one row per store order, amounts sum to the goods total, never to goods + delivery", () => {
  // Store A: goods 20.00 with a 4.00 delivery fee (below its free-delivery limit). Store B: goods 80.00, free delivery.
  const storeOrders = [
    { id: "so-a", subtotal: D("20.00"), deliveryFee: D("4.00"), commissionRateSnapshot: D("0.1000") },
    { id: "so-b", subtotal: D("80.00"), deliveryFee: D("0.00"), commissionRateSnapshot: D("0.1500") },
  ];
  const orderSubtotal = D("100.00"), orderTotal = D("104.00");
  const rows = storeOrderPaymentRows("order-1", storeOrders, AT);
  assert.deepEqual(rows.map((row) => [row.storeOrderId, row.amount.toFixed(2), row.sellerAmount, row.platformAmount, row.splitRefusal]), [
    ["so-a", "20.00", "18.00", "2.00", null],
    ["so-b", "80.00", "68.00", "12.00", null],
  ]);
  const sum = rows.reduce((total, row) => total.add(row.amount), D("0"));
  assert.ok(sum.eq(orderSubtotal), "payments sum = goods");
  assert.ok(!sum.eq(orderTotal), "delivery is not in any payment");
  for (const row of rows) {
    assert.ok(!("deliveryFee" in row));
    assert.equal(row.orderId, "order-1");
    assert.equal(row.status, "PENDING");
    assert.equal(row.currency, "AZN");
  }
  // Each row's amount is its own store order's subtotal object, passed through unchanged.
  assert.equal(rows[0].amount, storeOrders[0].subtotal);
  assert.equal(rows[1].amount, storeOrders[1].subtotal);
  // A different delivery fee changes nothing.
  const other = storeOrderPaymentRows("order-1", storeOrders.map((so) => ({ ...so, deliveryFee: D("99.00") })), AT);
  assert.deepEqual(JSON.parse(JSON.stringify(other)), JSON.parse(JSON.stringify(rows)));
});

test("(a) rows of one order never share a timestamp and keep the store-order sequence", () => {
  const rows = storeOrderPaymentRows("order-1", ["a", "b", "c"].map((id) => ({ id, subtotal: D("10.00"), commissionRateSnapshot: D("0.1") })), AT);
  assert.deepEqual(rows.map((row) => row.createdAt.getTime() - AT.getTime()), [0, 1, 2]);
  assert.equal(new Set(rows.map((row) => `${row.status}-${row.createdAt.toISOString()}`)).size, 3, "unique keys for the order page");
  assert.equal(AT.getTime(), new Date("2026-11-30T12:00:00.000Z").getTime(), "the input date is not mutated");
});

test("(a) the math refuses: the Payment is still written, split fields NULL, splitRefusal = the code", () => {
  const refusedRow = (subtotal: string, rate: string | null) => {
    const [row] = storeOrderPaymentRows("order-1", [{ id: "so-1", subtotal: D(subtotal), commissionRateSnapshot: rate === null ? null : D(rate) }], AT);
    assert.deepEqual([row.sellerAmount, row.platformAmount, row.commissionRateSnapshot], [null, null, null]);
    assert.equal(row.status, "PENDING");
    assert.equal(row.amount.toFixed(2), D(subtotal).toFixed(2), "the amount is always the goods subtotal");
    return row.splitRefusal;
  };
  assert.equal(refusedRow("50.00", null), "NO_COMMISSION_RATE"); // no store rule and no default commission (today's state)
  assert.equal(refusedRow("1500.01", "0.1000"), "OVER_LIMIT");
  assert.equal(refusedRow("1750.00", "0.1000"), "OVER_LIMIT");
  assert.equal(refusedRow("0.00", "0.1000"), "ZERO_PAYABLE");
  assert.equal(refusedRow("50.00", "0"), "PLATFORM_SHARE_TOO_SMALL");
  assert.equal(refusedRow("50.00", "1"), "SELLER_SHARE_NON_POSITIVE");
  // Limit boundaries on goods.
  assert.equal(EPOINT_MAX_PAYMENT_AZN, "1500.00"); // EPOINT-LIMIT-1500 (was 500.00)
  for (const [goods, seller, platform] of [["1499.99", "1349.99", "150.00"], ["1500.00", "1350.00", "150.00"]] as const) {
    const [row] = storeOrderPaymentRows("order-1", [{ id: "so-1", subtotal: D(goods), commissionRateSnapshot: D("0.1") }], AT);
    assert.deepEqual([row.sellerAmount, row.platformAmount, row.splitRefusal], [seller, platform, null]);
  }
  // One refused store order never affects the other rows of the same order.
  const mixed = storeOrderPaymentRows("order-1", [
    { id: "ok", subtotal: D("40.00"), commissionRateSnapshot: D("0.1") },
    { id: "over", subtotal: D("1600.00"), commissionRateSnapshot: D("0.1") }, // EPOINT-LIMIT-1500 (was 600.00)
    { id: "norate", subtotal: D("10.00"), commissionRateSnapshot: null },
  ], AT);
  assert.deepEqual(mixed.map((row) => [row.storeOrderId, row.sellerAmount, row.splitRefusal]), [["ok", "36.00", null], ["over", null, "OVER_LIMIT"], ["norate", null, "NO_COMMISSION_RATE"]]);
});

test("(a) never throws: malformed values become a refusal code, an exploding value becomes SPLIT_ERROR", () => {
  const weird = (subtotal: unknown, rate: unknown) => storeOrderPaymentRows("order-1", [{ id: "so-1", subtotal: subtotal as string, commissionRateSnapshot: rate as string }], AT)[0];
  assert.equal(weird(10.5, "0.1").splitRefusal, "INVALID_AMOUNT");
  assert.equal(weird("10.005", "0.1").splitRefusal, "INVALID_AMOUNT");
  assert.equal(weird("10.00", 0.1).splitRefusal, "INVALID_RATE");
  assert.equal(weird("10.00", "1.5").splitRefusal, "INVALID_RATE");
  assert.equal(weird("10.00", undefined).splitRefusal, "NO_COMMISSION_RATE");
  const exploding = { toString() { throw new Error("boom"); } };
  const row = weird(exploding, "0.1");
  assert.deepEqual([row.splitRefusal, row.sellerAmount, row.platformAmount, row.status], [SPLIT_ERROR_CODE, null, null, "PENDING"]);
  assert.deepEqual(storeOrderPaymentRows("order-1", [], AT), []);
  for (const code of ["INVALID_AMOUNT", "NO_COMMISSION_RATE", "INVALID_RATE", "INVALID_FEE_RATE", "ZERO_PAYABLE", "OVER_LIMIT", "PLATFORM_SHARE_TOO_SMALL", "SELLER_SHARE_NON_POSITIVE", SPLIT_ERROR_CODE]) {
    assert.ok(code.length <= 40, `${code} fits VarChar(40)`);
  }
});

test("(a) the row builder is pure and reads goods only: no delivery, no order total, no database, no clock", () => {
  const code = read(ROWS).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  for (const forbidden of ["deliveryFee", "delivery", "prisma", "Date.now", "new Date()", "process.", "console.", "fetch("]) {
    assert.ok(!code.includes(forbidden), `store-order-payments.ts must not contain ${forbidden}`);
  }
  assert.doesNotMatch(code, /\btotal\b|\.total\b/i, "the order total is never read");
  assert.deepEqual([...code.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]), ["@/lib/payments/split-math", "@/lib/store-epoint-id"]); // EPOINT-B3: + the pure Epoint ID format check
});

// ---------------------------------------------------------------- (b) order creation

test("(b) order creation: no whole-order Payment any more; one createMany of per-store rows inside the order transaction", () => {
  const route = read(ORDERS_ROUTE);
  assert.doesNotMatch(route, /payments:\{create:/, "the single whole-order Payment (amount = total) is gone");
  assert.doesNotMatch(route, /amount:total/);
  assert.equal(route.match(/tx\.payment\./g)?.length, 1);
  // EPOINT-B3: the row builder also gets the stores' Epoint IDs (splitUsers).
  assert.equal(route.match(/await tx\.payment\.createMany\(\{data:storeOrderPaymentRows\(created\.id,created\.storeOrders,orderCreatedAt,splitUsers\)\}\);/g)?.length, 1);
  assert.match(route, /import \{ storeOrderPaymentRows \} from "@\/lib\/payments\/store-order-payments";/);
  // Inside the transaction: after the order is created (store orders with their snapshotted commission rate exist),
  // before the customer e-mail is queued and before the transaction options.
  const at = (text: string) => { const index = route.indexOf(text); assert.ok(index >= 0, text); return index; };
  const create = at("const created=await tx.order.create("), rows = at("await tx.payment.createMany("), email = at("CUSTOMER_ORDER_CONFIRMED"), end = at("isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted");
  assert.ok(create < rows && rows < email && email < end);
  // The store orders still snapshot the commission rate. DELIVERY-OUT-OF-PAYMENT-1: the fee columns are 0, total = goods.
  assert.match(route, /commissionRateSnapshot:commissionRates\.get\(group\.storeId\)\?\?null,deliveryFee:noDeliveryFee/);
  assert.match(route, /const total=subtotal,noDeliveryFee=new Prisma\.Decimal\(0\);/);
  assert.match(route, /data:\{userId:user\.id,status:"PENDING",subtotal,deliveryFee:noDeliveryFee,total,addressSnapshot,/);
  // Stock, seller notification, seller e-mails and push are untouched.
  for (const text of ['FROM "Inventory" WHERE "id" = $1 FOR UPDATE', "VENDOR_NOTIFICATION_TITLES.newOrder", "void queueSellerNewOrderEmails(prisma,order as SellerOrderEmailOrder)", "scheduleNewOrderPushes(order as SellerOrderEmailOrder);"]) at(text);
});

// ---------------------------------------------------------------- (c) legacy whole-order flow

type PaymentRow = { id: string; orderId: string; storeOrderId: string | null; amount: Prisma.Decimal; currency: string; status: string; provider: string | null; providerReference: string | null; createdAt: Date };
type OrderRow = { id: string; userId: string; status: string; total: Prisma.Decimal };

function world() {
  const orders = new Map<string, OrderRow>([
    ["legacy", { id: "legacy", userId: "customer-1", status: "PENDING", total: D("104.00") }],
    ["split", { id: "split", userId: "customer-1", status: "PENDING", total: D("104.00") }],
  ]);
  const pay = (id: string, orderId: string, storeOrderId: string | null, amount: string, ms: number): PaymentRow =>
    ({ id, orderId, storeOrderId, amount: D(amount), currency: "AZN", status: "PENDING", provider: null, providerReference: null, createdAt: new Date(AT.getTime() + ms) });
  const payments = new Map<string, PaymentRow>([
    ["pay-legacy", pay("pay-legacy", "legacy", null, "104.00", 0)],
    ["pay-a", pay("pay-a", "split", "so-a", "20.00", 0)],
    ["pay-b", pay("pay-b", "split", "so-b", "80.00", 1)],
  ]);
  const writes: string[] = [];
  const matches = (row: PaymentRow, where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => (row as unknown as Record<string, unknown>)[key] === value);
  const paymentApi = {
    findUnique: async ({ where, select }: { where: { id: string }; select?: Record<string, unknown> }) => {
      const row = payments.get(where.id);
      if (!row) return null;
      if (select?.order) return { orderId: row.orderId, order: { status: orders.get(row.orderId)!.status, storeOrders: [] } };
      return { ...row };
    },
    create: async ({ data }: { data: Partial<PaymentRow> }) => { writes.push("create"); const row = { ...pay(`pay-new-${payments.size}`, data.orderId!, null, String(data.amount), 5), ...data, amount: D(String(data.amount)) } as PaymentRow; payments.set(row.id, row); return row; },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<PaymentRow> }) => {
      let count = 0;
      for (const row of payments.values()) if (matches(row, where)) { Object.assign(row, data); count++; writes.push(`update:${row.id}`); }
      return { count };
    },
  };
  const orderApi = {
    findFirst: async ({ where, include }: { where: { id: string; userId: string }; include?: { payments?: unknown } }) => {
      const order = orders.get(where.id);
      if (!order || order.userId !== where.userId) return null;
      const own = [...payments.values()].filter((row) => row.orderId === order.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return include?.payments ? { ...order, payments: own.map((row) => ({ ...row })) } : { ...order };
    },
  };
  const tx = { $queryRaw: async () => [], order: orderApi, payment: paymentApi, auditLog: { create: async () => { writes.push("audit"); return {}; } } };
  const prisma = { ...tx, $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx) };
  return { prisma, payments, orders, writes };
}

function transport() {
  const calls: string[] = [];
  const run = async (url: string) => {
    calls.push(url);
    if (url.endsWith("/create")) return { status: "success", redirect_url: "https://bank.example/pay", transaction: "te_1", trace_id: "trace-1" };
    return { status: "success", transaction: "te_1", amount: "104.00", operation_code: "100", trace_id: "trace-2" };
  };
  return { calls, run };
}

// lib/prisma.ts reuses globalThis.prisma and is imported once: a stable proxy forwards to the current test's world.
const current: { world: ReturnType<typeof world> | null } = { world: null };
(globalThis as unknown as { prisma: unknown }).prisma = new Proxy({}, { get: (_target, key) => (current.world!.prisma as unknown as Record<string | symbol, unknown>)[key] });

async function checkoutWith(w: ReturnType<typeof world>) {
  current.world = w;
  Object.assign(process.env, {
    EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: "k".repeat(24),
    EPOINT_CREATE_PAYMENT_URL: "https://payments.example.test/create", EPOINT_STATUS_URL: "https://payments.example.test/status", APP_BASE_URL: "https://shopbagati.com",
  });
  return import("../lib/payments/epoint-checkout");
}
const silent = async <T>(fn: () => Promise<T>): Promise<T> => { const info = console.info; console.info = () => undefined; try { return await fn(); } finally { console.info = info; } };

test("(c) initiate refuses an order whose payments belong to store orders: clear code, no Epoint call, nothing written", async () => {
  const w = world(), t = transport();
  const { startEpointCheckout, STORE_ORDER_PAYMENT_UNSUPPORTED, hasStoreOrderPayment } = await checkoutWith(w);
  const result = await silent(() => startEpointCheckout("customer-1", "split", t.run));
  assert.deepEqual(result, { ok: false, code: "STORE_ORDER_PAYMENT_UNSUPPORTED" });
  assert.equal(STORE_ORDER_PAYMENT_UNSUPPORTED, "STORE_ORDER_PAYMENT_UNSUPPORTED");
  assert.deepEqual([t.calls, w.writes], [[], []]);
  assert.deepEqual([...w.payments.values()].filter((row) => row.orderId === "split").map((row) => [row.id, row.status, row.providerReference]), [["pay-a", "PENDING", null], ["pay-b", "PENDING", null]]);
  // Another customer's order is still "not found", not this code.
  assert.deepEqual(await silent(() => startEpointCheckout("customer-2", "split", t.run)), { ok: false, code: "ORDER_NOT_FOUND" });
  assert.equal(hasStoreOrderPayment([{ storeOrderId: null }, {}]), false);
  assert.equal(hasStoreOrderPayment([{ storeOrderId: null }, { storeOrderId: "so-1" }]), true);
  assert.equal(hasStoreOrderPayment([]), false);
  // EPOINT-D: the route no longer starts a whole-order payment at all ({orderId} -> 400 STORE_ORDER_REQUIRED, code
  // only), so its two whole-order texts are gone; the remaining texts existed before. startEpointCheckout above is the
  // library function, which still refuses per-store orders.
  const route = read("app/api/payments/epoint/initiate/route.ts");
  assert.match(route, /if \(schema\.safeParse\(raw\)\.success\) return NextResponse\.json\(\{ code: STORE_ORDER_REQUIRED \}, \{ status: 400, headers: NO_STORE \}\);/);
  assert.deepEqual([...route.matchAll(/error: (?:result\.code === "ORDER_CANCELLED" \? )?"([^"]+)"(?: : "([^"]+)")?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean),
    ["Authentication required", "Çox sayda cəhd", "Invalid JSON", "Sifariş identifikatoru yanlışdır"]);
});

test("(c) legacy whole-order payment (storeOrderId NULL) still starts, exactly as before", async () => {
  const w = world(), t = transport();
  const { startEpointCheckout } = await checkoutWith(w);
  const result = await silent(() => startEpointCheckout("customer-1", "legacy", t.run));
  assert.deepEqual(result, { ok: true, redirectUrl: "https://bank.example/pay", transaction: "te_1" });
  assert.deepEqual(t.calls, ["https://payments.example.test/create"]);
  const legacy = w.payments.get("pay-legacy")!;
  assert.deepEqual([legacy.status, legacy.providerReference, legacy.amount.toFixed(2), legacy.storeOrderId], ["PENDING", "te_1", "104.00", null]);
  assert.deepEqual(w.writes, ["update:pay-legacy", "update:pay-legacy"], "claim, then the Epoint transaction id; no new row");
  assert.deepEqual([w.payments.get("pay-a")!.providerReference, w.payments.get("pay-b")!.providerReference], [null, null]);
});

test("(c) settlement: a legacy payment is settled as before; a per-store payment is never touched (NOT_FOUND)", async () => {
  const w = world();
  const { settleVerifiedEpointResult } = await checkoutWith(w);
  const verified = (paymentId: string, amount: string) => ({ paymentId, transaction: "te_9", providerStatus: "success" as const, amount, currency: "AZN", operationCode: "100" });
  assert.deepEqual(await silent(() => settleVerifiedEpointResult(verified("pay-a", "20.00"))), { type: "reject", code: "NOT_FOUND" });
  assert.deepEqual([w.payments.get("pay-a")!.status, w.writes], ["PENDING", []]);
  assert.deepEqual(await silent(() => settleVerifiedEpointResult(verified("pay-legacy", "104.00"))), { type: "set", status: "PAID" });
  assert.deepEqual([w.payments.get("pay-legacy")!.status, w.payments.get("pay-legacy")!.providerReference], ["PAID", "te_9"]);
  assert.deepEqual([w.payments.get("pay-a")!.status, w.payments.get("pay-b")!.status], ["PENDING", "PENDING"]);
});

test("(c) reconcile: a per-store order that was never started answers its stored status without asking Epoint; a legacy one still asks", async () => {
  const w = world(), t = transport();
  const { reconcileOwnedOrder } = await checkoutWith(w);
  // EPOINT-B3: a per-store payment WITH an accepted try is now asked about on its own (scripts/epoint-b3.test.ts, (g));
  // without one nothing is sent to Epoint and nothing is written, as before.
  (w.prisma.payment as unknown as { findMany: unknown }).findMany = async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ status: w.payments.get(id)!.status }));
  assert.deepEqual(await silent(() => reconcileOwnedOrder("customer-1", "split", t.run)), { ok: true, status: "PENDING" });
  assert.deepEqual([t.calls, w.writes], [[], []]);
  w.payments.get("pay-legacy")!.providerReference = "te_1";
  assert.deepEqual(await silent(() => reconcileOwnedOrder("customer-1", "legacy", t.run)), { ok: true, status: "PAID" });
  assert.deepEqual(t.calls, ["https://payments.example.test/status"]);
  assert.equal(w.payments.get("pay-legacy")!.status, "PAID");
});

test("(c) the three guards are in the whole-order flow and nowhere else changed its logic", () => {
  const source = read(CHECKOUT);
  assert.match(source, /if \(hasStoreOrderPayment\(order\.payments\)\) return \{ code: STORE_ORDER_PAYMENT_UNSUPPORTED \};\s*const decision = choosePaymentAttempt\(/);
  assert.match(source, /return row && !row\.storeOrderId \? snapshot\(row\) : null;/);
  assert.match(source, /if \(!config \|\| payment\.storeOrderId \|\| payment\.status !== "PENDING"/);
  // A legacy payment is still created with the order total and no store order (only reachable for older orders).
  assert.match(source, /tx\.payment\.create\(\{ data: \{ orderId: order\.id, amount: order\.total, currency: "AZN", status: "PENDING", provider: "epoint" \} \}\)/);
});

// ---------------------------------------------------------------- (d) schema and migration

test("(d) schema: five optional fields, relation with cascade, second index; orderId stays required", () => {
  const schema = read("prisma/schema.prisma").replace(/\r\n/g, "\n");
  const payment = schema.slice(schema.indexOf("model Payment {"), schema.indexOf("model Delivery {"));
  assert.match(payment, /\n {2}orderId +String\n/, "orderId required");
  assert.match(payment, /\n {2}storeOrderId +String\?\n/);
  assert.match(payment, /\n {2}sellerAmount +Decimal\? +@db\.Decimal\(12, 2\)\n/);
  assert.match(payment, /\n {2}platformAmount +Decimal\? +@db\.Decimal\(12, 2\)\n/);
  assert.match(payment, /\n {2}commissionRateSnapshot +Decimal\? +@db\.Decimal\(5, 4\)\n/);
  assert.match(payment, /\n {2}splitRefusal +String\? +@db\.VarChar\(40\)\n/);
  assert.match(payment, /\n {2}storeOrder +StoreOrder\? +@relation\(fields: \[storeOrderId\], references: \[id\], onDelete: Cascade\)\n/);
  assert.match(payment, /@@index\(\[orderId, status\]\)\n {2}@@index\(\[storeOrderId, status\]\)/);
  const storeOrder = schema.slice(schema.indexOf("model StoreOrder {"), schema.indexOf("model OrderItem {"));
  assert.match(storeOrder, /\n {2}payments +Payment\[\]\n/);
  // Order and StoreOrder money fields are exactly as before.
  assert.match(schema, /model Order \{[\s\S]*?\n {2}deliveryFee +Decimal +@default\(0\) @db\.Decimal\(12, 2\)\n {2}total +Decimal +@db\.Decimal\(12, 2\)\n/);
  assert.match(storeOrder, /\n {2}subtotal +Decimal +@db\.Decimal\(12, 2\)\n {2}commissionRateSnapshot +Decimal\? +@db\.Decimal\(5, 4\)\n {2}deliveryFee +Decimal +@default\(0\.00\) @db\.Decimal\(12, 2\)\n/);
});

test("(d) migration: additive, nullable, idempotent, guarded FK, LF, sha256, sorts right after EPOINT-A", () => {
  const sql = read(MIGRATION);
  assert.ok(!sql.includes("\r"), "LF line endings");
  const body = sql.replace(/^--.*$/gm, "");
  assert.deepEqual([...body.matchAll(/^ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "(\w+)" ([A-Z0-9(),]+);$/gm)].map((m) => [m[1], m[2]]), [
    ["storeOrderId", "TEXT"], ["sellerAmount", "DECIMAL(12,2)"], ["platformAmount", "DECIMAL(12,2)"], ["commissionRateSnapshot", "DECIMAL(5,4)"], ["splitRefusal", "VARCHAR(40)"],
  ]);
  assert.match(body, /CREATE INDEX IF NOT EXISTS "Payment_storeOrderId_status_idx" ON "Payment"\("storeOrderId", "status"\);/);
  assert.match(body, /IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint c[\s\S]*c\.conname = 'Payment_storeOrderId_fkey' AND t\.relname = 'Payment' AND n\.nspname = current_schema\(\)\s*\) THEN\s*ALTER TABLE "Payment" ADD CONSTRAINT "Payment_storeOrderId_fkey" FOREIGN KEY \("storeOrderId"\) REFERENCES "StoreOrder"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/);
  assert.equal(body.match(/ALTER TABLE/g)?.length, 6, "five columns and one constraint, nothing else");
  assert.doesNotMatch(body.replace(/ON (?:DELETE|UPDATE) CASCADE/g, ""), /\b(DROP|DELETE|UPDATE|TRUNCATE|INSERT|NOT NULL|DEFAULT|UNIQUE)\b/, "no existing row is touched, nothing is required");
  assert.doesNotMatch(body, /ALTER TABLE "(?!Payment")/);
  assert.equal(createHash("sha256").update(readFileSync(join(root, MIGRATION))).digest("hex"), "1d0ebc82b8c6403615a7a9fdc01e01418a61de83e9489f1de9c7f35d4367aa49");
  const folders = readdirSync(join(root, "prisma/migrations")).filter((name) => /^\d{14}_/.test(name)).sort();
  const index = folders.indexOf("20261130180000_payment_store_order");
  assert.equal(folders[index - 1], "20261130150000_store_epoint_split_user", "it sorts right after the previous migration");
  // The committed file is LF too (.gitattributes: *.sql text eol=lf).
  try {
    const attr = execFileSync("git", ["check-attr", "eol", "--", MIGRATION], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    assert.match(attr, /eol: lf/);
  } catch (error) { if (error instanceof assert.AssertionError) throw error; }
});

// ---------------------------------------------------------------- (e) audit label

test("(e) the Epoint ID audit action has its approved label", () => {
  assert.equal(AUDIT_ACTION_LABELS.ADMIN_STORE_EPOINT_ID, "Mağazanın Epoint ID-si dəyişdirildi");
  assert.equal(auditActionLabel("ADMIN_STORE_EPOINT_ID"), "Mağazanın Epoint ID-si dəyişdirildi");
  assert.match(read("lib/admin-store-epoint-id.ts"), /export const ADMIN_STORE_EPOINT_ID_CODE = "ADMIN_STORE_EPOINT_ID";/);
});

// ---------------------------------------------------------------- (f) readers are left for task B2

// EPOINT-B2 moved every reader to the store order (lib/payments/store-order-paid.ts). The B1 pins that said "still
// reads the ORDER's payments" are gone on purpose; scripts/epoint-b2.test.ts (g) now pins the opposite for each file.
// What is left here is what B1 fixed and B2 kept.
test("(f) kept from B1: the DELIVERED rule's text, the two order-wide 'end PENDING payments' statements; readers do not show split amounts", () => {
  const pins: Array<[string, RegExp]> = [
    ["lib/order-fulfillment.ts", /if \(targetStatus === "DELIVERED" && !paymentStatuses\.includes\("PAID"\)\)/],
    ["lib/order-cancellation-service.ts", /tx\.payment\.updateMany\(\{ where: \{ orderId: order\.id, status: "PENDING" \}, data: \{ status: "FAILED" \} \}\)/],
    ["lib/order-expiry.ts", /tx\.payment\.updateMany\(\{ where: \{ orderId: order\.id, status: "PENDING", providerReference: null \}, data: \{ status: "FAILED" \} \}\)/],
  ];
  for (const [path, pattern] of pins) assert.match(read(path), pattern, path);
  // No reader shows or uses the expected split (seller share, platform share, refusal code).
  const splitFields = /sellerAmount|platformAmount|splitRefusal/;
  for (const path of ["lib/order-fulfillment.ts", "lib/order-cancellation.ts", "lib/order-cancellation-service.ts", "lib/order-expiry.ts", "app/admin/_sections/refunds.tsx", "app/vendor/[storeId]/orders/[storeOrderId]/page.tsx", "app/vendor/[storeId]/page.tsx"]) assert.doesNotMatch(read(path), splitFields, path);
  // EPOINT-HARDEN-1 (G8): the customer order page selects splitRefusal (and splitUser) only as a yes/no "payable online"
  // for its "Onlayn ödənilən" line (lib/order-online-split.ts); it never shows them. Those two tokens aside, nothing.
  const orderPage = read("app/(customer)/orders/[orderId]/page.tsx");
  assert.equal(orderPage.split(",splitRefusal:true,splitUser:true").length, 2);
  assert.doesNotMatch(orderPage.replace(",splitRefusal:true,splitUser:true", "").replace(";splitRefusal?:string|null;splitUser?:string|null", ""), splitFields);
});
