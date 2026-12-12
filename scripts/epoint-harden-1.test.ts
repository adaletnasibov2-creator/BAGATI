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
import { settleSplitResult, SPLIT_AUDIT, splitAttemptMarker, splitAttemptOrderId, type SplitResult, type SplitSettlementOps, type SplitSettlementPayment } from "../lib/payments/epoint-split";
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
