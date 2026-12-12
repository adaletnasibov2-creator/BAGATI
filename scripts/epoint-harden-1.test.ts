/**
 * EPOINT-HARDEN-1: the Epoint round trip before the first live 1 AZN test. Code only; Epoint stays off in every file.
 * No network (global fetch throws for anything that is not localhost; the Epoint transport is a fake) and no database
 * (an in-memory Prisma fake on globalThis.prisma).
 * (G1) which amount matched, trace_id, one review row per transaction with both of our numbers.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { EpointConfig } from "../lib/payments/epoint-config";
import { encodeEpointData, epointSignature } from "../lib/payments/epoint-signature";
import { buildEpointSplitPayload, settleSplitResult, SPLIT_AUDIT, splitAttemptMarker, splitAttemptOrderId, type SplitResult, type SplitSettlementOps, type SplitSettlementPayment } from "../lib/payments/epoint-split";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { loadPaidDetailLines, paidDetailLines, paidDetailPaymentIds } from "../lib/payment-paid-details";
import { paidDateLine, paidTransactionLine, PAYMENT_PAID_TEXT } from "../lib/payment-paid-text";
import { OrderPaymentLines } from "../components/order-payment-lines";
import { orderNumber } from "../lib/vendor-order-view";
import { shortOrderRef } from "../lib/email-templates";
import { readFileSync } from "node:fs";
import { checkoutOnlineSplitLine, onlineSplitLine } from "../lib/order-online-split";
import { CheckoutForm } from "../components/checkout-form";

(globalThis as { React?: typeof React }).React = React;
// NOTE: every module that imports lib/prisma is loaded with a dynamic import() AFTER globalThis.prisma is the fake
// below. A static import is hoisted above that line and would construct a real PrismaClient (which reads .env).

// ------------------------------------------------------------------------------------------------ no network

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error(`EPOINT-HARDEN-1 tests never call ${url.hostname}`);
  return realFetch(input as RequestInfo);
}) as typeof fetch;

// ------------------------------------------------------------------------------------------------ fakes

const D = (value: string) => new Prisma.Decimal(value);
const NOW = Date.UTC(2026, 11, 13, 10, 0, 0);
const TEST_PRIVATE = randomBytes(24).toString("hex");
const config: EpointConfig = {
  environment: "production", publicKey: "i000000001", privateKey: TEST_PRIVATE,
  createPaymentUrl: "https://epoint.test/api/1/request", statusUrl: "https://epoint.test/api/1/get-status",
  splitRequestUrl: "https://epoint.test/api/1/split-request", appBaseUrl: "https://bagati.test",
};

/** get-status answers per transaction; `trace` false = an answer without trace_id. */
function fakeEpoint() {
  const statuses = new Map<string, Record<string, unknown>>();
  const calls: string[] = [];
  const run = async (url: string, body: URLSearchParams) => {
    calls.push(url);
    if (url !== config.statusUrl) throw new Error(`unexpected url ${url}`);
    const payload = JSON.parse(Buffer.from(body.get("data") ?? "", "base64").toString("utf8")) as Record<string, unknown>;
    const answer = statuses.get(String(payload.transaction));
    if (!answer) throw new Error("EPOINT_REQUEST_FAILED");
    return { transaction: payload.transaction, ...answer };
  };
  return { statuses, calls, run };
}

type PaymentRow = { id: string; orderId: string; storeOrderId: string | null; status: string; amount: Prisma.Decimal; currency: string; provider: string | null; providerReference: string | null; sellerAmount: Prisma.Decimal | null };
type AuditRow = { action: string; entityType: string; entityId: string | null; metadata: Record<string, unknown>; createdAt?: Date };

/** order1: store order soA, goods 103.99 (seller share 93.59), a bank try te000000001 is open. */
function world(storeOrderStatus = "NEW") {
  const payments = new Map<string, PaymentRow>([["payA", { id: "payA", orderId: "order1", storeOrderId: "soA", status: "PENDING", amount: D("103.99"), currency: "AZN", provider: "epoint", providerReference: "te000000001", sellerAmount: D("93.59") }]]);
  const audits: AuditRow[] = [];
  const client = {
    $queryRaw: async () => [],
    $executeRawUnsafe: async () => 0,
    payment: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = payments.get(where.id);
        // The notices read store data this fake does not have: they skip (tested in epoint-fix-1).
        return row ? { ...row, storeOrder: row.storeOrderId ? { status: storeOrderStatus, store: null } : null, order: { status: "PENDING", user: null, storeOrders: [] } } : null;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<PaymentRow> }) => Object.assign(payments.get(where.id)!, data),
    },
    auditLog: {
      create: async ({ data }: { data: AuditRow }) => { audits.push(data); return data; },
      findFirst: async ({ where }: { where: { action: string; entityType: string; entityId: string; metadata: { path: string[]; equals: string } } }) =>
        audits.find((row) => row.action === where.action && row.entityType === where.entityType && row.entityId === where.entityId && row.metadata[where.metadata.path[0]] === where.metadata.equals) ?? null,
    },
  };
  const prisma = { ...client, $transaction: async <T>(fn: (tx: typeof client) => Promise<T>) => fn(client) };
  return { prisma, payments, audits };
}
type World = ReturnType<typeof world>;
const current: { world: World | null } = { world: null };
const prismaFake = new Proxy({}, { get: (_target, key) => (current.world!.prisma as unknown as Record<string | symbol, unknown>)[key] });
(globalThis as unknown as { prisma: unknown }).prisma = prismaFake;
/** Loads a module that uses lib/prisma, and proves that lib/prisma is the in-memory fake (never a real client). */
async function load<T>(importer: () => Promise<T>): Promise<T> {
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, prismaFake, "lib/prisma must be the in-memory fake");
  return importer();
}
const checkout = () => load(() => import("../lib/payments/epoint-checkout"));

const EPOINT_ENV = ["EPOINT_PAYMENTS_ENABLED", "EPOINT_ENVIRONMENT", "EPOINT_PUBLIC_KEY", "EPOINT_PRIVATE_KEY", "EPOINT_CREATE_PAYMENT_URL", "EPOINT_STATUS_URL", "EPOINT_SPLIT_REQUEST_URL", "APP_BASE_URL"] as const;
function epointOn() {
  Object.assign(process.env, { EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: config.publicKey, EPOINT_PRIVATE_KEY: TEST_PRIVATE, EPOINT_CREATE_PAYMENT_URL: config.createPaymentUrl, EPOINT_STATUS_URL: config.statusUrl, EPOINT_SPLIT_REQUEST_URL: config.splitRequestUrl, APP_BASE_URL: config.appBaseUrl });
}
function epointOff() { for (const key of EPOINT_ENV) delete process.env[key]; }

const logged: string[] = [];
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const info = console.info, error = console.error;
  console.info = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
  try { return await fn(); } finally { console.info = info; console.error = error; }
}
const signed = (fields: Record<string, unknown>) => { const data = encodeEpointData(JSON.stringify(fields)); return { data, signature: epointSignature(TEST_PRIVATE, data) }; };
const attemptId = (paymentId: string) => splitAttemptOrderId(paymentId, splitAttemptMarker(NOW, "0a1b2c3d"));
const callbackFields = (extra: Record<string, unknown> = {}) => ({ order_id: attemptId("payA"), transaction: "te000000001", status: "success", amount: "103.99", currency: "AZN", operation_code: "100", trace_id: "trace-cb", ...extra });
const auditsOf = (w: World, action: string) => w.audits.filter((row) => row.action === action);

// ------------------------------------------------------------------------------------------------ (G1)

test("(G1) a paid row says which amount matched (full or seller share) and carries trace_id; get-status first, else the callback's", async () => {
  const { acceptEpointCallback } = await checkout();
  for (const [amount, matched] of [["103.99", "full"], ["93.59", "seller"]] as const) {
    epointOn();
    const w = (current.world = world());
    const epoint = fakeEpoint();
    epoint.statuses.set("te000000001", { status: "success", amount, operation_code: "100", trace_id: "trace-status" });
    const cb = signed(callbackFields({ amount }));
    assert.deepEqual(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)), { ok: true, status: 200, code: "PAID" });
    const paid = auditsOf(w, SPLIT_AUDIT.paid);
    assert.equal(paid.length, 1);
    assert.equal(paid[0].metadata.amountMatched, matched);
    assert.equal(paid[0].metadata.reportedAmount, amount);
    assert.equal(paid[0].metadata.traceId, "trace-status");
  }
  // get-status without trace_id: the signed callback's trace_id is kept.
  const w = (current.world = world());
  const epoint = fakeEpoint();
  epoint.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100" });
  const cb = signed(callbackFields());
  await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run));
  assert.equal(auditsOf(w, SPLIT_AUDIT.paid)[0].metadata.traceId, "trace-cb");
  epointOff();
});

test("(G1) neither amount matches: NOT paid, ONE review row with both of our numbers and the reported one, even when Epoint calls twice", async () => {
  const { acceptEpointCallback } = await checkout();
  epointOn();
  const w = (current.world = world());
  const epoint = fakeEpoint();
  epoint.statuses.set("te000000001", { status: "success", amount: "50.00", operation_code: "100", trace_id: "trace-status" });
  const cb = signed(callbackFields({ amount: "50.00" }));
  for (let i = 0; i < 3; i += 1) assert.deepEqual(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)), { ok: false, status: 422, code: "AMOUNT" });
  assert.equal(w.payments.get("payA")!.status, "PENDING");
  const rows = auditsOf(w, SPLIT_AUDIT.amountMismatch);
  assert.equal(rows.length, 1, "one review row for one transaction");
  assert.deepEqual(rows[0].metadata, { paymentId: "payA", storeOrderId: "soA", transaction: "te000000001", traceId: "trace-status", expectedAmount: "103.99", expectedSellerAmount: "93.59", reportedAmount: "50.00", review: "manual" });
  assert.equal(auditsOf(w, SPLIT_AUDIT.paid).length, 0);
  epointOff();
});

test("(G1) callback and get-status disagree about the amount: refused, nothing written, logged with trace_id (codes only)", async () => {
  const { acceptEpointCallback } = await checkout();
  epointOn();
  const w = (current.world = world());
  const epoint = fakeEpoint();
  epoint.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100", trace_id: "trace-status" });
  const cb = signed(callbackFields({ amount: "93.59" }));
  logged.length = 0;
  assert.deepEqual(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)), { ok: false, status: 422, code: "AMOUNT" });
  assert.deepEqual([w.payments.get("payA")!.status, w.audits.length], ["PENDING", 0]);
  assert.deepEqual(logged.map((line) => JSON.parse(line)), [{ event: "epoint.callback.rejected", code: "AMOUNT", traceId: "trace-status" }]);
  // get-status unreachable: 503 and a log line with the callback's trace_id.
  logged.length = 0;
  epoint.statuses.clear();
  assert.deepEqual(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)), { ok: false, status: 503, code: "EPOINT_STATUS_UNCONFIRMED" });
  assert.deepEqual(logged.map((line) => JSON.parse(line)), [{ event: "epoint.callback.rejected", code: "EPOINT_STATUS_UNCONFIRMED", traceId: "trace-cb" }]);
  epointOff();
});

test("(G1) a second charge of a paid payment: unchanged, ONE refund review row per transaction", async () => {
  const payment: SplitSettlementPayment = { id: "payA", orderId: "order1", storeOrderId: "soA", status: "PAID", amount: "103.99", currency: "AZN", providerReference: "te000000001", storeOrderStatus: "NEW", orderStatus: "PENDING", sellerAmount: "93.59" };
  const audits: Array<{ action: string; metadata: Record<string, unknown> }> = [];
  const ops: SplitSettlementOps = {
    async setStatus() { throw new Error("no status change"); },
    async clearReference() { throw new Error("no change"); },
    async audit(action, _entity, metadata) { audits.push({ action, metadata }); },
    async hasAudit(action, id, transaction) { return audits.some((row) => row.action === action && row.metadata.paymentId === id && row.metadata.transaction === transaction); },
  };
  const store = { withLockedPayment: <T>(_id: string, work: (p: SplitSettlementPayment | null, o: SplitSettlementOps) => Promise<T>) => work({ ...payment }, ops) };
  const second: SplitResult = { paymentId: "payA", transaction: "te000000002", providerStatus: "success", amount: "103.99", currency: "AZN", operationCode: "100" };
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await settleSplitResult(store, second, () => undefined), { type: "unchanged", status: "PAID", note: "DUPLICATE_PAID" });
  assert.deepEqual(audits.map((row) => [row.action, row.metadata.transaction]), [[SPLIT_AUDIT.duplicatePaid, "te000000002"]]);
  // A third transaction is a different charge: its own row.
  await settleSplitResult(store, { ...second, transaction: "te000000003" }, () => undefined);
  assert.deepEqual(audits.map((row) => row.metadata.transaction), ["te000000002", "te000000003"]);
});

// ------------------------------------------------------------------------------------------------ (G8)

const G8_TEXT = "Onlayn ödənilən: 20.00 ₼ · Çatdırılmada ödənilən: 4.00 ₼";

test("(G8) order page line: exact text, Epoint on, delivery fee above 0, goods payable online", () => {
  const ok = { amount: "20.00", storeOrderId: "soA", status: "PENDING", splitRefusal: null, splitUser: "i000000002" };
  const so = { id: "soA", deliveryFee: "4.00" };
  assert.equal(onlineSplitLine(true, [ok], so), G8_TEXT);
  assert.equal(onlineSplitLine(true, [{ ...ok, status: "PAID" }], so), G8_TEXT, "already paid online");
  assert.equal(onlineSplitLine(false, [ok], so), null, "Epoint off");
  for (const fee of ["0", "0.00", 0, null, undefined, "-1", "abc"]) assert.equal(onlineSplitLine(true, [ok], { id: "soA", deliveryFee: fee }), null, String(fee));
  assert.equal(onlineSplitLine(true, [{ ...ok, splitRefusal: "NO_COMMISSION_RATE" }], so), null, "split refused at order time");
  assert.equal(onlineSplitLine(true, [{ ...ok, splitUser: null }], so), null, "no seller Epoint ID");
  for (const status of ["FAILED", "REFUNDED"]) assert.equal(onlineSplitLine(true, [{ ...ok, status }], so), null, status);
  assert.equal(onlineSplitLine(true, [{ ...ok, storeOrderId: null }], so), null, "an older whole-order payment");
  assert.equal(onlineSplitLine(true, [{ ...ok, storeOrderId: "soB" }], so), null, "another store's payment");
});

test("(G8) checkout card line: only when the server said the store's goods are payable online", () => {
  const store = { subtotal: 20, deliveryFee: 4, freeDelivery: false, onlinePayable: true };
  assert.equal(checkoutOnlineSplitLine(true, store), G8_TEXT);
  assert.equal(checkoutOnlineSplitLine(false, store), null);
  assert.equal(checkoutOnlineSplitLine(true, { ...store, onlinePayable: false }), null);
  assert.equal(checkoutOnlineSplitLine(true, { subtotal: 20, deliveryFee: 4, freeDelivery: false }), null, "no decision (Epoint off at the server): no line");
  assert.equal(checkoutOnlineSplitLine(true, { ...store, freeDelivery: true, deliveryFee: 0 }), null);
  assert.equal(checkoutOnlineSplitLine(true, { ...store, deliveryFee: 0 }), null);
});

test("(G8) checkout uses the order-time split rule: commission rate, limit and the seller's Epoint ID", async () => {
  // lib/payments/checkout-online-payable reaches lib/prisma through the settings reader: loaded behind the guard.
  const { onlinePayableStoreIds } = await load(() => import("../lib/payments/checkout-online-payable"));
  const at = new Date(NOW);
  const stores = [{ id: "ok", subtotal: "20.00" }, { id: "noRate", subtotal: "20.00" }, { id: "noId", subtotal: "20.00" }, { id: "badId", subtotal: "20.00" }, { id: "over", subtotal: "500.01" }];
  const rates = new Map<string, string | null>([["ok", "0.1000"], ["noRate", null], ["noId", "0.1000"], ["badId", "0.1000"], ["over", "0.1000"]]);
  const ids = new Map<string, unknown>([["ok", "i000000002"], ["noRate", "i000000003"], ["noId", null], ["badId", "not an id"], ["over", "i000000004"]]);
  assert.deepEqual([...onlinePayableStoreIds(stores, rates, ids, at)], ["ok"]);
});

function renderCheckoutForm(epointEnabled: boolean, store: Record<string, unknown> = {}) {
  const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  const props = { addresses: [], cities: [{ id: "c1", name: "Bakı" }], stores: [{ id: "s1", name: "Mağaza A", cityId: "c1", cityName: "Bakı", subtotal: 20, deliveryFee: 4, freeDelivery: false, freeDeliveryThreshold: 100, storeTotal: 24, items: [{ id: "i1", productId: "p1", unavailableReason: null, name: "Məhsul", quantity: 1, unitPrice: 20, basePrice: 20, campaignName: null, lineTotal: 20 }], ...store }], subtotal: 20, deliveryTotal: 4, total: 24, customerName: "Aysel", email: "a@example.test", epointEnabled };
  return renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(CheckoutForm, props)));
}

test("(G8) the checkout shows the line only with Epoint on; with Epoint off the markup is unchanged", () => {
  const off = renderCheckoutForm(false);
  assert.doesNotMatch(off, /data-checkout-online-split|Çatdırılmada ödənilən/);
  assert.equal(renderCheckoutForm(false, { onlinePayable: true }), off, "Epoint off: even a stray flag shows nothing");
  const on = renderCheckoutForm(true, { onlinePayable: true });
  assert.equal((on.match(/data-checkout-online-split/g) ?? []).length, 1);
  assert.ok(on.includes(G8_TEXT));
  assert.doesNotMatch(renderCheckoutForm(true, { onlinePayable: false }), /data-checkout-online-split/);
  // The checkout page asks the database only while Epoint is enabled.
  const page = readFileSync("app/(customer)/checkout/page.tsx", "utf8");
  assert.match(page, /const onlinePayable=readEpointConfig\(\)\?await checkoutOnlinePayable\(prisma,/);
  assert.match(page, /\.\.\.\(onlinePayable\?\{onlinePayable:onlinePayable\.has\(group\.id\)\}:\{\}\)/);
});

// ------------------------------------------------------------------------------------------------ (G5)

test("(G5) Epoint ON: every way to the order page replaces the checkout entry; Epoint OFF keeps its push", () => {
  const form = readFileSync("components/checkout-form.tsx", "utf8").replace(/\r\n/g, "\n");
  const off = 'if(!epointEnabled){router.push("/orders/"+data.order.id);router.refresh();return}';
  assert.equal(form.split(off).length, 2, "the Epoint-OFF line is unchanged");
  assert.equal((form.match(/router\.push\(/g) ?? []).length, 1, "no other push remains");
  const start = form.indexOf(off) + off.length;
  const onBranch = form.slice(start, form.indexOf("}catch(reason){setError(", start));
  assert.equal((onBranch.match(/router\.replace\("\/orders\/"\+data\.order\.id\)/g) ?? []).length, 2);
  // Before the bank: the synchronous browser replace, then the bank.
  assert.ok(onBranch.indexOf('window.history.replaceState(null,"","/orders/"+data.order.id);') < onBranch.indexOf("window.location.assign(started.redirectUrl)"));
});

// ------------------------------------------------------------------------------------------------ (G7)

test("(G7) the order page shows the payment date and Epoint's transaction only under a PAID Epoint store payment", () => {
  const paidAt = new Date(Date.UTC(2026, 11, 13, 10, 47, 30)); // 14:47 in Baku
  const payments = [
    { id: "payA", status: "PAID", provider: "epoint", providerReference: "te000000001", storeOrderId: "soA" },
    { id: "payB", status: "PENDING", provider: "epoint", providerReference: "te000000002", storeOrderId: "soB" },
    { id: "payC", status: "PAID", provider: "epoint", providerReference: "claim:abc-0a1b2c3d", storeOrderId: "soC" },
    { id: "payLegacy", status: "PAID", provider: "epoint", providerReference: "te000000009", storeOrderId: null },
    { id: "payManual", status: "PAID", provider: null, providerReference: null, storeOrderId: "soD" },
  ];
  assert.deepEqual(paidDetailPaymentIds(payments), ["payA"]);
  assert.deepEqual(paidDetailLines(payments, [{ entityId: "payA", createdAt: paidAt }, { entityId: "payB", createdAt: paidAt }]), { payA: ["Ödəniş tarixi: 13.12.2026, 14:47", "Epoint əməliyyat nömrəsi: te000000001"] });
  // The exact strings of the customer e-mail (one shared helper).
  assert.equal(paidDateLine("13.12.2026, 14:47"), PAYMENT_PAID_TEXT.customerLines({ orderRef: "X", storeName: "S", amount: "1.00 AZN", date: "13.12.2026, 14:47", transaction: "t" })[2]);
  assert.equal(paidTransactionLine("t"), PAYMENT_PAID_TEXT.customerLines({ orderRef: "X", storeName: "S", amount: "1.00 AZN", date: "d", transaction: "t" })[3]);
  // No PAID row found: the transaction alone (never an invented date).
  assert.deepEqual(paidDetailLines(payments, []), { payA: ["Epoint əməliyyat nömrəsi: te000000001"] });
});

test("(G7) no query at all while no store payment is paid; one indexed read otherwise", async () => {
  const queries: unknown[] = [];
  const db = { auditLog: { findMany: async (args: unknown) => { queries.push(args); return [] as Array<{ entityId: string | null; createdAt: Date }>; } } } as never;
  assert.deepEqual(await loadPaidDetailLines(db, [{ id: "payA", status: "PENDING", provider: "epoint", providerReference: "te1", storeOrderId: "soA" }]), {});
  assert.equal(queries.length, 0);
  await loadPaidDetailLines(db, [{ id: "payA", status: "PAID", provider: "epoint", providerReference: "te1", storeOrderId: "soA" }]);
  assert.deepEqual(queries, [{ where: { action: "EPOINT_SPLIT_PAID", entityType: "Payment", entityId: { in: ["payA"] } }, select: { entityId: true, createdAt: true } }]);
});

test("(G7) the e-mail's payment date and the PAID audit row are the same instant", async () => {
  const { prismaSplitSettlementStore } = await load(() => import("../lib/payments/epoint-split-store"));
  const payment = { id: "payA", orderId: "order1", storeOrderId: "soA", status: "PENDING", amount: D("1.00"), currency: "AZN", providerReference: "te000000001" as string | null, sellerAmount: D("0.90") };
  const audits: AuditRow[] = [];
  const tx = {
    $queryRaw: async () => [],
    payment: {
      findUnique: async () => ({ ...payment, storeOrder: { status: "NEW" }, order: { status: "PENDING" } }),
      update: async ({ data }: { data: Record<string, unknown> }) => Object.assign(payment, data),
    },
    auditLog: { create: async ({ data }: { data: AuditRow }) => { audits.push(data); return data; }, findFirst: async () => null },
  };
  const seen: { paidAt: Date | null } = { paidAt: null };
  const store = prismaSplitSettlementStore({ $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) } as never, {
    queue: async (_tx, input) => { seen.paidAt = input.paidAt; return { state: "QUEUED", customerEmails: 1, sellerEmails: 0, notifications: 0, push: null }; },
    schedulePush: () => undefined,
  });
  await settleSplitResult(store, { paymentId: "payA", transaction: "te000000001", providerStatus: "success", amount: "1.00", currency: "AZN", operationCode: "100" }, () => undefined);
  const paidRow = audits.find((row) => row.action === SPLIT_AUDIT.paid)!;
  assert.ok(seen.paidAt instanceof Date);
  assert.equal(paidRow.createdAt, seen.paidAt, "same Date object");
});

test("(G7) the payment lines show the proof lines only for a payment that has them; otherwise the markup is unchanged", () => {
  const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  const render = (paidDetails?: Record<string, string[]>) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(OrderPaymentLines, {
    lines: [{ payment: { id: "payA", status: "PAID", amount: "1.00", currency: "AZN", storeOrderId: "soA" }, storeName: "Mağaza A" }, { payment: { id: "payB", status: "PENDING", amount: "2.00", currency: "AZN", storeOrderId: "soB" }, storeName: "Mağaza B" }],
    payableStoreOrderIds: [], ...(paidDetails ? { paidDetails } : {}),
  })));
  const plain = render();
  assert.equal(render({}), plain);
  assert.doesNotMatch(plain, /data-payment-paid-detail/);
  const withProof = render({ payA: ["Ödəniş tarixi: 13.12.2026, 14:47", "Epoint əməliyyat nömrəsi: te000000001"] });
  assert.equal((withProof.match(/data-payment-paid-detail/g) ?? []).length, 2);
  assert.match(withProof, /Ödəniş tarixi: 13\.12\.2026, 14:47/);
  assert.equal(withProof.replace(/<span data-payment-paid-detail=""[^>]*>[^<]*<\/span>/g, ""), plain);
});

test("(G7) Epoint's description carries the same order number as the page and the e-mails, never the full id", () => {
  const attemptOrderId = attemptId("payA");
  const { data } = buildEpointSplitPayload(config, { attemptOrderId, amount: "103.99", splitAmount: "93.59", splitUser: "i000000002", orderId: "cmorderabcdef12ab34cd56", storeOrderId: "soA" });
  const sent = JSON.parse(Buffer.from(data, "base64").toString("utf8")) as Record<string, string>;
  assert.equal(sent.description, `BAGATI ${orderNumber("cmorderabcdef12ab34cd56")}`);
  assert.equal(sent.description, "BAGATI #AB34CD56");
  assert.equal(shortOrderRef("cmorderabcdef12ab34cd56"), "AB34CD56");
  assert.equal(sent.order_id, attemptOrderId, "our own lookup key is unchanged");
});
