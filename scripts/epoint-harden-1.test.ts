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
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { checkoutOnlineSplitLine, onlineSplitLine } from "../lib/order-online-split";
import { sellerCanSeeStoreOrder, sellerVisibleStoreOrderWhere } from "../lib/payments/store-order-paid";
import { stableEmailDedupeKey } from "../lib/email-outbox-core";
import { sellerMaySeeStoreOrder, sellerOrderVisibilityOn, sellerStoreOrderWhere, sellerVisibleStoreOrderRelation, sellerVisibleStoreOrderSqlAnd, sellerVisibleStoreOrderSqlCondition } from "../lib/payments/seller-order-visibility";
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
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { touched.push(`${strings.join("?").trim().split(" ").slice(0, 2).join(" ")}:${String(values[0])}`); return 1; },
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
/** Raw writes of the fakes ("UPDATE \"StoreOrder\":<id>"): the PAID write touches the store order (seller API sync). */
const touched: string[] = [];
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

// ------------------------------------------------------------------------------------------------ security review

/** Every .ts / .tsx file under `dir`, as a repo path with "/". */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) { if (entry.name !== "node_modules" && !entry.name.startsWith(".")) out.push(...sourceFiles(path)); }
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** The repo files a file reaches through static value imports / re-exports ("@/" and relative; `import type` skipped). */
function importClosure(start: string): Set<string> {
  const seen = new Set<string>();
  const resolveSpec = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith("@/")) base = spec.slice(2);
    else if (spec.startsWith(".")) base = join(dirname(from), spec).replace(/\\/g, "/");
    else return null;
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    return null;
  };
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/^\s*(?:import|export)\s+(?!type\s)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)) {
      const next = resolveSpec(file, match[1]);
      if (next) visit(next);
    }
  };
  visit(start);
  seen.delete(start);
  return seen;
}

test("(S1) the signature is checked BEFORE anything is decoded or asked: a bad signature never reaches Epoint or the database", async () => {
  const { acceptEpointCallback } = await checkout();
  epointOn();
  const w = (current.world = world());
  const epoint = fakeEpoint();
  epoint.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100" });
  const good = signed(callbackFields());
  const garbage = Buffer.from("{not json", "utf8").toString("base64");
  const cases: Array<[string, string]> = [
    [good.data, ""], [good.data, "x"], [good.data, good.signature.slice(1)], [good.data, epointSignature("wrong-key", good.data)],
    [encodeEpointData(JSON.stringify(callbackFields({ amount: "1.00" }))), good.signature], // tampered data, old signature
    [garbage, epointSignature("wrong-key", garbage)], ["", ""], ["A".repeat(9000), epointSignature(TEST_PRIVATE, "A".repeat(9000))],
  ];
  for (const [data, signature] of cases) assert.deepEqual(await quiet(() => acceptEpointCallback(data, signature, epoint.run)), { ok: false, status: 400, code: "EPOINT_SIGNATURE_INVALID" });
  assert.deepEqual([epoint.calls.length, w.audits.length, w.payments.get("payA")!.status], [0, 0, "PENDING"]);
  // In the code: verify, and only the verified string is decoded.
  const protocol = readFileSync("lib/payments/epoint-protocol.ts", "utf8");
  assert.match(protocol, /const data = verifiedCallbackData\(config\.privateKey, rawData, signature\);\s*if \(data === null\) throw new Error\("EPOINT_SIGNATURE_INVALID"\);\s*let decoded: unknown;\s*try \{ decoded = decodeEpointData\(data\); \}/);
  epointOff();
});

test("(S2) timing-safe compare; no plain string comparison of a signature anywhere in the payment code", () => {
  const signature = readFileSync("lib/payments/epoint-signature.ts", "utf8");
  assert.match(signature, /return expected\.length === actual\.length && timingSafeEqual\(expected, actual\);/);
  for (const path of ["lib/payments/epoint-protocol.ts", "lib/payments/epoint-checkout.ts", "lib/payments/epoint-split.ts", "app/api/payments/epoint/callback/route.ts"]) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /signature\s*[!=]==|[!=]==\s*signature|epointSignature\([^)]*\)\s*[!=]==/, path);
  }
});

test("(S3) the same callback twice (or three times): one state change, one paid row, one notice call", async () => {
  const { acceptEpointCallback } = await checkout();
  epointOn();
  const w = (current.world = world());
  const updates: string[] = [];
  const update = w.prisma.payment.update;
  w.prisma.payment.update = async (args) => { updates.push(String(args.data.status ?? "ref")); return update(args); };
  const epoint = fakeEpoint();
  epoint.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100", trace_id: "t" });
  const cb = signed(callbackFields());
  const answers = [];
  for (let i = 0; i < 3; i += 1) answers.push(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)));
  assert.deepEqual(answers.map((a) => a.code), ["PAID", "UNCHANGED", "UNCHANGED"]);
  assert.deepEqual(updates, ["PAID"]);
  assert.equal(auditsOf(w, SPLIT_AUDIT.paid).length, 1);
  assert.equal(w.audits.length, 1, "no other row");
  // The notices are queued from that one PAID write only (the hook sits inside setStatus("PAID")).
  assert.match(readFileSync("lib/payments/epoint-split-store.ts", "utf8"), /if \(to === "PAID"\) \{[\s\S]{0,700}?paidAt = new Date\(\);\s+after\.push = \(await paidNotices\.queue\(/);
  epointOff();
});

test("(S4) the payment is found from OUR row and checked against OUR amount; the reported amount never decides alone", async () => {
  const { acceptEpointCallback } = await checkout();
  epointOn();
  const epoint = fakeEpoint();
  // Callback and get-status agree on 1.00, but our row says 103.99 (seller share 93.59): not paid.
  let w = (current.world = world());
  epoint.statuses.set("te000000001", { status: "success", amount: "1.00", operation_code: "100" });
  const low = signed(callbackFields({ amount: "1.00" }));
  assert.deepEqual(await quiet(() => acceptEpointCallback(low.data, low.signature, epoint.run)), { ok: false, status: 422, code: "AMOUNT" });
  assert.equal(w.payments.get("payA")!.status, "PENDING");
  // A signed callback naming a payment we do not have: 404, nothing written.
  w = (current.world = world());
  epoint.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100" });
  const ghost = signed(callbackFields({ order_id: attemptId("ghost1") }));
  assert.deepEqual(await quiet(() => acceptEpointCallback(ghost.data, ghost.signature, epoint.run)), { ok: false, status: 404, code: "NOT_FOUND" });
  assert.equal(w.audits.length, 0);
  // Get-status is asked with the callback's transaction; the answer must name that same transaction.
  epoint.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100", transaction: "te-other" });
  const cb = signed(callbackFields());
  assert.deepEqual(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)), { ok: false, status: 503, code: "EPOINT_STATUS_UNCONFIRMED" });
  // The customer's "check my payment": the order is looked up with the signed-in user's id; the browser sends ids only.
  const checkoutSource = readFileSync("lib/payments/epoint-checkout.ts", "utf8");
  assert.match(checkoutSource, /prisma\.order\.findFirst\(\{ where: \{ id: orderId, userId \}/);
  assert.match(readFileSync("app/api/payments/epoint/reconcile/route.ts", "utf8"), /z\.object\(\{ orderId: z\.string\(\)\.min\(1\)\.max\(80\), storeOrderId: z\.string\(\)\.min\(1\)\.max\(80\)\.optional\(\) \}\)/);
  // The start reads the amount from the database (payment row = store order goods), never from the request.
  assert.match(readFileSync("app/api/payments/epoint/initiate/route.ts", "utf8"), /storeOrderId/);
  assert.doesNotMatch(readFileSync("app/api/payments/epoint/initiate/route.ts", "utf8"), /amount/);
  epointOff();
});

test("(S5) already PAID / FAILED / REFUNDED / cancelled: handled safely; a payment after cancellation stays flagged", async () => {
  const { acceptEpointCallback } = await checkout();
  epointOn();
  const epoint = fakeEpoint();
  epoint.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100" });
  const cb = signed(callbackFields());
  // Store order cancelled, payment FAILED (as the cancellation leaves it): PAID (money was taken) + the review flag, once.
  const w = (current.world = world("CANCELLED"));
  w.payments.get("payA")!.status = "FAILED";
  for (let i = 0; i < 2; i += 1) await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run));
  assert.equal(w.payments.get("payA")!.status, "PAID");
  assert.deepEqual(w.audits.map((row) => row.action), [SPLIT_AUDIT.paid, SPLIT_AUDIT.paidAfterCancellation]);
  // REFUNDED: a late "success" never turns it back to PAID.
  const r = (current.world = world());
  r.payments.get("payA")!.status = "REFUNDED";
  assert.deepEqual(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)), { ok: false, status: 422, code: "DOWNGRADE" });
  assert.equal(r.payments.get("payA")!.status, "REFUNDED");
  // PAID: a "failed" afterwards never downgrades it.
  const p = (current.world = world());
  p.payments.get("payA")!.status = "PAID";
  epoint.statuses.set("te000000001", { status: "failed", amount: "103.99", operation_code: "100" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)), { ok: false, status: 422, code: "DOWNGRADE" });
  assert.equal(p.payments.get("payA")!.status, "PAID");
  epointOff();
});

test("(S6) the private key is never logged, never in an answer or error, and never reachable from a browser file", async () => {
  const { acceptEpointCallback } = await checkout();
  epointOn();
  current.world = world();
  const epoint = fakeEpoint();
  logged.length = 0;
  const answers: unknown[] = [];
  epoint.statuses.set("te000000001", { status: "success", amount: "50.00", operation_code: "100", trace_id: "t" });
  for (const fields of [callbackFields(), callbackFields({ amount: "50.00" }), callbackFields({ order_id: attemptId("ghost1") })]) {
    const cb = signed(fields);
    answers.push(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)));
    answers.push(await quiet(() => acceptEpointCallback(cb.data, "bad", epoint.run)));
  }
  epoint.statuses.clear();
  const cb = signed(callbackFields());
  answers.push(await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run)));
  const everything = JSON.stringify(answers) + logged.join("\n") + JSON.stringify(current.world!.audits);
  assert.ok(logged.length > 0);
  assert.ok(!everything.includes(TEST_PRIVATE), "the key appears nowhere");
  for (const line of logged) for (const key of Object.keys(JSON.parse(line))) assert.ok(["event", "code", "orderId", "storeOrderId", "traceId"].includes(key), line);
  // Every thrown payment error is a fixed code, never a value.
  for (const path of ["lib/payments/epoint-protocol.ts", "lib/payments/epoint-split.ts", "lib/payments/epoint-signature.ts"]) {
    for (const match of readFileSync(path, "utf8").matchAll(/new Error\(([^)]*)\)/g)) assert.match(match[1], /^"[A-Z_]+"$|^`unexpected/, `${path}: ${match[1]}`);
  }
  // Only two server files read the key from the environment.
  const readers = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib"), "middleware.ts"].filter((path) => /EPOINT_PRIVATE_KEY/.test(readFileSync(path, "utf8")));
  assert.deepEqual(readers.sort(), ["lib/payments/epoint-config.ts", "lib/payments/epoint-readiness.ts"]);
  // No browser ("use client") file can reach the key, the signature or the Epoint transport. (lib/prisma is NOT listed:
  // a pre-existing, non-Epoint chain components/vendor-image-uploader -> lib/seller-panel-3 -> lib/subscription-entitlements
  // reaches it; reported in release-output/epoint-harden-1/final-report.md, not changed here.)
  const forbidden = /^lib\/payments\/(epoint-config|epoint-signature|epoint-protocol|epoint-checkout|epoint-split|epoint-split-store|epoint-readiness|epoint-settlement)\.ts$/;
  const clientFiles = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib")].filter((path) => /^\s*["']use client["']/.test(readFileSync(path, "utf8")));
  assert.ok(clientFiles.length > 20, "found the browser files");
  for (const file of clientFiles) {
    const reached = importClosure(file);
    assert.deepEqual([...reached].filter((path) => forbidden.test(path)), [], file);
  }
  epointOff();
});

test("(S7) the callback route: body cap 32 KB before anything is parsed, and a rate limit; Epoint off answers 503 at once", async () => {
  epointOff();
  current.world = world();
  const { POST } = await load(() => import("../app/api/payments/epoint/callback/route"));
  const { NextRequest } = await import("next/server");
  const call = (body: string) => POST(new NextRequest("http://localhost/api/payments/epoint/callback", { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } }));
  const big = await call("data=" + "A".repeat(33 * 1024));
  assert.deepEqual([big.status, await big.json()], [413, { code: "PAYLOAD_TOO_LARGE" }]);
  const off = await call("data=x&signature=y");
  assert.deepEqual([off.status, await off.json()], [503, { code: "EPOINT_NOT_CONFIGURED" }]);
  let limited = 0;
  for (let i = 0; i < 620; i += 1) if ((await call("data=x&signature=y")).status === 429) limited += 1;
  assert.ok(limited >= 18, `rate limited ${limited}`);
  assert.equal(current.world!.audits.length, 0);
});

test("(S8) the Cloudflare skip rule and the Epoint cabinet are not part of this branch (no config or infra file touched)", () => {
  let changed: string[] = [];
  // REVIEWS-1: was a2d0006..HEAD, which also judged every LATER task (its migration failed here). The range now ends at
  // EPOINT-HARDEN-1's own last commit.
  try { changed = execFileSync("git", ["diff", "--name-only", "a2d0006..50153dc"], { encoding: "utf8" }).split("\n").filter(Boolean); } catch { return; }
  assert.deepEqual(changed.filter((path) => /cloudflare|wrangler|\.env|middleware\.ts|next\.config|prisma\/(schema\.prisma|migrations)/i.test(path)), []);
});

// ------------------------------------------------------------------------------------------------ (V) seller sees paid parts only

const SO = (id: string, status: string, storeOrderId: string | null) => ({ status, storeOrderId, id });

test("(V1) the rule: Epoint on/off, PAID/PENDING/FAILED/REFUNDED, a two-store order with one part paid, an older order", () => {
  const twoStore = [SO("p1", "PAID", "soA"), SO("p2", "PENDING", "soB")];
  for (const on of [false, true]) {
    assert.equal(sellerCanSeeStoreOrder(on, twoStore, "soA"), true, `paid part, on=${on}`);
    assert.equal(sellerCanSeeStoreOrder(on, twoStore, "soB"), !on, `unpaid part, on=${on}`);
    for (const status of ["PENDING", "FAILED", "AUTHORIZED"]) assert.equal(sellerCanSeeStoreOrder(on, [SO("p", status, "soA")], "soA"), !on, `${status} on=${on}`);
    for (const status of ["PAID", "REFUNDED"]) assert.equal(sellerCanSeeStoreOrder(on, [SO("p", status, "soA")], "soA"), true, `${status} on=${on}`);
    // Older order: one order-level payment, whatever its status, or none at all: exactly as today.
    for (const payments of [[SO("p", "PENDING", null)], [SO("p", "FAILED", null)], []]) assert.equal(sellerCanSeeStoreOrder(on, payments, "soA"), true);
  }
  // No confirmation yet for this part (its row missing while another part has one): hidden while on.
  assert.equal(sellerCanSeeStoreOrder(true, [SO("p2", "PAID", "soB")], "soA"), false);
});

/** A tiny evaluator of exactly the Prisma filter shape sellerVisibleStoreOrderWhere returns, to prove it equals the pure rule. */
function matchesVisibleWhere(where: Record<string, unknown>, row: { id: string; payments: Array<{ status: string; storeOrderId: string | null }> }): boolean {
  if (!Object.keys(where).length) return true;
  const [own, legacy] = where.OR as [{ payments: { some: { status: { in: string[] } } } }, unknown];
  const statuses = own.payments.some.status.in;
  const ownOk = row.payments.some((payment) => payment.storeOrderId === row.id && statuses.includes(payment.status));
  assert.deepEqual(legacy, { order: { payments: { none: { storeOrderId: { not: null } } } } });
  const legacyOk = !row.payments.some((payment) => payment.storeOrderId !== null);
  return ownOk || legacyOk;
}

test("(V2) the database filter is the same rule; while Epoint is off every helper returns its input untouched", () => {
  const cases = [
    [SO("p1", "PAID", "soA"), SO("p2", "PENDING", "soB")], [SO("p1", "FAILED", "soA")], [SO("p1", "REFUNDED", "soA")],
    [SO("p1", "PENDING", null)], [], [SO("p2", "PAID", "soB")],
  ];
  for (const on of [false, true]) for (const payments of cases) for (const id of ["soA", "soB"]) {
    assert.equal(matchesVisibleWhere(sellerVisibleStoreOrderWhere(on), { id, payments }), sellerCanSeeStoreOrder(on, payments, id), JSON.stringify({ on, id, payments }));
  }
  const where = { storeId: "s1", status: "NEW" };
  assert.equal(sellerStoreOrderWhere(where, false), where, "off: the very same object");
  assert.deepEqual(sellerStoreOrderWhere(where, true), { AND: [where, sellerVisibleStoreOrderWhere(true)] });
  assert.deepEqual(sellerVisibleStoreOrderRelation(false), {});
  assert.equal(sellerVisibleStoreOrderSqlAnd(Prisma.raw("so"), false), Prisma.empty);
  assert.equal(sellerVisibleStoreOrderSqlCondition(Prisma.raw("so"), false), null);
  const sql = sellerVisibleStoreOrderSqlAnd(Prisma.raw("so"), true);
  assert.match(sql.sql, /^ AND \(EXISTS \(SELECT 1 FROM "Payment" visible_payment WHERE visible_payment\."storeOrderId" = so\."id" AND visible_payment\."status"::text IN \(\?,\?\)\)\s+OR NOT EXISTS \(SELECT 1 FROM "Payment" order_payment WHERE order_payment\."orderId" = so\."orderId" AND order_payment\."storeOrderId" IS NOT NULL\)\)$/);
  assert.deepEqual(sql.values, ["PAID", "REFUNDED"]);
  // While these tests run Epoint is off: the default switch is off.
  epointOff();
  assert.equal(sellerOrderVisibilityOn(), false);
});

test("(V3) the seller API, export and analytics builders use the gate; with Epoint off their queries are byte-identical", async () => {
  const { orderPageQuery, orderDetailArgs } = await load(() => import("../lib/seller-api-orders"));
  const { sellerOrdersExportArgs } = await load(() => import("../lib/seller-orders-export"));
  const filter = { limit: 10 };
  assert.deepEqual(orderPageQuery("s1", filter, false).sql, orderPageQuery("s1", filter).sql);
  assert.doesNotMatch(orderPageQuery("s1", filter, false).sql, /Payment/);
  assert.match(orderPageQuery("s1", filter, true).sql, /visible_payment\."storeOrderId" = storeOrder\."id"/);
  assert.deepEqual(orderDetailArgs("s1", ["a"], false).where, { storeId: "s1", id: { in: ["a"] } });
  assert.deepEqual(orderDetailArgs("s1", ["a"], true).where, { AND: [{ storeId: "s1", id: { in: ["a"] } }, sellerVisibleStoreOrderWhere(true)] });
  assert.deepEqual(sellerOrdersExportArgs("s1", false).where, { storeId: "s1" });
  assert.deepEqual(sellerOrdersExportArgs("s1", true).where, { AND: [{ storeId: "s1" }, sellerVisibleStoreOrderWhere(true)] });
  // Analytics: every read carries the gate when on, none when off.
  const { loadVendorSalesAnalytics } = await load(() => import("../lib/vendor-sales-analytics-query"));
  for (const on of [false, true]) {
    const seen: unknown[] = [];
    const db = {
      storeOrder: { findMany: async (args: unknown) => { seen.push(args); return []; }, groupBy: async (args: unknown) => { seen.push(args); return []; } },
      orderItem: { groupBy: async (args: unknown) => { seen.push(args); return []; } },
      product: { findMany: async () => [] },
      $queryRaw: async (query: Prisma.Sql) => { seen.push(query.sql); return []; },
    };
    await loadVendorSalesAnalytics(db as never, { storeId: "s1", start: new Date(NOW - 86_400_000), end: new Date(NOW), advanced: true, epointEnabled: on });
    const text = JSON.stringify(seen);
    assert.equal(seen.length, 4);
    assert.equal((text.match(/storeOrderId|visible_payment/g) ?? []).length > 0, on, `on=${on}`);
  }
});

/**
 * EVERY seller-facing reader of store orders. Each read must go through the gate (lib/payments/seller-order-visibility.ts
 * or a builder that calls it) or be one of the named exceptions below. A new file that reads store orders in a seller
 * area makes this test fail until it is added here.
 */
const SELLER_READERS: Record<string, Array<[string, string]>> = {
  "app/vendor/page.tsx": [],
  "app/vendor/[storeId]/page.tsx": [["storeOrderNotPaidWhere()", "aggregate finance sum 'awaiting payment' (owner rule: aggregates stay, reported)"]],
  "app/vendor/[storeId]/orders/[storeOrderId]/page.tsx": [],
  "app/api/vendor/[storeId]/[section]/route.ts": [
    // `where` of the orders list: built through the gate (asserted in V4 below).
    ["storeOrder.count({where})", "the orders list's gated `where`"],
    ["storeOrder.findMany({where,include", "the orders list's gated `where`"],
    ["select:financeSelect", "aggregate finance card (sums and counts only, owner rule; reported)"],
    ["where:{id:existing.id,storeId}", "the same row re-read under the order lock, after the gated read"],
    ["where:{id:locked.id}", "the same row re-read after the seller's own change"],
  ],
  "app/api/vendor/[storeId]/order-alerts/route.ts": [],
  "app/api/vendor/[storeId]/orders-export/route.ts": [],
  "app/api/seller/v1/orders/route.ts": [],
  "lib/seller-api-orders.ts": [],
  "lib/seller-orders-export.ts": [],
  "lib/vendor-sales-analytics-query.ts": [],
  "lib/seller-api-catalog.ts": [["JOIN \"StoreOrder\" AS storeOrder", "open units = stock held by open orders (unpaid orders still hold stock; a sum)"]],
  "lib/order-fulfillment.ts": [
    ["include: { order: { select: { id: true, payments: { select: PAID_PAYMENT_SELECT } } } }", "shared transition core (admin, customer cancel, expiry); the seller entry above it is gated"],
    ["where: { orderId: storeOrder.orderId }", "shared transition core: parent status from all parts"],
    ["where: { id: storeOrder.id }, include: { items: true }", "shared transition core: the row just changed"],
    ["storeOrders: { select: { id: true, storeId: true, status: true } }", "admin order transition (not a seller reader)"],
  ],
  "lib/order-cancellation-service.ts": [
    ["orderBy: { createdAt: \"asc\" }", "the BUYER's own order (customer cancel / request), not a seller reader"],
    ["where: { id: request.storeOrderId }", "the request's store order, after the gated request lookup above"],
  ],
};
const GATES = /sellerStoreOrderWhere|sellerVisibleStoreOrder(Relation|SqlAnd|SqlCondition)|sellerOrdersExportArgs\(|orderDetailArgs\(|orderPageQuery\(/;
const READ = /storeOrder\.(findMany|findFirst|findUnique|count|groupBy|aggregate)\(|(FROM|JOIN) "StoreOrder"|storeOrders: (true|\{)|storeOrder: \{ storeId/g;

test("(V4) registry: every seller reader of store orders goes through the one gate (or is a named exception)", () => {
  const sellerArea = [...sourceFiles("app/vendor"), ...sourceFiles("app/api/vendor"), ...sourceFiles("app/api/seller"), ...sourceFiles("lib").filter((path) => /^lib\/(seller-|vendor-)/.test(path))];
  const reading = sellerArea.filter((path) => { READ.lastIndex = 0; return READ.test(readFileSync(path, "utf8")); });
  const unlisted = reading.filter((path) => !(path in SELLER_READERS) && !/returns|cancellation-requests|messages|inquiries/.test(path));
  assert.deepEqual(unlisted, [], "a seller file reads store orders but is not in SELLER_READERS");
  for (const [path, exceptions] of Object.entries(SELLER_READERS)) {
    const source = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    let reads = 0;
    for (const match of source.matchAll(READ)) {
      reads += 1;
      const statement = source.slice(match.index!, match.index! + 420);
      const before = source.slice(Math.max(0, match.index! - 200), match.index!);
      if (GATES.test(statement) || /sellerVisibleStoreOrderSqlAnd|visibleOrders/.test(statement)) continue;
      const exception = exceptions.find(([snippet]) => statement.includes(snippet) || before.includes(snippet));
      assert.ok(exception, `${path}: ungated store-order read: ${statement.slice(0, 120)}`);
    }
    assert.ok(reads > 0 || ["app/api/vendor/[storeId]/orders-export/route.ts", "app/api/seller/v1/orders/route.ts"].includes(path) || GATES.test(source), `${path} lists no read`);
  }
  assert.match(readFileSync("app/api/vendor/[storeId]/[section]/route.ts", "utf8"), /const where=sellerStoreOrderWhere\(vendorOrderWhere\(storeId,status,/);
  // The builders the routes call are gated themselves (checked in V3); the routes call those builders.
  assert.match(readFileSync("app/api/vendor/[storeId]/orders-export/route.ts", "utf8"), /sellerOrdersExportArgs\(ownStoreId\)/);
  assert.match(readFileSync("app/api/seller/v1/orders/route.ts", "utf8"), /orderDetailArgs\(context\.storeId, ids\)/);
  assert.match(readFileSync("app/api/seller/v1/orders/route.ts", "utf8"), /orderPageQuery\(/);
  // The seller's own changes go through the gated entry (a hidden part is NOT_FOUND).
  assert.match(readFileSync("lib/order-fulfillment.ts", "utf8"), /export async function transitionVendorStoreOrder[\s\S]{0,400}where: sellerStoreOrderWhere\(\{ id: input\.id, storeId: input\.storeId \}\)/);
  assert.match(readFileSync("lib/order-cancellation-service.ts", "utf8"), /where: \{ id: input\.requestId, storeOrder: \{ storeId: input\.storeId, \.\.\.sellerVisibleStoreOrderRelation\(\) \} \}/);
});

test("(V5) a direct URL of a hidden order gives the same 404 as a missing one; the buyer and the admin never call the gate", () => {
  const detail = readFileSync("app/vendor/[storeId]/orders/[storeOrderId]/page.tsx", "utf8").replace(/\r\n/g, "\n");
  assert.match(detail, /where: sellerStoreOrderWhere\(\{ id: storeOrderId, storeId: access\.storeId \}\),[\s\S]{0,2000}if \(!order\) notFound\(\);/);
  const buyerAndAdmin = [...sourceFiles("app/admin"), ...sourceFiles("app/api/admin"), ...sourceFiles("app/(customer)"), ...sourceFiles("app/api/orders"), ...sourceFiles("app/api/account"), ...sourceFiles("lib").filter((path) => /^lib\/admin/.test(path))];
  assert.ok(buyerAndAdmin.length > 20);
  // No buyer or admin page filters its orders with the seller rule. (app/api/orders/route.ts reads only the switch,
  // sellerOrderVisibilityOn, to decide WHEN the seller is told; it filters nothing.)
  assert.deepEqual(buyerAndAdmin.filter((path) => /sellerStoreOrderWhere|sellerVisibleStoreOrder|sellerCanSeeStoreOrder|sellerMaySeeStoreOrder/.test(readFileSync(path, "utf8"))), []);
  // The seller still sees the payment words of every order it can see (existing labels, no new text).
  assert.match(readFileSync("lib/vendor-order-search.ts", "utf8"), /PENDING: "Ödəniş gözləyir"/);
});

test("(V6) when a payment becomes PAID its store order is touched (seller API sync picks it up then)", async () => {
  const { acceptEpointCallback } = await checkout();
  epointOn();
  current.world = world();
  touched.length = 0;
  const epoint = fakeEpoint();
  epoint.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100" });
  const cb = signed(callbackFields());
  for (let i = 0; i < 2; i += 1) await quiet(() => acceptEpointCallback(cb.data, cb.signature, epoint.run));
  assert.deepEqual(touched, ['UPDATE "StoreOrder":soA'], "once, on the PAID write only");
  epointOff();
});

// ------------------------------------------------------------------------------------------------ (N) seller notices

/** A fake transaction for queuePaymentPaidNotices: one paid store order with two items, seller + verified extra address. */
function noticeTx(options: { cancelled?: boolean; outboxHas?: string[] } = {}) {
  const queued: Array<{ eventKey: string; recipient: string; template: string }> = [];
  const notes: Array<{ title: string }> = [];
  const tx = {
    $executeRawUnsafe: async () => 0,
    payment: { findUnique: async () => ({
      id: "payA", orderId: "cmorder0000ab12cd34", amount: D("20.00"), storeOrderId: "soA",
      order: { status: "PENDING", user: { email: "buyer@example.test" } },
      storeOrder: {
        id: "soA", status: options.cancelled ? "CANCELLED" : "NEW", storeId: "s1", subtotal: D("20.00"), deliveryFee: D("4.00"),
        items: [{ productName: "Köynək", variantName: null, variantOptions: null, quantity: 2 }],
        store: { id: "s1", name: "Mağaza A", notificationEmail: "extra@example.test", notificationEmailVerifiedAt: new Date(NOW), vendor: { user: { id: "u1", email: "seller@example.test" } } },
      },
    }) },
    notification: { create: async ({ data }: { data: { title: string } }) => { notes.push(data); return data; } },
    emailOutbox: { findUnique: async ({ where }: { where: { dedupeKey: string } }) => ((options.outboxHas ?? []).some((key) => stableEmailDedupeKey(key) === where.dedupeKey) ? { id: "x" } : null) },
  };
  const enqueue = async (_client: unknown, input: { eventKey: string; recipient: string; template: string }) => { queued.push({ eventKey: input.eventKey, recipient: input.recipient, template: input.template }); };
  return { tx, queued, notes, enqueue };
}

test("(N1) Epoint on: nothing reaches the seller at order creation; Epoint off: exactly as before", () => {
  const route = readFileSync("app/api/orders/route.ts", "utf8");
  assert.match(route, /const sellerNoticeAtPayment=sellerOrderVisibilityOn\(\);/);
  assert.match(route, /if\(sellerUserId&&!sellerNoticeAtPayment\)await tx\.notification\.create\(\{data:\{userId:sellerUserId,storeId:storeOrder\.storeId,title:VENDOR_NOTIFICATION_TITLES\.newOrder,/);
  assert.match(route, /if\(!sellerNoticeAtPayment\)void queueSellerNewOrderEmails\(prisma,order as SellerOrderEmailOrder\)/);
  assert.match(route, /if\(!sellerNoticeAtPayment\)scheduleNewOrderPushes\(order as SellerOrderEmailOrder\);/);
  // The stock alerts and the customer's own e-mail are untouched.
  assert.match(route, /for\(const alert of stockAlerts\)await tx\.notification\.create\(\{data:alert\}\);/);
});

test("(N2) payment confirmed: \"Sifariş ödənildi\" first, then the moved new-order e-mail per address and the push flag, once", async () => {
  const { queuePaymentPaidNotices } = await load(() => import("../lib/payment-paid-notices"));
  const f = noticeTx();
  const result = await queuePaymentPaidNotices(f.tx as never, { paymentId: "payA", storeOrderId: "soA", transaction: "te1", paidAt: new Date(NOW) }, { enqueue: f.enqueue as never });
  assert.deepEqual(f.queued.map((row) => [row.template, row.recipient]), [
    ["CUSTOMER_PAYMENT_RECEIVED", "buyer@example.test"],
    ["SELLER_ORDER_PAID", "seller@example.test"], ["SELLER_ORDER_PAID", "extra@example.test"],
    ["SELLER_NEW_ORDER", "seller@example.test"], ["SELLER_NEW_ORDER", "extra@example.test"],
  ]);
  assert.deepEqual(f.queued.filter((row) => row.template === "SELLER_NEW_ORDER").map((row) => row.eventKey), ["seller-new-order:soA:seller@example.test", "seller-new-order:soA:extra@example.test"], "the same dedupe key as at creation");
  assert.deepEqual(f.notes.map((note) => note.title), ["Sifariş ödənildi"], "one panel notice, no \"Yeni sifariş\" row");
  // Owner decision (2026-12-13): the "Yeni sifariş" push is NOT moved; the only push at payment is "Sifariş ödənildi".
  assert.deepEqual(Object.keys(result.push ?? {}).sort(), ["body", "paymentId", "storeId"]);
});

test("(N3) an order placed while Epoint was off (new-order e-mail already queued): no second e-mail; cancelled: nothing for the seller", async () => {
  const { queuePaymentPaidNotices } = await load(() => import("../lib/payment-paid-notices"));
  const sent = noticeTx({ outboxHas: ["seller-new-order:soA:seller@example.test", "seller-new-order:soA:extra@example.test"] });
  await queuePaymentPaidNotices(sent.tx as never, { paymentId: "payA", storeOrderId: "soA", transaction: "te1", paidAt: new Date(NOW) }, { enqueue: sent.enqueue as never });
  assert.equal(sent.queued.filter((row) => row.template === "SELLER_NEW_ORDER").length, 0);
  const cancelled = noticeTx({ cancelled: true });
  const none = await queuePaymentPaidNotices(cancelled.tx as never, { paymentId: "payA", storeOrderId: "soA", transaction: "te1", paidAt: new Date(NOW) }, { enqueue: cancelled.enqueue as never });
  assert.deepEqual(cancelled.queued.map((row) => row.template), ["CUSTOMER_PAYMENT_RECEIVED"]);
  assert.equal(none.push, null);
  // The push at payment is "Sifariş ödənildi" only (one sendSellerPush in schedulePaymentPaidPush, as in EPOINT-FIX-1).
  const runtime = readFileSync("lib/seller-push-runtime.ts", "utf8").replace(/\r\n/g, "\n");
  const paidPush = runtime.slice(runtime.indexOf("export function schedulePaymentPaidPush"), runtime.indexOf("/** After a customer's message commits"));
  assert.equal((paidPush.match(/sendSellerPush\(/g) ?? []).length, 1);
  assert.doesNotMatch(paidPush, /sellerOrderPushMessage\(/);
});

test("(N4) customer cancel, cancellation request / withdrawal and unpaid expiry never notify a seller about a part it may not see", () => {
  const cancel = readFileSync("lib/order-cancellation-service.ts", "utf8");
  assert.match(cancel, /if \(!seller \|\| !sellerMaySeeStoreOrder\(order\.payments, storeOrder\.id\)\) continue;\s+await enqueueEmail\(tx, \{ eventKey: `customer-cancel:/);
  assert.match(cancel, /if \(seller && sellerMaySeeStoreOrder\(order\.payments, storeOrder\.id\)\) \{\s+await enqueueEmail\(tx, \{ eventKey: `cancellation-request:/);
  assert.match(cancel, /const sellerId = sellerMaySeeStoreOrder\(request\.storeOrder\.order\.payments, request\.storeOrderId\) \?/);
  assert.match(readFileSync("lib/order-expiry.ts", "utf8"), /if \(!seller \|\| !sellerMaySeeStoreOrder\(order\.payments, storeOrder\.id\)\) continue;\s+await enqueueEmail\(tx, \{ eventKey: `order-expired:/);
  // Behaviour of the check they use: off = always; on = only a confirmed own payment (or an older order).
  const twoStore = [SO("p1", "PAID", "soA"), SO("p2", "PENDING", "soB")];
  assert.deepEqual([sellerMaySeeStoreOrder(twoStore, "soA", true), sellerMaySeeStoreOrder(twoStore, "soB", true), sellerMaySeeStoreOrder(twoStore, "soB", false)], [true, false, true]);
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
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { touched.push(`${strings.join("?").trim().split(" ").slice(0, 2).join(" ")}:${String(values[0])}`); return 1; },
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
