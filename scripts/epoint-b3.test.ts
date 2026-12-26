/**
 * EPOINT-B3: real split payment start + settlement for ONE store order. Code only; Epoint stays off.
 * No network (the transport is a fake, global fetch throws) and no database (an in-memory Prisma fake).
 * (a) config; (b) attempt ids; (c) split-request fields and signature; (d) start checks and every refusal code;
 * (e) start: success, failed start releases the claim, retry, abandoned try, claims, races; (f) settlement decisions;
 * (g) the real callback / reconcile / initiate functions over the fake database; (h) Epoint off = old behaviour;
 * (i) the 500 limit of cart and checkout; (j) split-user snapshot, schema, migration; (k) routes, logs, scope.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { EPOINT_SPLIT_REQUEST_URL_DEFAULT, readEpointConfig, type EpointConfig } from "../lib/payments/epoint-config";
import { encodeEpointData, epointSignature } from "../lib/payments/epoint-signature";
import {
  buildEpointSplitPayload, checkSplitPaymentStart, decideSplitSettlement, isLiveSplitClaim, isSplitClaim, parseSplitAttemptOrderId,
  requestEpointSplitPayment, settleSplitResult, SPLIT_AUDIT, SPLIT_CLAIM_TTL_MS, splitAttemptMarker, splitAttemptOrderId, splitCallbackAmountMatches,
  splitOrderPaymentStatus, splitStartHttpStatus, startSplitPayment,
  type SplitResult, type SplitSettlementOps, type SplitSettlementPayment, type SplitStartStore, type SplitStartView,
} from "../lib/payments/epoint-split";
import { EPOINT_MAX_PAYMENT_AZN, splitUserSnapshot, storeOrderPaymentRows } from "../lib/payments/store-order-payments";
import { activeStoreGoodsLimit, isOverStoreGoodsLimit, isOverStoreGoodsLimitCents, STORE_GOODS_LIMIT_CODE, storeGoodsLimitMessage, storeGoodsLimitNumber } from "../lib/payments/store-goods-limit";
import { publicOrderErrorCode } from "../lib/order-create-response";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const D = (value: string) => new Prisma.Decimal(value);
const NOW = Date.parse("2026-12-01T10:00:00.000Z");
const MIGRATION = "prisma/migrations/20261201150000_payment_split_user/migration.sql";

// Throwaway values made at run time: no key-like text lives in this file.
const TEST_PRIVATE = randomBytes(24).toString("hex");
const config: EpointConfig = {
  environment: "production", publicKey: "i000000001", privateKey: TEST_PRIVATE,
  createPaymentUrl: "https://payments.example.test/create", statusUrl: "https://payments.example.test/status",
  splitRequestUrl: "https://payments.example.test/split", splitAmountMode: "sum", appBaseUrl: "https://shopbagati.com",
};

// No test may reach the network: the real fetch is replaced for the whole file.
let fetchCalls = 0;
globalThis.fetch = (async () => { fetchCalls += 1; throw new Error("network is not allowed in this test"); }) as typeof fetch;

// ------------------------------------------------------------------------------------------------ fakes

type Call = { url: string; payload: Record<string, unknown>; data: string; signature: string };
type StatusAnswer = { status: string; amount: string; operation_code?: string; currency?: string };

function fakeTransport() {
  const calls: Call[] = [];
  const statuses = new Map<string, StatusAnswer>();
  let next = 0;
  const state: { split: "ok" | "throw" | "error" | "no-redirect" | "http-redirect" | "not-object" | "no-transaction" } = { split: "ok" };
  const run = async (url: string, body: URLSearchParams) => {
    const data = body.get("data") ?? "", signature = body.get("signature") ?? "";
    const payload = JSON.parse(Buffer.from(data, "base64").toString("utf8")) as Record<string, unknown>;
    calls.push({ url, payload, data, signature });
    if (url.endsWith("/split")) {
      if (state.split === "throw") throw new Error("EPOINT_REQUEST_FAILED");
      if (state.split === "error") return { status: "error", message: "Duplicate order_id value", trace_id: "trace-err" };
      if (state.split === "not-object") return "oops";
      next += 1;
      const transaction = `te${String(next).padStart(9, "0")}`;
      if (state.split === "no-redirect") return { status: "success", transaction, trace_id: `trace-${next}` };
      if (state.split === "no-transaction") return { status: "success", redirect_url: "https://bank.example.test/pay", trace_id: `trace-${next}` };
      if (state.split === "http-redirect") return { status: "success", redirect_url: "http://bank.example.test/pay", transaction, trace_id: `trace-${next}` };
      return { status: "success", redirect_url: `https://bank.example.test/pay/${next}`, transaction, trace_id: `trace-${next}` };
    }
    if (url.endsWith("/status")) {
      const transaction = String(payload.transaction);
      const answer = statuses.get(transaction);
      if (!answer) throw new Error("EPOINT_REQUEST_FAILED");
      return { ...answer, transaction, trace_id: `trace-status-${transaction}` };
    }
    throw new Error(`unexpected url ${url}`);
  };
  return { calls, statuses, state, run, splitCalls: () => calls.filter((call) => call.url.endsWith("/split")), statusCalls: () => calls.filter((call) => call.url.endsWith("/status")) };
}

type PaymentRow = {
  id: string; orderId: string; storeOrderId: string | null; status: "PENDING" | "AUTHORIZED" | "PAID" | "FAILED" | "REFUNDED"; amount: Prisma.Decimal; currency: string;
  provider: string | null; providerReference: string | null; sellerAmount: Prisma.Decimal | null; platformAmount: Prisma.Decimal | null;
  commissionRateSnapshot: Prisma.Decimal | null; splitRefusal: string | null; splitUser: string | null; createdAt: Date;
};
type AuditRow = { action: string; entityType: string; entityId: string | null; metadata: Record<string, unknown> };

/** One order "order1" of customer-1 with two store orders (A: goods 103.99, B: goods 80.00) and a legacy order. */
function world() {
  const orders = new Map([
    ["order1", { id: "order1", userId: "customer-1", status: "PENDING" }],
    ["legacy1", { id: "legacy1", userId: "customer-1", status: "PENDING" }],
  ]);
  const storeOrders = new Map([
    ["soA", { id: "soA", orderId: "order1", status: "NEW", subtotal: D("103.99") }],
    ["soB", { id: "soB", orderId: "order1", status: "NEW", subtotal: D("80.00") }],
  ]);
  const pay = (id: string, storeOrderId: string | null, orderId: string, amount: string, seller: string | null, platform: string | null, splitUser: string | null, ms: number): PaymentRow => ({
    id, orderId, storeOrderId, status: "PENDING", amount: D(amount), currency: "AZN", provider: null, providerReference: null,
    sellerAmount: seller ? D(seller) : null, platformAmount: platform ? D(platform) : null, commissionRateSnapshot: seller ? D("0.1000") : null,
    splitRefusal: null, splitUser, createdAt: new Date(NOW + ms),
  });
  const payments = new Map<string, PaymentRow>([
    ["payA", pay("payA", "soA", "order1", "103.99", "93.59", "10.40", "i000000002", 0)],
    ["payB", pay("payB", "soB", "order1", "80.00", "72.00", "8.00", "i000000003", 1)],
    ["payLegacy", pay("payLegacy", null, "legacy1", "104.00", null, null, null, 0)],
  ]);
  const audits: AuditRow[] = [];
  const writes: string[] = [];
  const reads: string[] = [];
  const whereMatches = (row: PaymentRow, where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => {
    const actual = (row as unknown as Record<string, unknown>)[key];
    if (value && typeof value === "object" && "not" in (value as object)) return actual !== (value as { not: unknown }).not;
    return actual === value;
  });
  const client = {
    $queryRaw: async () => [],
    // EPOINT-HARDEN-1 addendum: the PAID write also touches the store order's "updatedAt" (seller API sync).
    $executeRaw: async () => 1,
    storeOrder: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        reads.push(`storeOrder:${where.id}`);
        const row = storeOrders.get(where.id);
        if (!row) return null;
        const own = [...payments.values()].filter((payment) => payment.storeOrderId === row.id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        return { id: row.id, status: row.status, subtotal: row.subtotal, order: { ...orders.get(row.orderId)! }, payments: own.map((payment) => ({ ...payment })) };
      },
    },
    order: {
      findFirst: async ({ where }: { where: { id: string; userId: string } }) => {
        reads.push(`order:${where.id}`);
        const order = orders.get(where.id);
        if (!order || order.userId !== where.userId) return null;
        const own = [...payments.values()].filter((payment) => payment.orderId === order.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return { ...order, payments: own.map((payment) => ({ ...payment })) };
      },
    },
    payment: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        reads.push(`payment:${where.id}`);
        const row = payments.get(where.id);
        if (!row) return null;
        const order = orders.get(row.orderId)!;
        const storeOrder = row.storeOrderId ? storeOrders.get(row.storeOrderId)! : null;
        return { ...row, storeOrder: storeOrder ? { status: storeOrder.status } : null, order: { status: order.status, storeOrders: [...storeOrders.values()].filter((so) => so.orderId === order.id).map((so) => ({ id: so.id, status: so.status })) } };
      },
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => payments.get(id)!).filter(Boolean).map((row) => ({ status: row.status })),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<PaymentRow> }) => {
        let count = 0;
        for (const row of payments.values()) if (whereMatches(row, where)) { Object.assign(row, data); count += 1; writes.push(`updateMany:${row.id}`); }
        return { count };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<PaymentRow> }) => { const row = payments.get(where.id)!; Object.assign(row, data); writes.push(`update:${row.id}`); return row; },
      create: async () => { throw new Error("EPOINT-B3 never creates a Payment"); },
    },
    auditLog: {
      create: async ({ data }: { data: AuditRow }) => { audits.push(data); writes.push(`audit:${data.action}`); return data; },
      // EPOINT-HARDEN-1: the store asks "is there already a review row for this transaction?" (same filter as Prisma's).
      findFirst: async ({ where }: { where: { action: string; entityType: string; entityId: string; metadata: { path: string[]; equals: string } } }) =>
        audits.find((row) => row.action === where.action && row.entityType === where.entityType && row.entityId === where.entityId && row.metadata[where.metadata.path[0]] === where.metadata.equals) ?? null,
    },
  };
  const prisma = { ...client, $transaction: async <T>(fn: (tx: typeof client) => Promise<T>) => fn(client) };
  return { prisma, orders, storeOrders, payments, audits, writes, reads };
}
type World = ReturnType<typeof world>;

// lib/prisma.ts reuses globalThis.prisma and is imported once: a stable proxy forwards to the current test's world.
const current: { world: World | null } = { world: null };
(globalThis as unknown as { prisma: unknown }).prisma = new Proxy({}, { get: (_target, key) => (current.world!.prisma as unknown as Record<string | symbol, unknown>)[key] });

const EPOINT_ENV = ["EPOINT_PAYMENTS_ENABLED", "EPOINT_ENVIRONMENT", "EPOINT_PUBLIC_KEY", "EPOINT_PRIVATE_KEY", "EPOINT_CREATE_PAYMENT_URL", "EPOINT_STATUS_URL", "EPOINT_SPLIT_REQUEST_URL", "APP_BASE_URL"] as const;
function epointOn() {
  Object.assign(process.env, {
    EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: config.publicKey, EPOINT_PRIVATE_KEY: TEST_PRIVATE,
    EPOINT_CREATE_PAYMENT_URL: config.createPaymentUrl, EPOINT_STATUS_URL: config.statusUrl, EPOINT_SPLIT_REQUEST_URL: config.splitRequestUrl, APP_BASE_URL: config.appBaseUrl,
  });
}
function epointOff() { for (const key of EPOINT_ENV) delete process.env[key]; }
async function checkout(w: World, enabled = true) {
  current.world = w;
  if (enabled) epointOn(); else epointOff();
  return import("../lib/payments/epoint-checkout");
}

/** Runs `fn` while collecting everything written with console.info / console.error (the payment log lines). */
const logged: string[] = [];
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const info = console.info, error = console.error;
  console.info = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
  try { return await fn(); } finally { console.info = info; console.error = error; }
}

function signedCallback(fields: Record<string, unknown>) {
  const data = encodeEpointData(JSON.stringify(fields));
  return { data, signature: epointSignature(TEST_PRIVATE, data) };
}
const row = (w: World, id: string) => { const p = w.payments.get(id)!; return [p.status, p.providerReference]; };

// ------------------------------------------------------------------------------------------------ (a) config

test("(a) config: the split URL defaults to the documented endpoint, can be replaced, and a bad value keeps payments off", () => {
  const env = { NODE_ENV: "test", EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: TEST_PRIVATE, EPOINT_CREATE_PAYMENT_URL: "https://epoint.example.test/request", EPOINT_STATUS_URL: "https://epoint.example.test/get-status", APP_BASE_URL: "https://shopbagati.com" } as NodeJS.ProcessEnv;
  assert.equal(EPOINT_SPLIT_REQUEST_URL_DEFAULT, "https://epoint.az/api/1/split-request");
  assert.equal(readEpointConfig(env)?.splitRequestUrl, "https://epoint.az/api/1/split-request");
  assert.equal(readEpointConfig({ ...env, EPOINT_SPLIT_REQUEST_URL: "  " })?.splitRequestUrl, "https://epoint.az/api/1/split-request");
  assert.equal(readEpointConfig({ ...env, EPOINT_SPLIT_REQUEST_URL: "https://epoint.example.test/split" })?.splitRequestUrl, "https://epoint.example.test/split");
  for (const bad of ["http://epoint.example.test/split", "not a url", "https://user:pw@epoint.example.test/split", "https://epoint.example.test/split#x"]) {
    assert.equal(readEpointConfig({ ...env, EPOINT_SPLIT_REQUEST_URL: bad }), null, bad);
  }
  // The same switch and keys as before: nothing new enables payments.
  assert.equal(readEpointConfig({ ...env, EPOINT_PAYMENTS_ENABLED: "0" }), null);
  assert.equal(readEpointConfig({ ...env, EPOINT_PAYMENTS_ENABLED: undefined }), null);
  assert.equal(readEpointConfig({ ...env, EPOINT_PRIVATE_KEY: "" }), null);
  assert.deepEqual(Object.keys(readEpointConfig(env)!).sort(), ["appBaseUrl", "createPaymentUrl", "environment", "privateKey", "publicKey", "splitAmountMode", "splitRequestUrl", "statusUrl"]);
  const source = read("lib/payments/epoint-config.ts");
  assert.deepEqual([...new Set(source.match(/env\.[A-Z_]+/g))].sort(), ["env.APP_BASE_URL", "env.EPOINT_CREATE_PAYMENT_URL", "env.EPOINT_ENVIRONMENT", "env.EPOINT_PAYMENTS_ENABLED", "env.EPOINT_PRIVATE_KEY", "env.EPOINT_PUBLIC_KEY", "env.EPOINT_SPLIT_AMOUNT_MODE", "env.EPOINT_SPLIT_REQUEST_URL", "env.EPOINT_STATUS_URL"]);
});

// ------------------------------------------------------------------------------------------------ (b) attempt ids

test("(b) attempt order_id: payment id + marker, unique per try, found again from a callback, at most 250 characters", () => {
  const marker = splitAttemptMarker(NOW, "0a1b2c3d");
  assert.match(marker, /^[a-z0-9]+-0a1b2c3d$/);
  const orderId = splitAttemptOrderId("cmi7x2k4p0001abcd1234efgh", marker);
  assert.equal(orderId, `cmi7x2k4p0001abcd1234efgh.${marker}`);
  assert.ok(orderId.length <= 250);
  assert.deepEqual(parseSplitAttemptOrderId(orderId), { paymentId: "cmi7x2k4p0001abcd1234efgh", marker });
  assert.notEqual(splitAttemptOrderId("payA", splitAttemptMarker(NOW, "00000001")), splitAttemptOrderId("payA", splitAttemptMarker(NOW, "00000002")), "same millisecond, different try");
  assert.notEqual(splitAttemptOrderId("payA", splitAttemptMarker(NOW, "00000001")), splitAttemptOrderId("payA", splitAttemptMarker(NOW + 1, "00000001")));
  // The bare payment id of the older whole-order flow, and anything malformed, is not a split attempt.
  for (const other of ["cmi7x2k4p0001abcd1234efgh", "payA.", ".x-00000000", "payA.abc", "payA.abc-0000000g", "pay A.abc-00000000", "payA.abc-00000000.extra", "", null, 7, "x".repeat(260)]) assert.equal(parseSplitAttemptOrderId(other), null, String(other));
  for (const bad of [() => splitAttemptMarker(-1, "00000000"), () => splitAttemptMarker(NOW, "XYZ"), () => splitAttemptMarker(1.5, "00000000"), () => splitAttemptOrderId("pay-with-dash", marker), () => splitAttemptOrderId("", marker)]) assert.throws(bad, /EPOINT_ATTEMPT_INVALID/);
  // Claims: fresh for SPLIT_CLAIM_TTL_MS, then stale; an unreadable claim is stale; a transaction is not a claim.
  const claim = `claim:${marker}`;
  assert.equal(SPLIT_CLAIM_TTL_MS, 60_000);
  assert.deepEqual([isSplitClaim(claim), isSplitClaim("te000000001"), isSplitClaim(null)], [true, false, false]);
  assert.deepEqual([isLiveSplitClaim(claim, NOW), isLiveSplitClaim(claim, NOW + 59_999), isLiveSplitClaim(claim, NOW + 60_000)], [true, true, false]);
  assert.deepEqual([isLiveSplitClaim("claim:payA", NOW), isLiveSplitClaim("te000000001", NOW), isLiveSplitClaim(null, NOW)], [false, false, false]);
});

// ------------------------------------------------------------------------------------------------ (c) split-request

test("(c) split-request: exactly the documented fields, amount = BAGATI's part (sum mode), split_amount = seller share, existing signature", () => {
  const attemptOrderId = splitAttemptOrderId("payA", splitAttemptMarker(NOW, "0a1b2c3d"));
  const { data, signature } = buildEpointSplitPayload(config, { attemptOrderId, amount: "103.99", splitAmount: "93.59", splitUser: "i000000002", orderId: "order1", storeOrderId: "soA" });
  const payload = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
  // EPOINT-D: the return links also name the store order (&store=soA).
  assert.deepEqual(payload, {
    public_key: "i000000001", amount: "10.40", split_user: "i000000002", split_amount: "93.59", currency: "AZN", language: "az",
    // EPOINT-HARDEN-1 (G7): the description carries the short order number of the page and e-mails ("#" + last 8, upper case).
    order_id: attemptOrderId, description: "BAGATI #ORDER1",
    success_redirect_url: "https://shopbagati.com/orders/order1?payment=return&store=soA", error_redirect_url: "https://shopbagati.com/orders/order1?payment=return&store=soA",
  });
  // base64(raw sha1(private_key + data + private_key)), computed here without the library function.
  assert.equal(signature, createHash("sha1").update(`${TEST_PRIVATE}${data}${TEST_PRIVATE}`).digest("base64"));
  assert.equal(signature, epointSignature(TEST_PRIVATE, data));
  assert.doesNotMatch(data + JSON.stringify(payload), new RegExp(TEST_PRIVATE), "the private key never travels");
  assert.doesNotMatch(JSON.stringify(payload), /www\./);
  // Amounts are always two decimals; a numeric Epoint user ID is accepted as split_user.
  const whole = JSON.parse(Buffer.from(buildEpointSplitPayload(config, { attemptOrderId, amount: "500", splitAmount: "450.5", splitUser: "12345", orderId: "order1", storeOrderId: "soA" }).data, "base64").toString("utf8"));
  assert.deepEqual([whole.amount, whole.split_amount, whole.split_user], ["49.50", "450.50", "12345"]);
  // Refused before anything is signed: a share that is not below the amount, a bad amount, a bad seller ID, a bad order_id.
  for (const bad of [
    { attemptOrderId, amount: "100.00", splitAmount: "100.00", splitUser: "i000000002", orderId: "order1", storeOrderId: "soA" },
    { attemptOrderId, amount: "100.00", splitAmount: "0", splitUser: "i000000002", orderId: "order1", storeOrderId: "soA" },
    { attemptOrderId, amount: "100.001", splitAmount: "90.00", splitUser: "i000000002", orderId: "order1", storeOrderId: "soA" },
    { attemptOrderId, amount: "100.00", splitAmount: "90.00", splitUser: "I000000002", orderId: "order1", storeOrderId: "soA" },
    { attemptOrderId, amount: "100.00", splitAmount: "90.00", splitUser: " i000000002", orderId: "order1", storeOrderId: "soA" },
    { attemptOrderId: "payA", amount: "100.00", splitAmount: "90.00", splitUser: "i000000002", orderId: "order1", storeOrderId: "soA" },
    // EPOINT-D: ids that could change the return link are refused too.
    { attemptOrderId, amount: "100.00", splitAmount: "90.00", splitUser: "i000000002", orderId: "order1", storeOrderId: "so&x=1" },
    { attemptOrderId, amount: "100.00", splitAmount: "90.00", splitUser: "i000000002", orderId: "order/../x", storeOrderId: "soA" },
  ]) assert.throws(() => buildEpointSplitPayload(config, bad), /EPOINT_REQUEST_INVALID/, JSON.stringify(bad));
});

test("(c) the call goes to the configured split URL only; a non-success answer, a missing or plain-http bank link is an error", async () => {
  const input = { attemptOrderId: splitAttemptOrderId("payA", splitAttemptMarker(NOW, "0a1b2c3d")), amount: "103.99", splitAmount: "93.59", splitUser: "i000000002", orderId: "order1", storeOrderId: "soA" };
  const t = fakeTransport();
  assert.deepEqual(await requestEpointSplitPayment(config, input, t.run), { redirectUrl: "https://bank.example.test/pay/1", transaction: "te000000001", traceId: "trace-1" });
  assert.deepEqual(t.calls.map((call) => call.url), ["https://payments.example.test/split"]);
  for (const mode of ["error", "no-redirect", "http-redirect", "not-object", "no-transaction"] as const) {
    t.state.split = mode;
    await assert.rejects(() => requestEpointSplitPayment(config, input, t.run), /EPOINT_RESPONSE_INVALID/, mode);
  }
  t.state.split = "throw";
  await assert.rejects(() => requestEpointSplitPayment(config, input, t.run), /EPOINT_REQUEST_FAILED/);
});

// ------------------------------------------------------------------------------------------------ (d) start checks

function view(change: (v: { order: SplitStartView["order"]; storeOrder: SplitStartView["storeOrder"]; payment: SplitStartView["payments"][number] }) => void = () => undefined, extraPayments: SplitStartView["payments"] = []): SplitStartView {
  const parts = {
    order: { id: "order1", userId: "customer-1", status: "PENDING" },
    storeOrder: { id: "soA", status: "NEW", subtotal: "103.99" },
    payment: { id: "payA", status: "PENDING" as const, amount: "103.99", currency: "AZN", providerReference: null as string | null, sellerAmount: "93.59" as string | null, platformAmount: "10.40" as string | null, commissionRateSnapshot: "0.1000" as string | null, splitRefusal: null as string | null, splitUser: "i000000002" as string | null },
  };
  change(parts);
  return { order: parts.order, storeOrder: parts.storeOrder, payments: [parts.payment, ...extraPayments] };
}
const startCode = (v: SplitStartView | null, userId = "customer-1", now = NOW) => { const result = checkSplitPaymentStart(v, userId, now); return result.ok ? "READY" : result.code; };

test("(d) a clean store-order payment is ready: goods amount, seller share, the snapshotted seller ID", () => {
  const result = checkSplitPaymentStart(view(), "customer-1", NOW);
  assert.deepEqual(result, { ok: true, start: { paymentId: "payA", orderId: "order1", storeOrderId: "soA", amount: "103.99", splitAmount: "93.59", splitUser: "i000000002", expectedReference: null, restoreReference: null } });
  // An earlier accepted try does not block; a failed start would put its transaction back.
  const again = checkSplitPaymentStart(view((v) => { v.payment.providerReference = "te000000007"; }), "customer-1", NOW);
  assert.ok(again.ok && again.start.expectedReference === "te000000007" && again.start.restoreReference === "te000000007");
  // A stale claim may be taken over; nothing is restored from it.
  const stale = `claim:${splitAttemptMarker(NOW - 60_000, "0a1b2c3d")}`;
  const takeover = checkSplitPaymentStart(view((v) => { v.payment.providerReference = stale; }), "customer-1", NOW);
  assert.ok(takeover.ok && takeover.start.expectedReference === stale && takeover.start.restoreReference === null);
});

test("(d) every refusal has its own stable code, in the owner's order of checks", () => {
  const cases: Array<[string, SplitStartView | null, string?]> = [
    ["STORE_ORDER_NOT_FOUND", null],
    ["STORE_ORDER_NOT_FOUND", view(), "customer-2"],
    ["ORDER_CANCELLED", view((v) => { v.order.status = "CANCELLED"; })],
    ["STORE_ORDER_CANCELLED", view((v) => { v.storeOrder.status = "CANCELLED"; })],
    ["STORE_ORDER_RETURNED", view((v) => { v.storeOrder.status = "RETURNED"; })],
    ["ALREADY_PAID", view((v) => { v.payment.status = "PAID"; })],
    ["PAYMENT_NOT_FOUND", { ...view(), payments: [] }],
    ["PAYMENT_NOT_PENDING", view((v) => { v.payment.status = "FAILED"; })],
    ["PAYMENT_NOT_PENDING", view((v) => { v.payment.status = "REFUNDED"; })],
    ["NO_COMMISSION_RATE", view((v) => { v.payment.splitRefusal = "NO_COMMISSION_RATE"; v.payment.sellerAmount = v.payment.platformAmount = v.payment.commissionRateSnapshot = null; })],
    ["OVER_LIMIT", view((v) => { v.payment.splitRefusal = "OVER_LIMIT"; })],
    ["ZERO_PAYABLE", view((v) => { v.payment.splitRefusal = "ZERO_PAYABLE"; })],
    ["PLATFORM_SHARE_TOO_SMALL", view((v) => { v.payment.splitRefusal = "PLATFORM_SHARE_TOO_SMALL"; })],
    ["SPLIT_ERROR", view((v) => { v.payment.splitRefusal = "SPLIT_ERROR"; })],
    ["SPLIT_NOT_READY", view((v) => { v.payment.splitRefusal = "not a code!"; })],
    ["SPLIT_NOT_READY", view((v) => { v.payment.sellerAmount = null; })],
    ["SPLIT_NOT_READY", view((v) => { v.payment.platformAmount = null; })],
    ["SPLIT_NOT_READY", view((v) => { v.payment.commissionRateSnapshot = null; })],
    ["NO_SPLIT_USER", view((v) => { v.payment.splitUser = null; })],
    ["NO_SPLIT_USER", view((v) => { v.payment.splitUser = ""; })],
    ["INVALID_SPLIT_USER", view((v) => { v.payment.splitUser = "I000000002"; })],
    ["INVALID_SPLIT_USER", view((v) => { v.payment.splitUser = " i000000002"; })],
    ["INVALID_SPLIT_USER", view((v) => { v.payment.splitUser = "seller"; })],
    ["CURRENCY_INVALID", view((v) => { v.payment.currency = "USD"; })],
    ["AMOUNT_INVALID", view((v) => { v.payment.amount = "abc"; })],
    ["AMOUNT_INVALID", view((v) => { v.payment.amount = "0.00"; v.storeOrder.subtotal = "0.00"; })],
    ["AMOUNT_MISMATCH", view((v) => { v.storeOrder.subtotal = "107.99"; })],
    ["OVER_LIMIT", view((v) => { v.payment.amount = "1500.01"; v.storeOrder.subtotal = "1500.01"; v.payment.sellerAmount = "1350.01"; v.payment.platformAmount = "150.00"; })],
    ["SPLIT_MISMATCH", view((v) => { v.payment.sellerAmount = "93.60"; })],
    ["SPLIT_MISMATCH", view((v) => { v.payment.platformAmount = "10.41"; })],
    ["SPLIT_MISMATCH", view((v) => { v.payment.commissionRateSnapshot = "0.1500"; })],
    ["INVALID_RATE", view((v) => { v.payment.commissionRateSnapshot = "1.5"; })],
    ["ATTEMPT_IN_PROGRESS", view((v) => { v.payment.providerReference = `claim:${splitAttemptMarker(NOW - 1_000, "0a1b2c3d")}`; })],
  ];
  for (const [code, v, userId] of cases) assert.equal(startCode(v, userId), code, code);
  // Order of checks: ownership, cancelled, paid, pending, refusal, seller ID, amount / limit, split, claim.
  assert.equal(startCode(view((v) => { v.order.status = "CANCELLED"; v.payment.status = "PAID"; v.payment.splitUser = null; })), "ORDER_CANCELLED");
  assert.equal(startCode(view((v) => { v.payment.status = "PAID"; v.payment.splitRefusal = "OVER_LIMIT"; })), "ALREADY_PAID");
  assert.equal(startCode(view((v) => { v.payment.splitRefusal = "NO_COMMISSION_RATE"; v.payment.splitUser = null; })), "NO_COMMISSION_RATE");
  assert.equal(startCode(view((v) => { v.payment.splitUser = null; v.payment.amount = "1500.01"; v.storeOrder.subtotal = "1500.01"; })), "NO_SPLIT_USER");
  // A second (unexpected) PAID row of the same store order also means "already paid".
  assert.equal(startCode(view(undefined, [{ ...view().payments[0], id: "payA2", status: "PAID" }])), "ALREADY_PAID");
  // HTTP statuses of the codes (body = the code only).
  assert.deepEqual(["STORE_ORDER_NOT_FOUND", "PAYMENT_NOT_FOUND", "EPOINT_NOT_CONFIGURED", "EPOINT_REQUEST_FAILED", "ALREADY_PAID", "ATTEMPT_IN_PROGRESS", "STORE_ORDER_CANCELLED", "NO_SPLIT_USER", "NO_COMMISSION_RATE", "OVER_LIMIT", "SPLIT_MISMATCH"].map(splitStartHttpStatus), [404, 404, 503, 502, 409, 409, 409, 422, 422, 422, 422]);
});

test("(d) the 1500.00 boundary (EPOINT-LIMIT-1500, was 500.00): 1499.99 and 1500.00 start, 1500.01 is refused", () => {
  const at = (amount: string, seller: string, platform: string) => startCode(view((v) => { v.payment.amount = amount; v.storeOrder.subtotal = amount; v.payment.sellerAmount = seller; v.payment.platformAmount = platform; }));
  assert.equal(EPOINT_MAX_PAYMENT_AZN, "1500.00");
  assert.equal(at("1499.99", "1349.99", "150.00"), "READY");
  assert.equal(at("1500.00", "1350.00", "150.00"), "READY");
  assert.equal(at("1500.01", "1350.01", "150.00"), "OVER_LIMIT");
});

// ------------------------------------------------------------------------------------------------ (e) start

/** A start store over one mutable payment, with switches to make single steps fail. */
function startStore(initial: SplitStartView = view()) {
  const payment = { ...initial.payments[0] };
  const state = { finalizeLoses: false, releaseThrows: false, loadDelay: null as Promise<void> | null };
  const steps: string[] = [];
  const attempts: Array<{ attemptOrderId: string; transaction: string; traceId?: string }> = [];
  const store: SplitStartStore = {
    async loadForStart(storeOrderId) { steps.push("load"); if (state.loadDelay) await state.loadDelay; return storeOrderId === initial.storeOrder.id ? { ...initial, payments: [{ ...payment }] } : null; },
    async claim(_id, expected, claimReference) { if (payment.status !== "PENDING" || payment.providerReference !== expected) { steps.push("claim:lost"); return false; } payment.providerReference = claimReference; steps.push("claim"); return true; },
    async finalize(claimReference, attempt) {
      if (state.finalizeLoses) { payment.providerReference = "te_someone_else"; steps.push("finalize:lost"); return false; }
      if (payment.providerReference !== claimReference) { steps.push("finalize:lost"); return false; }
      payment.providerReference = attempt.transaction; attempts.push(attempt); steps.push("finalize"); return true;
    },
    async release(_id, claimReference, restore) { if (state.releaseThrows) { steps.push("release:throw"); throw new Error("db down"); } if (payment.providerReference !== claimReference) { steps.push("release:lost"); return false; } payment.providerReference = restore; steps.push("release"); return true; },
  };
  return { store, payment, state, steps, attempts };
}
function deps(s: ReturnType<typeof startStore>, t: ReturnType<typeof fakeTransport>, clock: { now: number } = { now: NOW }) {
  let counter = 0;
  const logs: Array<[string, Record<string, string | undefined>]> = [];
  return { deps: { config, store: s.store, transport: t.run, now: () => clock.now, random8: () => (++counter).toString(16).padStart(8, "0"), log: (event: string, fields: Record<string, string | undefined>) => { logs.push([event, fields]); } }, logs, clock };
}

test("(e) start: claim, one split-request, the transaction is stored, the customer gets the bank link", async () => {
  const s = startStore(), t = fakeTransport(), d = deps(s, t);
  const result = await startSplitPayment(d.deps, "customer-1", "soA");
  assert.deepEqual(result, { ok: true, redirectUrl: "https://bank.example.test/pay/1", transaction: "te000000001" });
  assert.deepEqual(s.steps, ["load", "claim", "finalize"], "no release after a successful start");
  assert.equal(s.payment.providerReference, "te000000001");
  assert.equal(t.calls.length, 1);
  const sent = t.calls[0].payload;
  assert.deepEqual([sent.amount, sent.split_amount, sent.split_user, sent.currency, sent.language, sent.public_key], ["10.40", "93.59", "i000000002", "AZN", "az", "i000000001"]);
  assert.deepEqual(parseSplitAttemptOrderId(sent.order_id)?.paymentId, "payA");
  assert.deepEqual(s.attempts, [{ paymentId: "payA", orderId: "order1", storeOrderId: "soA", attemptOrderId: sent.order_id, transaction: "te000000001", traceId: "trace-1", amountMode: "sum", sentAmount: "10.40", sentSplitAmount: "93.59" }]);
  assert.deepEqual(d.logs, [["epoint.split.initiate.accepted", { storeOrderId: "soA", traceId: "trace-1" }]], "only the trace id is logged");
});

test("(e) Epoint off: nothing is read, claimed or sent", async () => {
  const s = startStore(), t = fakeTransport(), d = deps(s, t);
  assert.deepEqual(await startSplitPayment({ ...d.deps, config: null }, "customer-1", "soA"), { ok: false, code: "EPOINT_NOT_CONFIGURED" });
  assert.deepEqual([s.steps, t.calls], [[], []]);
});

test("(e) a refusal sends nothing to Epoint and writes nothing", async () => {
  for (const [code, v] of [["NO_SPLIT_USER", view((x) => { x.payment.splitUser = null; })], ["NO_COMMISSION_RATE", view((x) => { x.payment.splitRefusal = "NO_COMMISSION_RATE"; })], ["STORE_ORDER_CANCELLED", view((x) => { x.storeOrder.status = "CANCELLED"; })]] as const) {
    const s = startStore(v), t = fakeTransport(), d = deps(s, t);
    assert.deepEqual(await startSplitPayment(d.deps, "customer-1", "soA"), { ok: false, code });
    assert.deepEqual([s.steps, t.calls.length, s.payment.providerReference], [["load"], 0, null], code);
  }
  const s = startStore(), t = fakeTransport(), d = deps(s, t);
  assert.deepEqual(await startSplitPayment(d.deps, "customer-2", "soA"), { ok: false, code: "STORE_ORDER_NOT_FOUND" });
  assert.deepEqual(await startSplitPayment(d.deps, "customer-1", "unknown"), { ok: false, code: "STORE_ORDER_NOT_FOUND" });
  assert.equal(t.calls.length, 0);
});

test("(e) a failed start never locks the payment: the claim is released and the retry works with a new order_id", async () => {
  for (const mode of ["throw", "error", "no-redirect", "http-redirect", "not-object", "no-transaction"] as const) {
    const s = startStore(), t = fakeTransport(), d = deps(s, t);
    t.state.split = mode;
    assert.deepEqual(await startSplitPayment(d.deps, "customer-1", "soA"), { ok: false, code: "EPOINT_REQUEST_FAILED" }, mode);
    assert.deepEqual(s.steps, ["load", "claim", "release"], mode);
    assert.equal(s.payment.providerReference, null, `${mode}: back to "never started"`);
    // Retry at once (same millisecond even): accepted, with a different order_id.
    t.state.split = "ok";
    const retry = await startSplitPayment(d.deps, "customer-1", "soA");
    assert.equal(retry.ok, true, mode);
    const ids = t.splitCalls().map((call) => call.payload.order_id);
    assert.equal(ids.length, 2, mode);
    assert.notEqual(ids[0], ids[1], `${mode}: a new order_id per try`);
    assert.equal(s.payment.providerReference, retry.ok ? retry.transaction : "");
  }
});

test("(e) a failed start puts an earlier try's transaction back (its late payment can still be settled)", async () => {
  const s = startStore(view((v) => { v.payment.providerReference = "te000000077"; })), t = fakeTransport(), d = deps(s, t);
  t.state.split = "throw";
  assert.deepEqual(await startSplitPayment(d.deps, "customer-1", "soA"), { ok: false, code: "EPOINT_REQUEST_FAILED" });
  assert.equal(s.payment.providerReference, "te000000077");
  // Epoint's error answer carries a trace id: it is logged, the message is not.
  t.state.split = "error";
  await startSplitPayment(d.deps, "customer-1", "soA");
  assert.deepEqual(d.logs.at(-1), ["epoint.split.initiate.failed", { code: "EPOINT_REQUEST_FAILED", storeOrderId: "soA", traceId: "trace-err" }]);
  assert.doesNotMatch(JSON.stringify(d.logs), /Duplicate order_id/);
});

test("(e) an abandoned started try does not block a new one; every try has its own order_id", async () => {
  const s = startStore(), t = fakeTransport(), d = deps(s, t);
  const first = await startSplitPayment(d.deps, "customer-1", "soA");
  d.clock.now += 5 * 60_000; // the customer closed the bank page and comes back five minutes later
  const second = await startSplitPayment(d.deps, "customer-1", "soA");
  const third = await startSplitPayment(d.deps, "customer-1", "soA");
  assert.deepEqual([first.ok, second.ok, third.ok], [true, true, true]);
  assert.equal(s.payment.providerReference, "te000000003", "the latest try");
  const ids = t.splitCalls().map((call) => String(call.payload.order_id));
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.every((id) => parseSplitAttemptOrderId(id)?.paymentId === "payA"));
  assert.deepEqual(s.attempts.map((attempt) => attempt.transaction), ["te000000001", "te000000002", "te000000003"]);
});

test("(e) claims: a running start blocks a second one, a crashed start's claim expires, a lost finalize is reported", async () => {
  // Two starts at the same moment: both read "never started", only one claim wins, Epoint is called once.
  const s = startStore(), t = fakeTransport(), d = deps(s, t);
  let open: () => void = () => undefined;
  s.state.loadDelay = new Promise<void>((resolveDelay) => { open = resolveDelay; });
  const both = Promise.all([startSplitPayment(d.deps, "customer-1", "soA"), startSplitPayment(d.deps, "customer-1", "soA")]);
  open();
  const results = await both;
  assert.deepEqual(results.map((r) => (r.ok ? "ok" : r.code)).sort(), ["ATTEMPT_IN_PROGRESS", "ok"]);
  assert.equal(t.splitCalls().length, 1);
  // A claim left by a process that died: refused while fresh, taken over after SPLIT_CLAIM_TTL_MS.
  const dead = `claim:${splitAttemptMarker(NOW, "deadbeef")}`;
  const s2 = startStore(view((v) => { v.payment.providerReference = dead; })), t2 = fakeTransport(), d2 = deps(s2, t2, { now: NOW + 30_000 });
  assert.deepEqual(await startSplitPayment(d2.deps, "customer-1", "soA"), { ok: false, code: "ATTEMPT_IN_PROGRESS" });
  assert.equal(t2.calls.length, 0);
  d2.clock.now = NOW + 60_000;
  assert.equal((await startSplitPayment(d2.deps, "customer-1", "soA")).ok, true);
  // The claim was taken over while Epoint answered: no redirect, and the other start's value is left alone.
  const s3 = startStore(), t3 = fakeTransport(), d3 = deps(s3, t3);
  s3.state.finalizeLoses = true;
  assert.deepEqual(await startSplitPayment(d3.deps, "customer-1", "soA"), { ok: false, code: "ATTEMPT_SUPERSEDED" });
  assert.deepEqual([s3.steps, s3.payment.providerReference], [["load", "claim", "finalize:lost", "release:lost"], "te_someone_else"]);
  // Even when the release itself fails the start answers normally; the claim then expires by itself.
  const s4 = startStore(), t4 = fakeTransport(), d4 = deps(s4, t4);
  t4.state.split = "throw"; s4.state.releaseThrows = true;
  assert.deepEqual(await startSplitPayment(d4.deps, "customer-1", "soA"), { ok: false, code: "EPOINT_REQUEST_FAILED" });
  assert.equal(isLiveSplitClaim(s4.payment.providerReference, NOW), true);
  s4.state.releaseThrows = false; t4.state.split = "ok"; d4.clock.now = NOW + 60_000;
  assert.equal((await startSplitPayment(d4.deps, "customer-1", "soA")).ok, true);
  // A payment id Epoint could not carry is refused before anything is claimed.
  const s5 = startStore(view((v) => { v.payment.id = "pay-with-dash"; })), t5 = fakeTransport(), d5 = deps(s5, t5);
  assert.deepEqual(await startSplitPayment(d5.deps, "customer-1", "soA"), { ok: false, code: "ATTEMPT_INVALID" });
  assert.deepEqual([s5.steps, t5.calls.length], [["load"], 0]);
});

// ------------------------------------------------------------------------------------------------ (f) settlement decisions

const settled = (change: Partial<SplitSettlementPayment> = {}): SplitSettlementPayment => ({ id: "payA", orderId: "order1", storeOrderId: "soA", status: "PENDING", amount: "103.99", currency: "AZN", providerReference: "te000000001", storeOrderStatus: "NEW", orderStatus: "PENDING", attemptMode: "sum", ...change });
const reported = (change: Partial<SplitResult> = {}): SplitResult => ({ paymentId: "payA", transaction: "te000000001", providerStatus: "success", amount: "103.99", currency: "AZN", operationCode: "100", traceId: "trace-9", ...change });

// EPOINT-SPLIT-AMOUNT-FIX-1 (owner decision 2026-12-15): the total or BAGATI's part, never the seller's share alone. All
// cases of the rule are in scripts/epoint-split-amount-fix-1.test.ts.
test("(f) the amount comparison is one named function (the total or BAGATI's part; not confirmed by Epoint)", () => {
  assert.equal(splitCallbackAmountMatches({ amount: "103.99", attemptMode: "sum" }, "103.99"), "full");
  assert.equal(splitCallbackAmountMatches({ amount: "500.00", attemptMode: "sum" }, "500"), "full");
  assert.equal(splitCallbackAmountMatches({ amount: "103.99", attemptMode: "sum" }, "10.40"), null, "without a stored seller share there is no known part");
  assert.equal(splitCallbackAmountMatches({ amount: "103.99", sellerAmount: "93.59", attemptMode: "sum" }, "10.40"), "primary");
  assert.equal(splitCallbackAmountMatches({ amount: "103.99", sellerAmount: "93.59", attemptMode: "sum" }, "93.59"), null);
  assert.equal(splitCallbackAmountMatches({ amount: "103.99", attemptMode: "sum" }, "104.00"), null);
  const source = read("lib/payments/epoint-split.ts");
  assert.equal(source.match(/export function splitCallbackAmountMatches\(/g)?.length, 1);
  assert.match(source, /NOT CONFIRMED by Epoint/);
  // Every amount decision of the settlement goes through it.
  const decide = source.slice(source.indexOf("export function decideSplitSettlement"), source.indexOf("/** Audit actions written"));
  assert.equal(decide.match(/splitCallbackAmountMatches\(payment, result\.amount\)/g)?.length, 2);
  assert.doesNotMatch(decide, /result\.amount\s*[!=]==/);
});

test("(f) status mapping: success, failed, error, returned, new, server_error; duplicates and downgrades", () => {
  const decide = (p: Partial<SplitSettlementPayment>, r: Partial<SplitResult>) => decideSplitSettlement(settled(p), reported(r));
  // EPOINT-D: a "set" decision also says which amount matched (here always the full amount).
  const PAID = { type: "set", status: "PAID", amountMatched: "full" };
  assert.deepEqual(decide({}, {}), PAID);
  assert.deepEqual(decide({ status: "PAID" }, {}), { type: "unchanged", status: "PAID" }, "a repeated success changes nothing");
  assert.deepEqual(decide({ status: "PAID" }, { transaction: "te000000002" }), { type: "unchanged", status: "PAID", note: "DUPLICATE_PAID" });
  assert.deepEqual(decide({ status: "REFUNDED" }, {}), { type: "reject", code: "DOWNGRADE" });
  // PAID only when the reported amount is the payment's amount.
  assert.deepEqual(decide({}, { amount: "93.59" }), { type: "reject", code: "AMOUNT" });
  assert.deepEqual(decide({}, { amount: "104.00" }), { type: "reject", code: "AMOUNT" });
  // A success of an OLDER try (the customer paid on a bank page left open) still pays the payment.
  assert.deepEqual(decide({ providerReference: "te000000005" }, { transaction: "te000000001" }), PAID);
  assert.deepEqual(decide({ providerReference: null }, {}), PAID);
  // A payment failed by a cancellation that is paid afterwards is recorded as PAID (and audited by the settlement).
  assert.deepEqual(decide({ status: "FAILED" }, {}), PAID);
  // Declined card / error: the TRY fails, the payment stays PENDING (owner decision); an older try's failure is ignored.
  for (const providerStatus of ["failed", "error"] as const) {
    assert.deepEqual(decide({}, { providerStatus }), { type: "attempt_failed" }, providerStatus);
    assert.deepEqual(decide({ providerReference: "te000000005" }, { providerStatus }), { type: "unchanged", status: "PENDING", note: "STALE_ATTEMPT" }, providerStatus);
    assert.deepEqual(decide({ providerReference: null }, { providerStatus }), { type: "unchanged", status: "PENDING", note: "STALE_ATTEMPT" }, providerStatus);
    assert.deepEqual(decide({ status: "PAID" }, { providerStatus }), { type: "reject", code: "DOWNGRADE" }, providerStatus);
    assert.deepEqual(decide({ status: "FAILED" }, { providerStatus }), { type: "unchanged", status: "FAILED" }, providerStatus);
    // The amount of a failed try does not matter.
    assert.deepEqual(decide({}, { providerStatus, amount: "1.00" }), { type: "attempt_failed" }, providerStatus);
  }
  for (const providerStatus of ["new", "server_error"] as const) assert.deepEqual(decide({}, { providerStatus }), { type: "unchanged", status: "PENDING" }, providerStatus);
  // returned: only the paid transaction, with the full amount.
  assert.deepEqual(decide({ status: "PAID" }, { providerStatus: "returned" }), { type: "set", status: "REFUNDED", amountMatched: "full" });
  assert.deepEqual(decide({ status: "REFUNDED" }, { providerStatus: "returned" }), { type: "unchanged", status: "REFUNDED" });
  assert.deepEqual(decide({}, { providerStatus: "returned" }), { type: "reject", code: "STATUS" });
  assert.deepEqual(decide({ status: "PAID" }, { providerStatus: "returned", transaction: "te000000002" }), { type: "reject", code: "STATUS" });
  assert.deepEqual(decide({ status: "PAID" }, { providerStatus: "returned", amount: "50.00" }), { type: "reject", code: "AMOUNT" });
  // Unknown payment, wrong currency, not a customer payment.
  assert.deepEqual(decideSplitSettlement(null, reported()), { type: "reject", code: "NOT_FOUND" });
  assert.deepEqual(decideSplitSettlement(settled({ id: "other" }), reported()), { type: "reject", code: "NOT_FOUND" });
  assert.deepEqual(decide({}, { currency: "USD" }), { type: "reject", code: "CURRENCY" });
  assert.deepEqual(decide({}, { operationCode: "001" }), { type: "reject", code: "OPERATION" });
  assert.deepEqual(decide({}, { providerStatus: "weird" as SplitResult["providerStatus"] }), { type: "reject", code: "STATUS" });
});

test("(f) settlement effects: one row, idempotent, mismatch / second charge / paid-after-cancel only leave an audit row", async () => {
  function locked(initial: SplitSettlementPayment | null) {
    const payment = initial ? { ...initial } : null;
    const done: string[] = [];
    const audits: Array<[string, string, string, Record<string, unknown>]> = [];
    const ops: SplitSettlementOps = {
      async setStatus(to, transaction) { payment!.status = to; payment!.providerReference = transaction; done.push(`set:${to}`); },
      async clearReference() { payment!.providerReference = null; done.push("clear"); },
      async audit(action, entity, metadata) { audits.push([action, entity.type, entity.id, metadata]); },
    };
    return { payment, done, audits, store: { withLockedPayment: async <T>(_id: string, _transaction: string, work: (p: SplitSettlementPayment | null, o: SplitSettlementOps) => Promise<T>) => work(payment ? { ...payment } : null, ops) } };
  }
  const log = () => undefined;
  // success -> PAID once; the same callback again changes nothing.
  const a = locked(settled());
  assert.deepEqual(await settleSplitResult(a.store, reported(), log), { type: "set", status: "PAID", amountMatched: "full" });
  assert.deepEqual(await settleSplitResult(a.store, reported(), log), { type: "unchanged", status: "PAID" });
  // EPOINT-D: becoming PAID writes one "paid" row saying which amount matched (no row for the repeat).
  assert.deepEqual([a.payment!.status, a.payment!.providerReference, a.done, a.audits.map((x) => [x[0], x[3].amountMatched])], ["PAID", "te000000001", ["set:PAID"], [["EPOINT_SPLIT_PAID", "full"]]]);
  // amount mismatch: never PAID, one audit row with both amounts.
  const b = locked(settled());
  assert.deepEqual(await settleSplitResult(b.store, reported({ amount: "93.59" }), log), { type: "reject", code: "AMOUNT" });
  assert.deepEqual([b.payment!.status, b.done], ["PENDING", []]);
  assert.deepEqual(b.audits, [["EPOINT_SPLIT_AMOUNT_MISMATCH", "Payment", "payA", { paymentId: "payA", storeOrderId: "soA", transaction: "te000000001", traceId: "trace-9", expectedAmount: "103.99", attemptMode: "sum", reportedAmount: "93.59", review: "manual" }]]);
  // a second successful charge of an already paid payment: unchanged, audited for a manual refund.
  const c = locked(settled({ status: "PAID" }));
  assert.deepEqual(await settleSplitResult(c.store, reported({ transaction: "te000000002" }), log), { type: "unchanged", status: "PAID", note: "DUPLICATE_PAID" });
  assert.deepEqual([c.payment!.providerReference, c.done, c.audits.map((x) => [x[0], x[3].paidTransaction, x[3].transaction, x[3].refund])], ["te000000001", [], [["EPOINT_SPLIT_DUPLICATE_PAID", "te000000001", "te000000002", "manual"]]]);
  // declined card: PENDING, reference cleared; EPOINT-D: plus one "attempt failed" row with codes only.
  const d = locked(settled());
  assert.deepEqual(await settleSplitResult(d.store, reported({ providerStatus: "failed" }), log), { type: "attempt_failed" });
  assert.deepEqual([d.payment!.status, d.payment!.providerReference, d.done, d.audits.map((x) => x[0])], ["PENDING", null, ["clear"], ["EPOINT_SPLIT_ATTEMPT_FAILED"]]);
  // paid after this store order (or the whole order) was cancelled: PAID + the existing audit action, refund manual.
  for (const change of [{ storeOrderStatus: "CANCELLED" }, { orderStatus: "CANCELLED", status: "FAILED" as const }]) {
    const e = locked(settled(change));
    assert.deepEqual(await settleSplitResult(e.store, reported(), log), { type: "set", status: "PAID", amountMatched: "full" });
    // EPOINT-D: the "paid" row comes first, then the existing cancellation row.
    assert.deepEqual(e.audits.map((x) => [x[0], x[1], x[2], x[3].cancelledStoreOrderIds, x[3].refund]), [["EPOINT_SPLIT_PAID", "Payment", "payA", undefined, undefined], ["PAYMENT_PAID_AFTER_CANCELLATION", "Order", "order1", ["soA"], "manual"]]);
  }
  // unknown payment: nothing at all.
  const f = locked(null);
  assert.deepEqual(await settleSplitResult(f.store, reported(), log), { type: "reject", code: "NOT_FOUND" });
  assert.deepEqual([f.done, f.audits], [[], []]);
  // EPOINT-D: + paid and attemptFailed.
  assert.deepEqual(SPLIT_AUDIT, { attemptStarted: "EPOINT_SPLIT_ATTEMPT_STARTED", amountMismatch: "EPOINT_SPLIT_AMOUNT_MISMATCH", duplicatePaid: "EPOINT_SPLIT_DUPLICATE_PAID", paidAfterCancellation: "PAYMENT_PAID_AFTER_CANCELLATION", paid: "EPOINT_SPLIT_PAID", attemptFailed: "EPOINT_SPLIT_ATTEMPT_FAILED" });
  // One status for the whole order (return page): PENDING while anything is pending.
  assert.deepEqual([splitOrderPaymentStatus([]), splitOrderPaymentStatus(["PAID", "PENDING"]), splitOrderPaymentStatus(["PAID", "PAID"]), splitOrderPaymentStatus(["PAID", "FAILED"]), splitOrderPaymentStatus(["FAILED", "FAILED"]), splitOrderPaymentStatus(["REFUNDED", "FAILED"])], ["PENDING", "PENDING", "PAID", "PAID", "FAILED", "REFUNDED"]);
});

// ------------------------------------------------------------------------------------------------ (g) the real functions over the fake database

test("(g) initiate for store A: one split-request, transaction + attempt record stored, store B untouched", async () => {
  const w = world(), t = fakeTransport();
  const { startStoreOrderEpointCheckout } = await checkout(w);
  const result = await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run));
  assert.deepEqual(result, { ok: true, redirectUrl: "https://bank.example.test/pay/1", transaction: "te000000001" });
  assert.deepEqual(t.calls.map((call) => call.url), ["https://payments.example.test/split"]);
  const sent = t.calls[0].payload;
  assert.deepEqual([sent.public_key, sent.amount, sent.split_user, sent.split_amount, sent.currency, sent.language, sent.description], ["i000000001", "10.40", "i000000002", "93.59", "AZN", "az", "BAGATI #ORDER1"]); // EPOINT-HARDEN-1 (G7): short order number
  // EPOINT-D: + &store=<store order id>.
  assert.equal(sent.success_redirect_url, "https://shopbagati.com/orders/order1?payment=return&store=soA");
  assert.equal(sent.error_redirect_url, "https://shopbagati.com/orders/order1?payment=return&store=soA");
  assert.equal(t.calls[0].signature, createHash("sha1").update(`${TEST_PRIVATE}${t.calls[0].data}${TEST_PRIVATE}`).digest("base64"));
  assert.deepEqual(row(w, "payA"), ["PENDING", "te000000001"]);
  assert.deepEqual([row(w, "payB"), row(w, "payLegacy")], [["PENDING", null], ["PENDING", null]]);
  assert.deepEqual(w.writes, ["updateMany:payA", "updateMany:payA", "audit:EPOINT_SPLIT_ATTEMPT_STARTED"], "claim, transaction, attempt record; no new Payment row");
  assert.deepEqual(w.audits, [{ actorId: null, action: "EPOINT_SPLIT_ATTEMPT_STARTED", entityType: "Payment", entityId: "payA", metadata: { orderId: "order1", storeOrderId: "soA", attemptOrderId: sent.order_id, transaction: "te000000001", amountMode: "sum", sentAmount: "10.40", sentSplitAmount: "93.59", traceId: "trace-1" } }]);
  // The seller ID comes from the payment's snapshot (the store row is never read at start time).
  assert.ok(w.reads.every((entry) => entry.startsWith("storeOrder:")));
  // Another customer, an unknown store order.
  assert.deepEqual(await quiet(() => startStoreOrderEpointCheckout("customer-2", "soA", t.run)), { ok: false, code: "STORE_ORDER_NOT_FOUND" });
  assert.deepEqual(await quiet(() => startStoreOrderEpointCheckout("customer-1", "soX", t.run)), { ok: false, code: "STORE_ORDER_NOT_FOUND" });
  assert.equal(t.calls.length, 1);
});

test("(g) a failed start over the database fake: reference back to NULL, retry accepted, no attempt record for the failure", async () => {
  const w = world(), t = fakeTransport();
  const { startStoreOrderEpointCheckout } = await checkout(w);
  t.state.split = "throw";
  assert.deepEqual(await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run)), { ok: false, code: "EPOINT_REQUEST_FAILED" });
  assert.deepEqual([row(w, "payA"), w.audits.length], [["PENDING", null], 0]);
  t.state.split = "ok";
  assert.equal((await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run))).ok, true);
  assert.deepEqual([row(w, "payA"), w.audits.length], [["PENDING", "te000000001"], 1]);
  const ids = t.splitCalls().map((call) => call.payload.order_id);
  assert.notEqual(ids[0], ids[1]);
});

test("(g) callback for store A: PAID once, a repeat is UNCHANGED, store B and the order's other rows are never touched", async () => {
  const w = world(), t = fakeTransport();
  const { startStoreOrderEpointCheckout, acceptEpointCallback } = await checkout(w);
  await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run));
  await quiet(() => startStoreOrderEpointCheckout("customer-1", "soB", t.run));
  const orderIdA = String(t.splitCalls()[0].payload.order_id);
  t.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100" });
  const callback = signedCallback({ order_id: orderIdA, status: "success", transaction: "te000000001", amount: "103.99", operation_code: "100", code: "000", rrn: "123456789012", card_mask: "411111******1111", trace_id: "trace-cb" });
  w.writes.length = 0;
  assert.deepEqual(await quiet(() => acceptEpointCallback(callback.data, callback.signature, t.run)), { ok: true, status: 200, code: "PAID" });
  assert.deepEqual(row(w, "payA"), ["PAID", "te000000001"]);
  assert.deepEqual(row(w, "payB"), ["PENDING", "te000000002"], "store B stays PENDING");
  assert.deepEqual(row(w, "payLegacy"), ["PENDING", null]);
  // EPOINT-D: + one "paid" audit row (which amount matched); still no other payment written.
  assert.deepEqual(w.writes, ["update:payA", "audit:EPOINT_SPLIT_PAID"]);
  // The same callback again (Epoint may repeat it): nothing changes.
  assert.deepEqual(await quiet(() => acceptEpointCallback(callback.data, callback.signature, t.run)), { ok: true, status: 200, code: "UNCHANGED" });
  assert.deepEqual(w.writes, ["update:payA", "audit:EPOINT_SPLIT_PAID"]);
  // The status is confirmed with get-status for that transaction, signed the same way.
  assert.ok(t.statusCalls().length === 2 && t.statusCalls().every((call) => call.payload.transaction === "te000000001" && call.payload.public_key === "i000000001"));
  // A paid store order cannot be started again.
  assert.deepEqual(await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run)), { ok: false, code: "ALREADY_PAID" });
  // Nothing of the card, the bank code or the rrn is stored or logged.
  assert.doesNotMatch(JSON.stringify([...w.payments.values()]) + JSON.stringify(w.audits), /411111|123456789012/);
});

test("(g) callback: bad signature, tampered data, unknown payment, amount mismatch, failed try", async () => {
  const w = world(), t = fakeTransport();
  const { startStoreOrderEpointCheckout, acceptEpointCallback } = await checkout(w);
  await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run));
  const orderIdA = String(t.splitCalls()[0].payload.order_id);
  const fields = { order_id: orderIdA, status: "success", transaction: "te000000001", amount: "103.99", operation_code: "100", trace_id: "trace-cb" };
  const good = signedCallback(fields);
  w.writes.length = 0; w.reads.length = 0;
  // Signature is checked BEFORE the data is decoded: a wrong one reads nothing and asks Epoint nothing.
  const before = t.calls.length;
  assert.deepEqual(await quiet(() => acceptEpointCallback(good.data, "AAAA" + good.signature.slice(4), t.run)), { ok: false, status: 400, code: "EPOINT_SIGNATURE_INVALID" });
  const tampered = encodeEpointData(JSON.stringify({ ...fields, amount: "1.00" }));
  assert.deepEqual(await quiet(() => acceptEpointCallback(tampered, good.signature, t.run)), { ok: false, status: 400, code: "EPOINT_SIGNATURE_INVALID" });
  assert.deepEqual([w.reads, w.writes, t.calls.length - before], [[], [], 0]);
  // EPOINT-D: the check moved into verifiedCallbackData (with the "+" fallback); only the verified string is decoded.
  assert.match(read("lib/payments/epoint-protocol.ts"), /const data = verifiedCallbackData\(config\.privateKey, rawData, signature\);\s*if \(data === null\) throw new Error\("EPOINT_SIGNATURE_INVALID"\);\s*let decoded: unknown;\s*try \{ decoded = decodeEpointData\(data\); \}/);
  // Unknown payment id inside a well-formed, correctly signed attempt id.
  t.statuses.set("te000000009", { status: "success", amount: "10.00", operation_code: "100" });
  const unknown = signedCallback({ ...fields, order_id: `ghost1.${splitAttemptMarker(NOW, "0a1b2c3d")}`, transaction: "te000000009", amount: "10.00" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(unknown.data, unknown.signature, t.run)), { ok: false, status: 404, code: "NOT_FOUND" });
  // Epoint reports an amount that is neither the full amount nor the seller's share: NOT paid, recorded for review,
  // 422 AMOUNT. (EPOINT-D: the seller's share 93.59 is now accepted, so this case uses 50.00; scripts/epoint-d.test.ts.)
  t.statuses.set("te000000001", { status: "success", amount: "50.00", operation_code: "100" });
  const share = signedCallback({ ...fields, amount: "50.00" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(share.data, share.signature, t.run)), { ok: false, status: 422, code: "AMOUNT" });
  assert.deepEqual(row(w, "payA"), ["PENDING", "te000000001"]);
  assert.deepEqual(w.audits.filter((a) => a.action === "EPOINT_SPLIT_AMOUNT_MISMATCH").map((a) => [a.entityId, a.metadata.expectedAmount, a.metadata.reportedAmount]), [["payA", "103.99", "50.00"]]);
  // Callback and get-status disagree about the amount: the existing 422 AMOUNT, nothing changes.
  assert.deepEqual(await quiet(() => acceptEpointCallback(good.data, good.signature, t.run)), { ok: false, status: 422, code: "AMOUNT" });
  // get-status unreachable: 503, nothing changes (Epoint will call again).
  t.statuses.delete("te000000001");
  assert.deepEqual(await quiet(() => acceptEpointCallback(good.data, good.signature, t.run)), { ok: false, status: 503, code: "EPOINT_STATUS_UNCONFIRMED" });
  assert.deepEqual(row(w, "payA"), ["PENDING", "te000000001"]);
  // Declined card: the try fails, the payment stays PENDING with no reference, and a new try starts at once.
  t.statuses.set("te000000001", { status: "failed", amount: "103.99", operation_code: "100" });
  const declined = signedCallback({ ...fields, status: "failed", code: "116" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(declined.data, declined.signature, t.run)), { ok: true, status: 200, code: "ATTEMPT_FAILED" });
  assert.deepEqual(row(w, "payA"), ["PENDING", null]);
  const retry = await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run));
  assert.equal(retry.ok, true);
  assert.deepEqual(row(w, "payA"), ["PENDING", "te000000002"]);
  // The late "failed" of the first try arrives again: ignored, the new try is not disturbed.
  assert.deepEqual(await quiet(() => acceptEpointCallback(declined.data, declined.signature, t.run)), { ok: true, status: 200, code: "UNCHANGED" });
  assert.deepEqual(row(w, "payA"), ["PENDING", "te000000002"]);
  assert.deepEqual(row(w, "payB"), ["PENDING", null], "store B was never touched by any of this");
});

test("(g) a bare payment id (older flow) never settles a per-store payment; an older whole-order payment still settles", async () => {
  const w = world(), t = fakeTransport();
  const { acceptEpointCallback } = await checkout(w);
  t.statuses.set("te000000050", { status: "success", amount: "103.99", operation_code: "100" });
  const bare = signedCallback({ order_id: "payA", status: "success", transaction: "te000000050", amount: "103.99", operation_code: "100" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(bare.data, bare.signature, t.run)), { ok: false, status: 404, code: "NOT_FOUND" });
  assert.deepEqual(row(w, "payA"), ["PENDING", null]);
  t.statuses.set("te000000051", { status: "success", amount: "104.00", operation_code: "100" });
  const legacy = signedCallback({ order_id: "payLegacy", status: "success", transaction: "te000000051", amount: "104.00", operation_code: "100" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(legacy.data, legacy.signature, t.run)), { ok: true, status: 200, code: "PAID" });
  assert.deepEqual([row(w, "payLegacy"), row(w, "payA"), row(w, "payB")], [["PAID", "te000000051"], ["PENDING", null], ["PENDING", null]]);
  // A split attempt id that points at a whole-order payment is not found either (the split store never sees it).
  t.statuses.set("te000000052", { status: "success", amount: "104.00", operation_code: "100" });
  const crossed = signedCallback({ order_id: `payLegacy.${splitAttemptMarker(NOW, "0a1b2c3d")}`, status: "success", transaction: "te000000052", amount: "104.00", operation_code: "100" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(crossed.data, crossed.signature, t.run)), { ok: false, status: 404, code: "NOT_FOUND" });
});

test("(g) reconcile (\"check my payment\"): each started store payment is asked on its own; one unreachable answer stops nothing", async () => {
  const w = world(), t = fakeTransport();
  const { startStoreOrderEpointCheckout, reconcileOwnedOrder } = await checkout(w);
  // Nothing started yet: stored status, Epoint is not asked.
  assert.deepEqual(await quiet(() => reconcileOwnedOrder("customer-1", "order1", t.run)), { ok: true, status: "PENDING" });
  assert.equal(t.calls.length, 0);
  await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run));
  await quiet(() => startStoreOrderEpointCheckout("customer-1", "soB", t.run));
  // A paid, B unreachable: A becomes PAID, B stays PENDING, the order answer is PENDING.
  t.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100" });
  assert.deepEqual(await quiet(() => reconcileOwnedOrder("customer-1", "order1", t.run)), { ok: true, status: "PENDING" });
  assert.deepEqual([row(w, "payA"), row(w, "payB")], [["PAID", "te000000001"], ["PENDING", "te000000002"]]);
  // Only store A asked for: its own status.
  assert.deepEqual(await quiet(() => reconcileOwnedOrder("customer-1", "order1", t.run, "soA")), { ok: true, status: "PAID" });
  assert.deepEqual(await quiet(() => reconcileOwnedOrder("customer-1", "order1", t.run, "soX")), { ok: false, code: "STORE_ORDER_NOT_FOUND" });
  // B paid as well: the whole order answers PAID. A paid payment is not asked about again.
  const before = t.statusCalls().length;
  t.statuses.set("te000000002", { status: "success", amount: "80.00", operation_code: "100" });
  assert.deepEqual(await quiet(() => reconcileOwnedOrder("customer-1", "order1", t.run)), { ok: true, status: "PAID" });
  assert.deepEqual(t.statusCalls().slice(before).map((call) => call.payload.transaction), ["te000000002"]);
  assert.deepEqual(await quiet(() => reconcileOwnedOrder("customer-2", "order1", t.run)), { ok: false, code: "ORDER_NOT_FOUND" });
  // A claim in progress is not a transaction: never sent to get-status.
  const w2 = world(), t2 = fakeTransport();
  const again = await checkout(w2);
  w2.payments.get("payA")!.providerReference = `claim:${splitAttemptMarker(NOW, "0a1b2c3d")}`;
  assert.deepEqual(await quiet(() => again.reconcileOwnedOrder("customer-1", "order1", t2.run)), { ok: true, status: "PENDING" });
  assert.equal(t2.calls.length, 0);
});

test("(g) the whole-order initiate still refuses an order paid per store (the pay buttons per store come in task C2)", async () => {
  const w = world(), t = fakeTransport();
  const { startEpointCheckout } = await checkout(w);
  assert.deepEqual(await quiet(() => startEpointCheckout("customer-1", "order1", t.run)), { ok: false, code: "STORE_ORDER_PAYMENT_UNSUPPORTED" });
  assert.deepEqual([t.calls.length, w.writes], [0, []]);
});

// ------------------------------------------------------------------------------------------------ (h) Epoint off

test("(h) Epoint off (the live state): initiate, callback and reconcile behave exactly as before; nothing is asked or written", async () => {
  const w = world(), t = fakeTransport();
  const { startStoreOrderEpointCheckout, startEpointCheckout, acceptEpointCallback, reconcileOwnedOrder } = await checkout(w, false);
  assert.equal(readEpointConfig(), null);
  assert.deepEqual(await quiet(() => startStoreOrderEpointCheckout("customer-1", "soA", t.run)), { ok: false, code: "EPOINT_NOT_CONFIGURED" });
  assert.deepEqual(await quiet(() => startEpointCheckout("customer-1", "order1", t.run)), { ok: false, code: "EPOINT_NOT_CONFIGURED" });
  const callback = signedCallback({ order_id: `payA.${splitAttemptMarker(NOW, "0a1b2c3d")}`, status: "success", transaction: "te000000001", amount: "103.99" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(callback.data, callback.signature, t.run)), { ok: false, status: 503, code: "EPOINT_NOT_CONFIGURED" });
  // Reconcile: the stored status of the newest payment row, as before EPOINT-B3 (even with a reference on a row).
  w.payments.get("payB")!.providerReference = "te000000002";
  assert.deepEqual(await quiet(() => reconcileOwnedOrder("customer-1", "order1", t.run)), { ok: true, status: "PENDING" });
  w.payments.get("payB")!.status = "FAILED";
  assert.deepEqual(await quiet(() => reconcileOwnedOrder("customer-1", "order1", t.run)), { ok: true, status: "FAILED" }, "the newest row's status, not an aggregate");
  assert.deepEqual([t.calls.length, w.writes, w.audits], [0, [], []]);
  // The limit of cart and checkout does not exist while Epoint is off.
  assert.equal(activeStoreGoodsLimit(Boolean(readEpointConfig())), null);
  assert.equal(isOverStoreGoodsLimit("9999.00", null), false);
  assert.equal(isOverStoreGoodsLimitCents(999_900, null), false);
  epointOn();
});

// ------------------------------------------------------------------------------------------- (i) the 1500 limit of cart and checkout

test("(i) limit helper: active only with Epoint on; 1500.00 allowed, 1500.01 refused; the approved sentence exactly", () => {
  assert.equal(activeStoreGoodsLimit(false), null);
  assert.equal(activeStoreGoodsLimit(true), "1500.00");
  assert.deepEqual(["1499.99", "1500.00", "1500", "1500.01", "2000.00"].map((goods) => isOverStoreGoodsLimit(goods, "1500.00")), [false, false, false, true, true]);
  assert.deepEqual([149_999, 150_000, 150_001].map((cents) => isOverStoreGoodsLimitCents(cents, "1500.00")), [false, false, true]);
  assert.equal(isOverStoreGoodsLimit(new Prisma.Decimal("1500.01").toFixed(2), "1500.00"), true);
  // Unreadable amounts are never "over" (the order's own price checks handle them).
  assert.deepEqual([isOverStoreGoodsLimit("abc", "1500.00"), isOverStoreGoodsLimit("0.00", "1500.00"), isOverStoreGoodsLimitCents(Number.NaN, "1500.00"), isOverStoreGoodsLimitCents(160_000, "abc")], [false, false, false, false]);
  assert.equal(STORE_GOODS_LIMIT_CODE, "STORE_ORDER_OVER_LIMIT");
  assert.equal(storeGoodsLimitMessage(), "Bir mağazadan sifarişin məbləği 1500 ₼-dən çox ola bilməz. Məhsulların sayını azaldın.");
  assert.equal(storeGoodsLimitMessage("1500.00"), storeGoodsLimitMessage());
  assert.deepEqual([storeGoodsLimitNumber("1500.00"), storeGoodsLimitNumber("500.00"), storeGoodsLimitNumber("499.50")], ["1500", "500", "499.50"]);
  // The symbol is the site's own (lib/price.ts), never written a second time.
  const source = read("lib/payments/store-goods-limit.ts");
  assert.match(source, /import \{ PRICE_SYMBOL \} from "@\/lib\/price";/);
  assert.equal(source.match(/Bir mağazadan sifarişin məbləği/g)?.length, 1);
  assert.doesNotMatch(source, /process\.env|prisma|next\/|"use client"/, "pure and browser-safe");
});

test("(i) POST /api/orders: the check exists only behind the Epoint switch, before any stock lock, with the code and the sentence", () => {
  const route = read("app/api/orders/route.ts");
  assert.match(route, /const goodsLimit=activeStoreGoodsLimit\(Boolean\(readEpointConfig\(\)\)\);\n\s*if\(goodsLimit\)\{[^\n]*isOverStoreGoodsLimit\(goods\.toFixed\(2\),goodsLimit\)\)\)throw new Error\(STORE_GOODS_LIMIT_CODE\);\}/);
  assert.equal(route.match(/STORE_GOODS_LIMIT_CODE/g)?.length, 3, "import, throw, message map");
  assert.equal(route.match(/readEpointConfig\(/g)?.length, 1);
  const at = (text: string) => { const index = route.indexOf(text); assert.ok(index >= 0, text); return index; };
  assert.ok(at("const normalized=items.map(") < at("const goodsLimit=") && at("const goodsLimit=") < at('FROM "Inventory" WHERE "id" = $1 FOR UPDATE'), "goods are known, no stock row is locked yet");
  // Goods only: the sum is the line totals of the store, never delivery.
  assert.match(route, /goodsByStore\.set\(storeId,\(goodsByStore\.get\(storeId\)\?\?new Prisma\.Decimal\(0\)\)\.add\(line\.lineTotal\)\)/);
  assert.match(route, /\[STORE_GOODS_LIMIT_CODE\]:storeGoodsLimitMessage\(\),/);
  // The code is a known code (sent to the browser as is) and answers 409 like the other cart problems.
  assert.equal(publicOrderErrorCode(STORE_GOODS_LIMIT_CODE, { [STORE_GOODS_LIMIT_CODE]: storeGoodsLimitMessage() }), "STORE_ORDER_OVER_LIMIT");
  assert.match(route, /code in messages\?409:500/);
  // No store is refused for a missing Epoint ID or commission rate: only the online start refuses those.
  assert.doesNotMatch(route, /NO_SPLIT_USER|NO_COMMISSION_RATE|parseEpointSplitUser/);
});

test("(i) cart and checkout pages: the sentence at the store group, only when the server sent a limit; nothing else is new", () => {
  const api = read("app/api/cart/route.ts");
  assert.match(api, /const storeGoodsLimit = activeStoreGoodsLimit\(Boolean\(readEpointConfig\(\)\)\);\n\s*return NextResponse\.json\(\{ \.\.\.\(storeGoodsLimit \? \{ storeGoodsLimit \} : \{\}\), cart: \{/);
  const cart = read("components/cart-page-client.tsx");
  assert.match(cart, /setGoodsLimit\(typeof data\.storeGoodsLimit === "string" \? data\.storeGoodsLimit : null\);/);
  assert.match(cart, /\{goodsLimit && isOverStoreGoodsLimitCents\(group\.goodsCents, goodsLimit\) && <p data-cart-store-over-limit="" role="alert" className="[^"]*">\{storeGoodsLimitMessage\(goodsLimit\)\}<\/p>\}/);
  assert.match(cart, /const canCheckout = itemsOrderable && !overLimit;/);
  // The existing stock sentence keeps its own condition (it is not shown for the limit).
  assert.match(cart, /\{!itemsOrderable && <p role="alert" className="mt-2 text-xs font-medium text-danger">Mövcud olmayan/);
  const page = read("app/(customer)/checkout/page.tsx");
  assert.match(page, /const goodsLimit=activeStoreGoodsLimit\(Boolean\(readEpointConfig\(\)\)\);/);
  assert.match(page, /overGoodsLimit:isOverStoreGoodsLimit\(group\.subtotal\.toFixed\(2\),goodsLimit\)/);
  assert.match(page, /goodsLimit=\{goodsLimit\}/);
  const form = read("components/checkout-form.tsx");
  assert.match(form, /\{goodsLimit&&store\.overGoodsLimit&&<p data-checkout-store-over-limit="" role="alert" className="[^"]*">\{storeGoodsLimitMessage\(goodsLimit\)\}<\/p>\}/);
  assert.match(form, /const overGoodsLimit=Boolean\(goodsLimit\)&&stores\.some\(store=>store\.overGoodsLimit\);/);
  assert.match(form, /disabled=\{busy\|\|!stores\.length\|\|!selected\|\|hasUnavailable\|\|overGoodsLimit\|\|deliveryUnconfirmed\}/);
  // The sentence is written once in the whole tree (lib), and the pages add no literal text of their own for it.
  for (const [name, source] of [["cart", cart], ["form", form], ["page", page], ["api", api]] as const) assert.doesNotMatch(source, /500 ₼|çox ola bilməz|sayını azaldın/, name);
  assert.equal(cart.match(/storeGoodsLimitMessage\(/g)?.length, 1);
  assert.equal(form.match(/storeGoodsLimitMessage\(/g)?.length, 1);
});

// ------------------------------------------------------------------------------------------------ (j) snapshot, schema, migration

test("(j) the payment row keeps the store's Epoint ID of order time; a missing or malformed one is NULL and never refuses the order", () => {
  assert.deepEqual(["i000000002", " i000000002 ", "12345", "", null, undefined, "I000000002", "seller", 7, {}].map(splitUserSnapshot), ["i000000002", "i000000002", "12345", null, null, null, null, null, null, null]);
  const rows = storeOrderPaymentRows("order1", [
    { id: "soA", storeId: "storeA", subtotal: D("103.99"), commissionRateSnapshot: D("0.1000") },
    { id: "soB", storeId: "storeB", subtotal: D("80.00"), commissionRateSnapshot: D("0.1000") },
    { id: "soC", storeId: "storeC", subtotal: D("600.00"), commissionRateSnapshot: null },
    { id: "soD", subtotal: D("10.00"), commissionRateSnapshot: D("0.1000") },
  ], new Date(NOW), new Map<string, unknown>([["storeA", "i000000002"], ["storeB", null], ["storeC", "bad id"], ["storeD", "i000000009"]]));
  assert.deepEqual(rows.map((r) => [r.storeOrderId, r.splitUser, r.splitRefusal, r.sellerAmount]), [["soA", "i000000002", null, "93.59"], ["soB", null, null, "72.00"], ["soC", null, "NO_COMMISSION_RATE", null], ["soD", null, null, "9.00"]]);
  // Without the map (older callers) every row simply has no seller ID; nothing else about the row changes.
  const plain = storeOrderPaymentRows("order1", [{ id: "soA", storeId: "storeA", subtotal: D("103.99"), commissionRateSnapshot: D("0.1000") }], new Date(NOW));
  assert.deepEqual(Object.keys(plain[0]).sort(), ["amount", "commissionRateSnapshot", "createdAt", "currency", "orderId", "platformAmount", "sellerAmount", "splitRefusal", "splitUser", "status", "storeOrderId"]);
  assert.equal(plain[0].splitUser, null);
  // The order route reads the store's ID in the cart query and hands the map to the row builder, inside the transaction.
  const route = read("app/api/orders/route.ts");
  assert.match(route, /store:\{select:\{id:true,name:true,freeDeliveryThreshold:true,epointSplitUser:true,vendor:/);
  assert.match(route, /const splitUsers=new Map<string,unknown>\(storeOrders\.map\(group=>\[group\.storeId,group\.lines\[0\]\.item\.product\.store\.epointSplitUser\]\)\);/);
  assert.match(route, /await tx\.payment\.createMany\(\{data:storeOrderPaymentRows\(created\.id,created\.storeOrders,orderCreatedAt,splitUsers\)\}\);/);
  // The ID never goes back to the browser: the response is still the order id only.
  assert.match(route, /return NextResponse\.json\(orderCreateResponse\(order as SellerOrderEmailOrder\),\{status:201\}\);/);
});

test("(j) schema: one optional column on Payment, nothing else", () => {
  const schema = read("prisma/schema.prisma");
  const payment = schema.slice(schema.indexOf("model Payment {"), schema.indexOf("model Delivery {"));
  assert.match(payment, /\n {2}splitUser +String\? +@db\.VarChar\(32\)\n/);
  assert.match(payment, /\n {2}splitRefusal +String\? +@db\.VarChar\(40\)\n/);
  // EPOINT-F adds exactly one index after these two (Payment(status, createdAt), owner-approved migration); B3 added none.
  assert.match(payment, /@@index\(\[orderId, status\]\)\n {2}@@index\(\[storeOrderId, status\]\)\n(?: {2}\/\/\/ EPOINT-F: [^\n]*\n {2}@@index\(\[status, createdAt\]\)\n)?\}/, "no new index from B3");
  assert.equal(payment.match(/^ {2}\w+ +\w+/gm)?.length, 16, "15 fields + relations before, one more now");
  // Same length as the store's field it is copied from.
  assert.match(schema, /\n {2}epointSplitUser +String\? +@db\.VarChar\(32\)\n/);
});

test("(j) migration: one additive nullable column, idempotent, LF, sha256, sorts right after SELLER-APPLY-1; rollback drops only that column", () => {
  const raw = readFileSync(join(root, MIGRATION));
  const sql = raw.toString("utf8");
  assert.ok(!sql.includes("\r"), "LF line endings");
  const body = sql.replace(/^--.*$/gm, "").trim();
  assert.equal(body, 'ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "splitUser" VARCHAR(32);');
  assert.equal(createHash("sha256").update(raw).digest("hex"), "a76482b4a190822f21d576526ae0cc01ba4b9d2e4207f67c1c9ad9e1a91986e6");
  const folders = readdirSync(join(root, "prisma/migrations")).filter((name) => /^\d{14}_/.test(name)).sort();
  // Right after the previous migration (not "the last one": later tasks add migrations after it).
  const index = folders.indexOf("20261201150000_payment_split_user");
  assert.equal(folders[index - 1], "20261201090000_vendor_application_business");
  try {
    const attr = execFileSync("git", ["check-attr", "eol", "--", MIGRATION], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    assert.match(attr, /eol: lf/);
  } catch (error) { if (error instanceof assert.AssertionError) throw error; }
});

// ------------------------------------------------------------------------------------------------ (k) routes, logs, scope

test("(k) initiate route: {storeOrderId} answers codes only; the whole-order branch and its texts are unchanged", () => {
  const route = read("app/api/payments/epoint/initiate/route.ts");
  assert.match(route, /const storeOrderSchema = z\.object\(\{ storeOrderId: z\.string\(\)\.min\(1\)\.max\(80\) \}\)\.strict\(\);/);
  assert.match(route, /if \(!started\.ok\) return NextResponse\.json\(\{ code: started\.code \}, \{ status: splitStartHttpStatus\(started\.code\), headers: NO_STORE \}\);/);
  assert.match(route, /return NextResponse\.json\(\{ redirectUrl: started\.redirectUrl \}, \{ headers: NO_STORE \}\);/);
  // Signed-in CUSTOMER and the rate limit come before either branch.
  const at = (text: string) => { const index = route.indexOf(text); assert.ok(index >= 0, text); return index; };
  assert.ok(at('requireRole("CUSTOMER")') < at("consumePaymentRateLimit(") && at("consumePaymentRateLimit(") < at("storeOrderSchema.safeParse(raw)") && at("storeOrderSchema.safeParse(raw)") < at("schema.safeParse(raw)"));
  // Every text in the route existed before this task. (EPOINT-D removed the whole-order branch and its two texts.)
  assert.deepEqual([...route.matchAll(/error: (?:result\.code === "ORDER_CANCELLED" \? )?"([^"]+)"(?: : "([^"]+)")?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean),
    ["Authentication required", "Çox sayda cəhd", "Invalid JSON", "Sifariş identifikatoru yanlışdır"]);
  assert.deepEqual([...route.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]), ["POST"], "a route file exports only its handler");
  const reconcile = read("app/api/payments/epoint/reconcile/route.ts");
  assert.match(reconcile, /storeOrderId: z\.string\(\)\.min\(1\)\.max\(80\)\.optional\(\)/);
  assert.match(reconcile, /reconcileOwnedOrder\(user\.id, parsed\.data\.orderId, undefined, parsed\.data\.storeOrderId\)/);
  // The callback route itself is untouched (same limits, same body cap, same handler).
  assert.match(read("app/api/payments/epoint/callback/route.ts"), /const result = await acceptEpointCallback\(data, signature\);/);
});

test("(k) logs and stored rows: trace ids only; never the key, the request data, a signature, the seller ID or a card detail", () => {
  assert.ok(logged.length > 20, "the flows above did log");
  const all = logged.join("\n");
  assert.doesNotMatch(all, new RegExp(TEST_PRIVATE));
  assert.doesNotMatch(all, /i000000002|i000000003|411111|"data"|signature|redirect|bank\.example/i);
  for (const line of logged) {
    const entry = JSON.parse(line) as Record<string, string>;
    assert.match(entry.event, /^epoint\./, line);
    for (const key of Object.keys(entry)) assert.ok(["event", "code", "orderId", "storeOrderId", "traceId"].includes(key), `${key} in ${line}`);
  }
  // The new modules never print by themselves and never read the environment (the configuration is passed in).
  for (const file of ["lib/payments/epoint-split.ts", "lib/payments/epoint-split-store.ts", "lib/payments/store-goods-limit.ts"]) {
    assert.doesNotMatch(read(file), /console\.|process\.env/, file);
  }
  assert.doesNotMatch(read("lib/payments/epoint-split.ts"), /from "@prisma\/client"|from "@\/lib\/prisma"|from "@\/lib\/payments\/epoint-split-store"/, "the core has no database");
  // The attempt record holds ids, the trace id and (EPOINT-SPLIT-AMOUNT-FIX-1) how it was sent: the mode and the two amounts.
  assert.match(read("lib/payments/epoint-split-store.ts"), /metadata: \{ orderId: attempt\.orderId, storeOrderId: attempt\.storeOrderId, attemptOrderId: attempt\.attemptOrderId, transaction: attempt\.transaction\.slice\(0, 120\), amountMode: attempt\.amountMode, sentAmount: attempt\.sentAmount, sentSplitAmount: attempt\.sentSplitAmount, \.\.\.\(attempt\.method \? \{ method: attempt\.method \} : \{\}\), \.\.\.\(attempt\.traceId \? \{ traceId: attempt\.traceId\.slice\(0, 80\) \} : \{\}\) \}/);
  // The split store only ever writes rows that belong to a store order.
  const store = read("lib/payments/epoint-split-store.ts");
  assert.equal(store.match(/payment\.updateMany\(\{ where: \{ id: \w+(?:\.\w+)?, storeOrderId: \{ not: null \}, status: "PENDING", providerReference: /g)?.length, 3);
  assert.match(store, /if \(!row \|\| !row\.storeOrderId \|\| !row\.storeOrder\) return null;/);
  assert.doesNotMatch(store, /payment\.create|payment\.delete|storeOrder\.update|order\.update/);
});

test("(k) no test reached the network, and no real Epoint address is contacted by the code under test", () => {
  assert.equal(fetchCalls, 0);
  // The only place a real Epoint address exists is the documented default of the split URL.
  for (const file of ["lib/payments/epoint-split.ts", "lib/payments/epoint-split-store.ts", "lib/payments/epoint-checkout.ts", "lib/payments/store-goods-limit.ts", "app/api/payments/epoint/initiate/route.ts"]) assert.doesNotMatch(read(file), /epoint\.az/, file);
  assert.equal(read("lib/payments/epoint-config.ts").match(/epoint\.az/g)?.length, 1);
});

test("(k) scope: EPOINT-B3 commits change only the listed files (no order-level reader, no seller/admin page, no legal file)", (t) => {
  let commits: string[];
  try {
    commits = execFileSync("git", ["log", "--format=%H", "--grep=^EPOINT-B3", "7a60da6..HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch { t.skip("no git history here"); return; }
  if (commits.length === 0) { t.skip("EPOINT-B3 not committed yet"); return; }
  const allowed = new Set([
    "lib/payments/epoint-config.ts", "lib/payments/epoint-split.ts", "lib/payments/epoint-split-store.ts", "lib/payments/epoint-checkout.ts",
    "lib/payments/store-order-payments.ts", "lib/payments/store-goods-limit.ts",
    "app/api/payments/epoint/initiate/route.ts", "app/api/payments/epoint/reconcile/route.ts", "app/api/orders/route.ts", "app/api/cart/route.ts",
    "app/(customer)/checkout/page.tsx", "components/checkout-form.tsx", "components/cart-page-client.tsx",
    "prisma/schema.prisma", MIGRATION, "package.json",
  ]);
  const changed = new Set(commits.flatMap((sha) => execFileSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", sha], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean)));
  for (const file of changed) assert.ok(allowed.has(file) || /^scripts\/[\w.-]+\.test\.ts$/.test(file), `unexpected file ${file}`);
  for (const file of ["lib/payments/provider.ts", "lib/payments/epoint-protocol.ts", "lib/payments/epoint-signature.ts", "lib/payments/epoint-settlement.ts", "lib/payments/split-math.ts", "app/api/payments/epoint/callback/route.ts", "lib/order-fulfillment.ts", "lib/order-cancellation.ts", "lib/order-expiry.ts", "app/(customer)/orders/[orderId]/page.tsx"]) assert.equal(changed.has(file), false, `${file} must stay untouched`);
});
