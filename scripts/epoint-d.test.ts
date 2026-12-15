/**
 * EPOINT-D: hardening before switching Epoint on. Code only; Epoint stays off.
 * No network (global fetch throws; the transport is a fake) and no database (an in-memory Prisma fake).
 * (1) amount rule full | seller; (2) "+" in the callback body; (3) return link names the store order;
 * (4) failed tries: codes only; (5) expiry runtime uses the split settlement; (6) provider.ts gone, {orderId} refused;
 * (7) code -> text; (8) checkout texts only when Epoint is on; (9) readiness helper; plus labels and scope.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { randomBytes } from "node:crypto";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { Prisma } from "@prisma/client";
import type { EpointConfig } from "../lib/payments/epoint-config";
import { encodeEpointData, epointSignature } from "../lib/payments/epoint-signature";
import { requestEpointStatus, verifiedCallbackData, verifyEpointCallback } from "../lib/payments/epoint-protocol";
import {
  buildEpointSplitPayload, decideSplitSettlement, safeBankCode, settleSplitResult, SPLIT_AUDIT, splitAttemptMarker, splitAttemptOrderId, splitCallbackAmountMatches,
  STORE_ORDER_REQUIRED, type SplitResult, type SplitSettlementOps, type SplitSettlementPayment,
} from "../lib/payments/epoint-split";
import { CHECKOUT_EPOINT_TEXT, payRefusalView } from "../lib/payments/store-order-pay";
import { describeEpointReadiness, EPOINT_EXPECTED_CALLBACK_URL } from "../lib/payments/epoint-readiness";
import { AUDIT_ACTION_LABELS } from "../lib/audit-action-labels";
import { CheckoutForm } from "../components/checkout-form";

(globalThis as { React?: typeof React }).React = React;

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const D = (value: string) => new Prisma.Decimal(value);
const NOW = Date.parse("2026-12-01T10:00:00.000Z");
const BASE_COMMIT = "acc0136";
/** The checkout form right before DELIVERY-OUT-OF-PAYMENT-1 (main e5f9bd9), which rewrote its delivery step on purpose. */
const checkoutBeforeDeliveryOut = () => execFileSync("git", ["show", "e5f9bd9:components/checkout-form.tsx"], { cwd: root, encoding: "utf8" }).replace(/\r\n/g, "\n");
const old = (path: string) => { try { return execFileSync("git", ["show", `${BASE_COMMIT}:${path}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n/g, "\n"); } catch { return null; } };

// Throwaway values made at run time: no key-like text lives in this file.
const TEST_PRIVATE = randomBytes(24).toString("hex");
const config: EpointConfig = {
  environment: "production", publicKey: "i000000001", privateKey: TEST_PRIVATE,
  createPaymentUrl: "https://payments.example.test/create", statusUrl: "https://payments.example.test/status",
  splitRequestUrl: "https://payments.example.test/split", splitAmountMode: "sum", appBaseUrl: "https://shopbagati.com",
};

let fetchCalls = 0;
globalThis.fetch = (async () => { fetchCalls += 1; throw new Error("network is not allowed in this test"); }) as typeof fetch;

// ------------------------------------------------------------------------------------------------ fakes

type StatusAnswer = { status: string; amount: string; operation_code?: string; code?: string; card_mask?: string; rrn?: string; bank_transaction?: string };
function fakeTransport() {
  const calls: Array<{ url: string; payload: Record<string, unknown> }> = [];
  const statuses = new Map<string, StatusAnswer>();
  const run = async (url: string, body: URLSearchParams) => {
    const payload = JSON.parse(Buffer.from(body.get("data") ?? "", "base64").toString("utf8")) as Record<string, unknown>;
    calls.push({ url, payload });
    if (url.endsWith("/status")) {
      const transaction = String(payload.transaction);
      const answer = statuses.get(transaction);
      if (!answer) throw new Error("EPOINT_REQUEST_FAILED");
      return { ...answer, transaction, trace_id: `trace-status-${transaction}` };
    }
    throw new Error(`unexpected url ${url}`);
  };
  return { calls, statuses, run };
}

type PaymentRow = { id: string; orderId: string; storeOrderId: string | null; status: string; amount: Prisma.Decimal; currency: string; provider: string | null; providerReference: string | null; sellerAmount: Prisma.Decimal | null; createdAt: Date };
type AuditRow = { action: string; entityType: string; entityId: string | null; metadata: Record<string, unknown> };

/** order1 (customer-1): store A goods 103.99 (seller 93.59), store B goods 80.00 (seller 72.00); legacy1: one order-level payment. */
function world() {
  const orders = new Map([["order1", { id: "order1", userId: "customer-1", status: "PENDING" }], ["legacy1", { id: "legacy1", userId: "customer-1", status: "PENDING" }]]);
  const storeOrders = new Map([["soA", { id: "soA", orderId: "order1", status: "NEW" }], ["soB", { id: "soB", orderId: "order1", status: "NEW" }]]);
  const pay = (id: string, storeOrderId: string | null, orderId: string, amount: string, seller: string | null, reference: string | null): PaymentRow => ({ id, orderId, storeOrderId, status: "PENDING", amount: D(amount), currency: "AZN", provider: reference ? "epoint" : null, providerReference: reference, sellerAmount: seller ? D(seller) : null, createdAt: new Date(NOW) });
  const payments = new Map<string, PaymentRow>([
    ["payA", pay("payA", "soA", "order1", "103.99", "93.59", "te000000001")],
    ["payB", pay("payB", "soB", "order1", "80.00", "72.00", "te000000002")],
    ["payLegacy", pay("payLegacy", null, "legacy1", "104.00", null, "te000000009")],
  ]);
  // EPOINT-SPLIT-AMOUNT-FIX-1: the "started" rows of the two open tries (they carry the amount mode); not shown in `audits`.
  const startedRows: AuditRow[] = [{ action: "EPOINT_SPLIT_ATTEMPT_STARTED", entityType: "Payment", entityId: "payA", metadata: { transaction: "te000000001", amountMode: "sum" } }, { action: "EPOINT_SPLIT_ATTEMPT_STARTED", entityType: "Payment", entityId: "payB", metadata: { transaction: "te000000002", amountMode: "sum" } }];
  const audits: AuditRow[] = [];
  const writes: string[] = [];
  const client = {
    $queryRaw: async () => [],
    // EPOINT-HARDEN-1 addendum: the PAID write also touches the store order's "updatedAt" (seller API sync).
    $executeRaw: async () => 1,
    payment: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = payments.get(where.id);
        if (!row) return null;
        const storeOrder = row.storeOrderId ? storeOrders.get(row.storeOrderId)! : null;
        return { ...row, storeOrder: storeOrder ? { status: storeOrder.status } : null, order: { status: orders.get(row.orderId)!.status, storeOrders: [] } };
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<PaymentRow> }) => {
        let count = 0;
        for (const row of payments.values()) if (Object.entries(where).every(([key, value]) => (row as unknown as Record<string, unknown>)[key] === value)) { Object.assign(row, data); count += 1; writes.push(`updateMany:${row.id}`); }
        return { count };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<PaymentRow> }) => { const row = payments.get(where.id)!; Object.assign(row, data); writes.push(`update:${row.id}`); return row; },
    },
    auditLog: {
      create: async ({ data }: { data: AuditRow }) => { audits.push(data); writes.push(`audit:${data.action}`); return data; },
      // EPOINT-HARDEN-1: the store asks "is there already a review row for this transaction?" (same filter as Prisma's).
      findFirst: async ({ where }: { where: { action: string; entityType: string; entityId: string; metadata: { path: string[]; equals: string } } }) =>
        [...startedRows, ...audits].find((row) => row.action === where.action && row.entityType === where.entityType && row.entityId === where.entityId && row.metadata[where.metadata.path[0]] === where.metadata.equals) ?? null,
    },
  };
  const prisma = { ...client, $transaction: async <T>(fn: (tx: typeof client) => Promise<T>) => fn(client) };
  return { prisma, payments, audits, writes };
}
type World = ReturnType<typeof world>;
const current: { world: World | null } = { world: null };
(globalThis as unknown as { prisma: unknown }).prisma = new Proxy({}, { get: (_target, key) => (current.world!.prisma as unknown as Record<string | symbol, unknown>)[key] });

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
const status = (w: World, id: string) => { const p = w.payments.get(id)!; return [p.status, p.providerReference]; };

// ------------------------------------------------------------------------------------------------ (1) amount rule

test("(1) amount rule: a success is paid only for the FULL amount or BAGATI's part, and says which; anything else is refused", () => {
  const p = { amount: "103.99", sellerAmount: "93.59", attemptMode: "sum" as const };
  assert.equal(splitCallbackAmountMatches(p, "103.99"), "full");
  assert.equal(splitCallbackAmountMatches(p, "103.990"), null, "three decimals are not an amount");
  assert.equal(splitCallbackAmountMatches(p, "10.40"), "primary");
  assert.equal(splitCallbackAmountMatches(p, "10.4"), "primary");
  for (const other of ["93.59", "197.58", "104.00", "0", "0.00", "-10.40", "abc", "", "10.40 ", "1e2"]) assert.equal(splitCallbackAmountMatches(p, other), null, other);
  // No stored seller share (a refused split) or a share of 0: BAGATI's part is not known, only the full amount.
  assert.equal(splitCallbackAmountMatches({ amount: "103.99", sellerAmount: null, attemptMode: "sum" }, "10.40"), null);
  assert.equal(splitCallbackAmountMatches({ amount: "103.99", attemptMode: "sum" }, "103.99"), "full");
  assert.equal(splitCallbackAmountMatches({ amount: "103.99", sellerAmount: "0.00", attemptMode: "sum" }, "0.00"), null);
  // The decision carries the match; other checks still come first.
  const payment: SplitSettlementPayment = { id: "payA", orderId: "order1", storeOrderId: "soA", status: "PENDING", amount: "103.99", currency: "AZN", providerReference: "te000000001", storeOrderStatus: "NEW", orderStatus: "PENDING", sellerAmount: "93.59", attemptMode: "sum" };
  const result = (change: Partial<SplitResult> = {}): SplitResult => ({ paymentId: "payA", transaction: "te000000001", providerStatus: "success", amount: "103.99", currency: "AZN", operationCode: "100", ...change });
  assert.deepEqual(decideSplitSettlement(payment, result()), { type: "set", status: "PAID", amountMatched: "full" });
  assert.deepEqual(decideSplitSettlement(payment, result({ amount: "10.40" })), { type: "set", status: "PAID", amountMatched: "primary" });
  assert.deepEqual(decideSplitSettlement(payment, result({ amount: "93.59" })), { type: "reject", code: "AMOUNT" }, "the seller's share alone is not accepted");
  assert.deepEqual(decideSplitSettlement(payment, result({ amount: "93.59", currency: "USD" })), { type: "reject", code: "CURRENCY" });
  assert.deepEqual(decideSplitSettlement(payment, result({ amount: "93.59", operationCode: "001" })), { type: "reject", code: "OPERATION" });
  assert.deepEqual(decideSplitSettlement({ ...payment, id: "payX" }, result({ amount: "93.59" })), { type: "reject", code: "NOT_FOUND" });
  assert.deepEqual(decideSplitSettlement({ ...payment, status: "PAID" }, result({ providerStatus: "returned", amount: "10.40" })), { type: "set", status: "REFUNDED", amountMatched: "primary" });
});

test("(1) the real callback: a success with BAGATI's part pays store A only and its audit row says \"primary\"; signature, get-status and amounts must agree first", async () => {
  const w = world(), t = fakeTransport();
  current.world = w; epointOn();
  const { acceptEpointCallback } = await import("../lib/payments/epoint-checkout");
  const fields = { order_id: attemptId("payA"), status: "success", transaction: "te000000001", amount: "10.40", operation_code: "100", code: "000", trace_id: "trace-cb" };
  const good = signed(fields);
  // Bad signature: nothing read, nothing asked.
  // The key is random, so 1 signature in 64 starts with "x" already: then the first letter becomes "y" (always a real change).
  const badSignature = `${good.signature.startsWith("x") ? "y" : "x"}${good.signature.slice(1)}`;
  assert.deepEqual(await quiet(() => acceptEpointCallback(good.data, badSignature, t.run)), { ok: false, status: 400, code: "EPOINT_SIGNATURE_INVALID" });
  assert.equal(t.calls.length, 0);
  // get-status unreachable: not paid.
  assert.deepEqual(await quiet(() => acceptEpointCallback(good.data, good.signature, t.run)), { ok: false, status: 503, code: "EPOINT_STATUS_UNCONFIRMED" });
  // get-status reports another amount than the callback: the existing 422 AMOUNT.
  t.statuses.set("te000000001", { status: "success", amount: "103.99", operation_code: "100" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(good.data, good.signature, t.run)), { ok: false, status: 422, code: "AMOUNT" });
  assert.deepEqual(status(w, "payA"), ["PENDING", "te000000001"]);
  // Both say BAGATI's part: PAID, one "paid" row with amountMatched "primary"; store B untouched.
  t.statuses.set("te000000001", { status: "success", amount: "10.40", operation_code: "100", code: "000" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(good.data, good.signature, t.run)), { ok: true, status: 200, code: "PAID" });
  assert.deepEqual([status(w, "payA"), status(w, "payB")], [["PAID", "te000000001"], ["PENDING", "te000000002"]]);
  const paid = w.audits.filter((row) => row.action === "EPOINT_SPLIT_PAID");
  assert.deepEqual(paid.map((row) => [row.entityType, row.entityId, row.metadata.amountMatched, row.metadata.reportedAmount, row.metadata.bankCode, row.metadata.storeOrderId]), [["Payment", "payA", "primary", "10.40", "000", "soA"]]);
  // A full-amount success on store B: "full".
  t.statuses.set("te000000002", { status: "success", amount: "80.00", operation_code: "100" });
  const full = signed({ ...fields, order_id: attemptId("payB"), transaction: "te000000002", amount: "80.00" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(full.data, full.signature, t.run)), { ok: true, status: 200, code: "PAID" });
  assert.deepEqual(w.audits.filter((row) => row.action === "EPOINT_SPLIT_PAID").map((row) => [row.entityId, row.metadata.amountMatched]), [["payA", "primary"], ["payB", "full"]]);
  // Any other amount: not paid, the existing mismatch row.
  const w2 = world();
  current.world = w2;
  t.statuses.set("te000000001", { status: "success", amount: "93.59", operation_code: "100" });
  const other = signed({ ...fields, amount: "93.59" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(other.data, other.signature, t.run)), { ok: false, status: 422, code: "AMOUNT" });
  assert.deepEqual([status(w2, "payA"), w2.audits.map((row) => [row.action, row.metadata.reportedAmount])], [["PENDING", "te000000001"], [["EPOINT_SPLIT_AMOUNT_MISMATCH", "93.59"]]]);
  epointOff();
});

// ------------------------------------------------------------------------------------------------ (2) "+" in the body

test("(2) \"+\" turned into a space by form encoding: verified after one restore; the verified string is what is decoded", () => {
  // Find a payload whose base64 contains "+" (and a signature that does too, for the second case).
  let fields: Record<string, unknown> = {}, data = "", signature = "";
  for (let i = 0; i < 2000 && !(data.includes("+") && signature.includes("+")); i++) {
    fields = { order_id: attemptId("payA"), status: "success", transaction: `te${i}`, amount: "103.99", trace_id: `t>?~${i}` };
    data = encodeEpointData(JSON.stringify(fields)); signature = epointSignature(TEST_PRIVATE, data);
  }
  assert.ok(data.includes("+") && signature.includes("+"), "found a body with + in both");
  // As a form body sent WITHOUT percent-encoding "+", the server's form parser turns every "+" into a space.
  const form = new URLSearchParams(`data=${data}&signature=${signature}`);
  const receivedData = form.get("data")!, receivedSignature = form.get("signature")!;
  assert.ok(receivedData.includes(" ") && !receivedData.includes("+"));
  // As received: fails; after the one restore: the exact original string.
  assert.equal(verifiedCallbackData(TEST_PRIVATE, receivedData, receivedSignature), data);
  assert.equal(verifyEpointCallback(config, receivedData, receivedSignature).transaction, fields.transaction);
  // Correctly encoded bodies keep working as before (no restore needed).
  const encoded = new URLSearchParams({ data, signature });
  assert.equal(verifiedCallbackData(TEST_PRIVATE, encoded.get("data")!, encoded.get("signature")!), data);
  // Only one side mangled also works.
  assert.equal(verifiedCallbackData(TEST_PRIVATE, receivedData, signature), data);
  assert.equal(verifiedCallbackData(TEST_PRIVATE, data, receivedSignature), data);
  // Tampering is still refused, with or without spaces.
  const tampered = encodeEpointData(JSON.stringify({ ...fields, amount: "1.00" }));
  assert.equal(verifiedCallbackData(TEST_PRIVATE, tampered, signature), null);
  assert.equal(verifiedCallbackData(TEST_PRIVATE, tampered.replace(/\+/g, " "), receivedSignature), null);
  assert.equal(verifiedCallbackData(TEST_PRIVATE, receivedData.replace(/ /, "  "), receivedSignature), null, "an extra space is not restored into a valid body");
  assert.equal(verifiedCallbackData("another-key-entirely", receivedData, receivedSignature), null);
  // Unsigned, empty and oversized bodies.
  for (const [d, s] of [[data, ""], ["", signature], [" ", " "], ["x".repeat(8193), signature], [data, "x".repeat(300)]]) assert.equal(verifiedCallbackData(TEST_PRIVATE, d, s), null);
  assert.throws(() => verifyEpointCallback(config, tampered, signature), /EPOINT_SIGNATURE_INVALID/);
  // Source: exactly one retry, and only when a space is present.
  const source = read("lib/payments/epoint-protocol.ts");
  const fn = source.slice(source.indexOf("export function verifiedCallbackData"), source.indexOf("export function verifyEpointCallback"));
  assert.equal(fn.match(/epointSignaturesMatch\(/g)?.length, 2);
  assert.match(fn, /if \(!data\.includes\(" "\) && !signature\.includes\(" "\)\) return null;/);
});

// ------------------------------------------------------------------------------------------------ (3) return link

test("(3) return link names the store order (APP_BASE_URL, never www); the page passes on only an id of THIS order", () => {
  const { data } = buildEpointSplitPayload(config, { attemptOrderId: attemptId("payA"), amount: "103.99", splitAmount: "93.59", splitUser: "i000000002", orderId: "order1", storeOrderId: "soA" });
  const payload = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
  assert.equal(payload.success_redirect_url, "https://shopbagati.com/orders/order1?payment=return&store=soA");
  assert.equal(payload.error_redirect_url, payload.success_redirect_url);
  const link = new URL(payload.success_redirect_url);
  assert.deepEqual([link.origin, link.pathname, [...link.searchParams.keys()]], ["https://shopbagati.com", "/orders/order1", ["payment", "store"]]);
  assert.doesNotMatch(JSON.stringify(payload), /www\./);
  for (const bad of ["so&x=1", "so A", "so/../x", "", "a".repeat(81)]) assert.throws(() => buildEpointSplitPayload(config, { attemptOrderId: attemptId("payA"), amount: "103.99", splitAmount: "93.59", splitUser: "i000000002", orderId: "order1", storeOrderId: bad }), /EPOINT_REQUEST_INVALID/, bad);
  // The order page: only a store order of THIS order is passed to the return check; a foreign or odd value is ignored.
  const page = read("app/(customer)/orders/[orderId]/page.tsx");
  const rule = /const returnStoreOrderId=typeof query\.store==="string"&&order\.storeOrders\.some\(group=>group\.id===query\.store\)\?query\.store:undefined;/;
  assert.match(page, rule);
  // The same rule, run: (kept in sync with the line above by the pin)
  const pick = (store: unknown, ids: string[]) => (typeof store === "string" && ids.some((id) => id === store) ? store : undefined);
  assert.deepEqual([pick("soA", ["soA", "soB"]), pick("soX", ["soA", "soB"]), pick(["soA"], ["soA"]), pick(undefined, ["soA"])], ["soA", undefined, undefined, undefined]);
  assert.match(page, /\{query\.payment==="return"&&<EpointReturnCheck orderId=\{order\.id\} storeOrderId=\{returnStoreOrderId\}\/>\}/);
  // The server checks again: a store order id that is not in this order is refused by reconcile (EPOINT-B3).
  assert.match(read("lib/payments/epoint-checkout.ts"), /if \(storeOrderId && !own\.length\) return \{ ok: false as const, code: "STORE_ORDER_NOT_FOUND" \};/);
});

// ------------------------------------------------------------------------------------------------ (4) failed tries

const CARD = /411111|1111\*|\*{4}|rrn|card|bank_transaction|bankTransaction|signature|private/i;

test("(4) a failed / errored try writes one audit row with codes only: status, bank code, trace_id; never card data or keys", async () => {
  // The protocol keeps only a short code from Epoint's answer.
  const t = fakeTransport();
  t.statuses.set("te000000001", { status: "failed", amount: "103.99", operation_code: "100", code: "116", card_mask: "411111******1111", rrn: "123456789012", bank_transaction: "BT-99" });
  const remote = await requestEpointStatus(config, "te000000001", t.run);
  assert.equal(remote.bankCode, "116");
  assert.doesNotMatch(JSON.stringify(remote), CARD);
  const cb = signed({ order_id: attemptId("payA"), status: "failed", transaction: "te000000001", amount: "103.99", code: "116", card_mask: "411111******1111", rrn: "123456789012" });
  const verified = verifyEpointCallback(config, cb.data, cb.signature);
  assert.equal(verified.bankCode, "116");
  assert.doesNotMatch(JSON.stringify(verified), CARD);
  for (const junk of ["411111******1111", "12 34", "", "x".repeat(9), "1;DROP", 116, null]) assert.equal(safeBankCode(junk), undefined, String(junk));
  assert.deepEqual(["000", "116", "05", "A1"].map(safeBankCode), ["000", "116", "05", "A1"]);
  // Settlement: one row, reference cleared, payment stays PENDING (owner decision of B3).
  const payment: SplitSettlementPayment = { id: "payA", orderId: "order1", storeOrderId: "soA", status: "PENDING", amount: "103.99", currency: "AZN", providerReference: "te000000001", storeOrderStatus: "NEW", orderStatus: "PENDING", sellerAmount: "93.59", attemptMode: "sum" };
  for (const [providerStatus, bankCode] of [["failed", "116"], ["error", undefined], ["failed", "411111******1111"]] as const) {
    const audits: Array<[string, Record<string, unknown>]> = [];
    const logs: Array<[string, Record<string, unknown>]> = [];
    let cleared = false;
    const ops: SplitSettlementOps = { async setStatus() { throw new Error("no status change"); }, async clearReference() { cleared = true; }, async audit(action, _entity, metadata) { audits.push([action, metadata]); } };
    const decision = await settleSplitResult({ withLockedPayment: (_id, _transaction, work) => work({ ...payment }, ops) }, { paymentId: "payA", transaction: "te000000001", providerStatus, amount: "103.99", traceId: "trace-7", bankCode }, (event, fields) => { logs.push([event, fields]); });
    assert.deepEqual(decision, { type: "attempt_failed" });
    assert.equal(cleared, true);
    const expected: Record<string, unknown> = { paymentId: "payA", storeOrderId: "soA", transaction: "te000000001", traceId: "trace-7", providerStatus, ...(bankCode === "116" ? { bankCode: "116" } : {}) };
    assert.deepEqual(audits, [["EPOINT_SPLIT_ATTEMPT_FAILED", expected]], `${providerStatus} ${bankCode}`);
    assert.doesNotMatch(JSON.stringify(audits) + JSON.stringify(logs), CARD);
    assert.deepEqual(logs.map(([event]) => event), ["epoint.split.attempt_failed"]);
  }
});

test("(4) the real callback of a declined card: the row holds the bank code; nothing of the card is written anywhere", async () => {
  const w = world(), t = fakeTransport();
  current.world = w; epointOn();
  const { acceptEpointCallback } = await import("../lib/payments/epoint-checkout");
  t.statuses.set("te000000001", { status: "failed", amount: "103.99", operation_code: "100", code: "116", card_mask: "411111******1111", rrn: "123456789012", bank_transaction: "BT-99" });
  const cb = signed({ order_id: attemptId("payA"), status: "failed", transaction: "te000000001", amount: "103.99", operation_code: "100", code: "116", card_mask: "411111******1111", rrn: "123456789012", trace_id: "trace-cb" });
  assert.deepEqual(await quiet(() => acceptEpointCallback(cb.data, cb.signature, t.run)), { ok: true, status: 200, code: "ATTEMPT_FAILED" });
  assert.deepEqual(status(w, "payA"), ["PENDING", null]);
  assert.deepEqual(w.audits.map((row) => [row.action, row.metadata.bankCode, row.metadata.providerStatus]), [["EPOINT_SPLIT_ATTEMPT_FAILED", "116", "failed"]]);
  assert.doesNotMatch(JSON.stringify([...w.payments.values()]) + JSON.stringify(w.audits) + logged.join("\n"), CARD);
  assert.doesNotMatch(logged.join("\n"), new RegExp(TEST_PRIVATE));
  epointOff();
});

// ------------------------------------------------------------------------------------------------ (5) expiry runtime

test("(5) expiry runtime: a per-store payment is checked through the SPLIT settlement; a paid store order is never expired", async () => {
  const { checkRemotePayment } = await import("../lib/order-expiry-runtime");
  const t = fakeTransport();
  // Epoint says success for store A (BAGATI's part): PAID through the split settlement -> "PAID" (never expired).
  let w = world(); current.world = w; epointOn();
  t.statuses.set("te000000001", { status: "success", amount: "10.40", operation_code: "100" });
  assert.equal(await quiet(() => checkRemotePayment("payA", t.run)), "PAID");
  assert.deepEqual(status(w, "payA"), ["PAID", "te000000001"]);
  assert.deepEqual(w.audits.map((row) => [row.action, row.metadata.amountMatched]), [["EPOINT_SPLIT_PAID", "primary"]]);
  assert.deepEqual(status(w, "payB"), ["PENDING", "te000000002"], "store B untouched");
  // Epoint says failed: the try is cleared -> "FAILED" (that store order may expire now).
  w = world(); current.world = w;
  t.statuses.set("te000000001", { status: "failed", amount: "103.99", operation_code: "100", code: "116" });
  assert.equal(await quiet(() => checkRemotePayment("payA", t.run)), "FAILED");
  assert.deepEqual(status(w, "payA"), ["PENDING", null]);
  // Epoint says "new" (still open) or cannot be reached: never expire on uncertainty.
  w = world(); current.world = w;
  t.statuses.set("te000000001", { status: "new", amount: "103.99", operation_code: "100" });
  assert.equal(await quiet(() => checkRemotePayment("payA", t.run)), "UNCHANGED");
  t.statuses.delete("te000000001");
  assert.equal(await quiet(() => checkRemotePayment("payA", t.run)), "ERROR");
  // An amount that is neither ours: not paid ("ERROR" = never expired, recorded for review).
  t.statuses.set("te000000001", { status: "success", amount: "93.59", operation_code: "100" });
  assert.equal(await quiet(() => checkRemotePayment("payA", t.run)), "ERROR");
  assert.deepEqual(status(w, "payA"), ["PENDING", "te000000001"]);
  // A legacy whole-order payment still goes through the whole-order settlement, as before.
  w = world(); current.world = w;
  t.statuses.set("te000000009", { status: "success", amount: "104.00", operation_code: "100" });
  assert.equal(await quiet(() => checkRemotePayment("payLegacy", t.run)), "PAID");
  // Epoint off: nothing is asked.
  epointOff();
  const before = t.calls.length;
  assert.equal(await quiet(() => checkRemotePayment("payA", t.run)), "ERROR");
  assert.equal(t.calls.length, before);
  const runtime = read("lib/order-expiry-runtime.ts");
  assert.match(runtime, /if \(payment\.storeOrderId\) \{[\s\S]*?settleSplitResult\(prismaSplitSettlementStore\(prisma\),/);
});

// ------------------------------------------------------------------------------------------------ (6) dead code, {orderId}

test("(6) provider.ts is gone; the initiate route refuses {orderId} with STORE_ORDER_REQUIRED (400) and starts nothing", () => {
  assert.equal(existsSync(join(root, "lib/payments/provider.ts")), false);
  const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => { const path = `${dir}/${name}`; return statSync(join(root, path)).isDirectory() ? (name === "node_modules" ? [] : files(path)) : /\.(?:ts|tsx|mjs|cjs)$/.test(name) ? [path] : []; });
  // Nothing imports it any more (older scope tests may still NAME the path in their "must stay untouched" lists).
  for (const file of [...files("app"), ...files("lib"), ...files("components"), ...files("scripts")]) assert.doesNotMatch(read(file), /from "(?:@\/lib|\.\.\/lib)\/payments\/provider"|getPaymentProvider\(/, file);
  assert.equal(STORE_ORDER_REQUIRED, "STORE_ORDER_REQUIRED");
  const route = read("app/api/payments/epoint/initiate/route.ts");
  assert.match(route, /if \(schema\.safeParse\(raw\)\.success\) return NextResponse\.json\(\{ code: STORE_ORDER_REQUIRED \}, \{ status: 400, headers: NO_STORE \}\);/);
  assert.doesNotMatch(route, /startEpointCheckout|requestEpointPayment/);
  // {storeOrderId} is still the one start, before the refusal; auth and rate limit come first.
  const at = (text: string) => route.indexOf(text);
  assert.ok(at('requireRole("CUSTOMER")') < at("consumePaymentRateLimit(") && at("consumePaymentRateLimit(") < at("const storeOrder = storeOrderSchema.safeParse(raw);") && at("const storeOrder = storeOrderSchema.safeParse(raw);") < at("if (schema.safeParse(raw).success)"));
  // Callback and reconcile still serve older whole-order payments (their routes are untouched).
  const before = old("app/api/payments/epoint/callback/route.ts"), beforeReconcile = old("app/api/payments/epoint/reconcile/route.ts");
  if (before) assert.equal(read("app/api/payments/epoint/callback/route.ts"), before);
  // EPOINT-FIX-1 (G3) adds exactly one read-only answer field (`processing`) to reconcile; nothing else in it changes.
  const withoutFix1 = (text: string) => text
    .replace('import { orderHasOpenBankTry } from "@/lib/payments/open-bank-try";\n', "")
    .replace(/ {2}\/\/ EPOINT-FIX-1 \(G3\)[^\n]*\n {2}const processing = [^\n]*\n/, "")
    .replace("message, ...(processing ? { processing: true } : {}) }", "message }");
  if (beforeReconcile) assert.equal(withoutFix1(read("app/api/payments/epoint/reconcile/route.ts")), beforeReconcile);
});

// ------------------------------------------------------------------------------------------------ (7) code -> text

test("(7) the new code STORE_ORDER_REQUIRED shows the existing \"Ödəniş başladılmadı\"; every other mapping unchanged", () => {
  assert.deepEqual(payRefusalView(STORE_ORDER_REQUIRED), { kind: "text", text: "Ödəniş başladılmadı" });
  assert.deepEqual(payRefusalView("EPOINT_NOT_CONFIGURED"), { kind: "text", text: "Ödəniş başladılmadı" }, "Epoint switched off between page load and click");
  const previous = old("lib/payments/store-order-pay.ts");
  if (previous) {
    const fn = (source: string) => source.slice(source.indexOf("export function payRefusalView"), source.indexOf("/**", source.indexOf("export function payRefusalView")));
    assert.equal(fn(read("lib/payments/store-order-pay.ts")), fn(previous), "the map itself is unchanged");
  }
});

// ------------------------------------------------------------------------------------------------ (8) checkout texts

const fakeRouter = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
/** SIZE-1 S1 (a later task) added the chosen variant line to the checkout review: undone here before comparing. */
export function withoutSize1S1(source: string): string {
  return source
    .replace("import { orderLineVariantText } from \"@/lib/order-line-variant\";\n", "")
    .replace("variantName?:string|null;variantOptions?:unknown;", "")
    .replace("{/* SIZE-1 S1: the chosen variant (size, colour), as in the cart */}{orderLineVariantText(item)&&<small data-checkout-item-variant=\"\" className=\"block text-xs text-fg-muted\">{orderLineVariantText(item)}</small>}", "")
    // EPOINT-FIX-1 (G5, a later task): the history step before the bank and the back/forward-cache reload, undone too.
    .replace("import { FormEvent, useEffect, useState } from \"react\";", "import { FormEvent, useState } from \"react\";")
    .replace(/ \/\/ EPOINT-FIX-1 \(G5\)[^\n]*\n(?: \/\/[^\n]*\n)*/g, "")
    .replace(/ useEffect\(\(\)=>\{const onShow=[^\n]*\n/, "")
    .replace(" window.history.replaceState(null,\"\",\"/orders/\"+data.order.id);\n", "")
    // EPOINT-HARDEN-1 (G8, a later task): the Epoint-ON "Onlayn ödənilən" line of each store card, undone too.
    .replace("import { checkoutOnlineSplitLine } from \"@/lib/order-online-split\";\n", "")
    .replace("onlinePayable?:boolean;", "")
    // EPOINT-HARDEN-1 (G5, a later task): the 3-line comment, and router.replace instead of router.push (Epoint ON only).
    .replace(/ \/\/ EPOINT-HARDEN-1 \(G5\)[^\n]*\n(?: \/\/[^\n]*\n)*/g, "")
    .replace(/router\.replace\("\/orders\/"\+data\.order\.id\)/g, "router.push(\"/orders/\"+data.order.id)")
    .replace("{/* EPOINT-HARDEN-1 (G8): only while Epoint is enabled, delivery fee above 0, goods payable online. */}{checkoutOnlineSplitLine(epointEnabled,store)&&<p data-checkout-online-split=\"\" className=\"mt-1 text-xs text-fg-secondary\">{checkoutOnlineSplitLine(epointEnabled,store)}</p>}", "");
}
function renderCheckout(epointEnabled: boolean) {
  const props = { addresses: [], cities: [{ id: "c1", name: "Bakı" }], stores: [{ id: "s1", name: "Mağaza A", cityId: "c1", cityName: "Bakı", subtotal: 20, deliveryRule: null, deliveryNote: null, confirmDelivery: null, items: [{ id: "i1", productId: "p1", unavailableReason: null, name: "Məhsul", quantity: 1, unitPrice: 20, basePrice: 20, campaignName: null, lineTotal: 20 }] }], total: 20, customerName: "Aysel", email: "a@example.test", epointEnabled };
  return renderToStaticMarkup(h(AppRouterContext.Provider, { value: fakeRouter as never }, h(CheckoutForm, props)));
}

test("(8) checkout: with Epoint ON exactly the three approved texts; with Epoint OFF today's texts byte for byte", () => {
  assert.deepEqual(CHECKOUT_EPOINT_TEXT, {
    confirm: "Sifarişi təsdiqlə",
    busy: "Sifariş göndərilir",
    step4: "Ödəniş hər mağaza üçün ayrıca edilir.", // DELIVERY-OUT-OF-PAYMENT-1: was longer
    // EPOINT-F: two more owner-approved ON-only texts (step-4 heading, state pill); OFF stays byte-identical below.
    heading: "Ödəniş",
    selected: "Ödəniş seçilib",
  });
  const on = renderCheckout(true), off = renderCheckout(false);
  assert.ok(on.includes(CHECKOUT_EPOINT_TEXT.step4), "ON: new step 4 text");
  assert.ok(on.includes(`>${CHECKOUT_EPOINT_TEXT.confirm}</button>`), "ON: confirm button");
  for (const gone of ["Epoint ilə ödə", "Məbləğ serverdə sifarişdən hesablanır"]) assert.ok(!on.includes(gone), `ON: "${gone}" is gone`);
  // OFF: the old texts, none of the new step 4 text.
  assert.ok(off.includes("Sifariş ödəniş gözləyir. Bu səhifə ödəniş tutmur və ödənişin uğurlu olduğunu göstərmir."));
  assert.ok(off.includes(">Sifarişi təsdiqlə</button>"));
  assert.ok(!off.includes(CHECKOUT_EPOINT_TEXT.step4));
  // ON and OFF differ only where intended: replacing the step-4 sentence and the header line gives the same markup.
  // Byte-identical OFF: main's component with only the three expressions and the import swapped back IS this file.
  const now = withoutSize1S1(checkoutBeforeDeliveryOut()), before = old("components/checkout-form.tsx");
  if (before) {
    const restored = now
      .replace("import { CHECKOUT_EPOINT_TEXT, startStoreOrderPayment, STORE_ORDER_PAY_TEXT } from \"@/lib/payments/store-order-pay\";", "import { startStoreOrderPayment, STORE_ORDER_PAY_TEXT } from \"@/lib/payments/store-order-pay\";")
      .replace("{epointEnabled?CHECKOUT_EPOINT_TEXT.step4:", "{epointEnabled?\"Məbləğ serverdə sifarişdən hesablanır. Kart məlumatı BAGATI-də saxlanılmır. Uğur mesajı yalnız bank təsdiqindən sonra görünür.\":")
      .replace("{busy?(epointEnabled?CHECKOUT_EPOINT_TEXT.busy:\"Sifariş yaradılır\"):epointEnabled?CHECKOUT_EPOINT_TEXT.confirm:\"Sifarişi təsdiqlə\"}", "{busy?(epointEnabled?\"Epoint-ə keçilir\":\"Sifariş yaradılır\"):epointEnabled?\"Epoint ilə ödə\":\"Sifarişi təsdiqlə\"}")
      // EPOINT-F: the two later ON-only swaps (heading and state pill), reversed the same way.
      .replace("useState(epointEnabled?CHECKOUT_EPOINT_TEXT.selected:", "useState(epointEnabled?\"Epoint seçilib\":")
      .replace("{epointEnabled?CHECKOUT_EPOINT_TEXT.heading:", "{epointEnabled?\"Epoint\":");
    assert.equal(restored, before, "only the Epoint-ON branches changed");
  }
  // No other text source holds the old wording.
  const sources = ["app", "lib", "components"].flatMap((dir) => { const walk = (d: string): string[] => readdirSync(join(root, d)).flatMap((name) => { const p = `${d}/${name}`; return statSync(join(root, p)).isDirectory() ? walk(p) : /\.(?:ts|tsx)$/.test(name) ? [p] : []; }); return walk(dir); });
  for (const file of sources) assert.doesNotMatch(read(file), /Epoint ilə ödə|Epoint-ə keçilir|Məbləğ serverdə sifarişdən hesablanır/, file);
  // Scanner: no aria-label / title / alt / placeholder carries a new text.
  for (const text of Object.values(CHECKOUT_EPOINT_TEXT)) assert.doesNotMatch(now, new RegExp(`(?:aria-label|title|alt|placeholder)=\\{?"${text}`));
});

// ------------------------------------------------------------------------------------------------ (9) readiness

test("(9) describeEpointReadiness: booleans and codes only; never a key value", () => {
  const secret = randomBytes(16).toString("hex"), pub = `i${String(Date.now()).slice(-9)}`;
  const ready = describeEpointReadiness({ NODE_ENV: "test", EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: pub, EPOINT_PRIVATE_KEY: secret, EPOINT_CREATE_PAYMENT_URL: "https://epoint.example.test/request", EPOINT_STATUS_URL: "https://epoint.example.test/get-status", APP_BASE_URL: "https://shopbagati.com" });
  assert.deepEqual(ready, {
    enabledFlagSet: true, environment: "production", publicKeyPresent: true, privateKeyPresent: true, createPaymentUrlValid: true, statusUrlValid: true, splitUrlValid: true, splitAmountMode: "sum",
    appBaseUrlHttpsCanonical: true, configComplete: true, expectedCallbackUrl: "https://shopbagati.com/api/payments/epoint/callback", issues: [],
  });
  assert.equal(EPOINT_EXPECTED_CALLBACK_URL, "https://shopbagati.com/api/payments/epoint/callback");
  const text = JSON.stringify(ready);
  assert.ok(!text.includes(secret) && !text.includes(pub), "no key value in the answer");
  // Today (nothing set): every issue, nothing complete.
  const off = describeEpointReadiness({ NODE_ENV: "test" });
  assert.deepEqual([off.configComplete, off.issues], [false, ["ENABLED_FLAG_NOT_SET", "ENVIRONMENT_INVALID", "PUBLIC_KEY_MISSING", "PRIVATE_KEY_MISSING", "CREATE_URL_INVALID", "STATUS_URL_INVALID", "APP_BASE_URL_NOT_CANONICAL_HTTPS"]]);
  assert.equal(off.splitUrlValid, true, "the split URL defaults to the documented endpoint");
  // www, http, a wrong split URL, a blank private key.
  const bad = describeEpointReadiness({ NODE_ENV: "test", EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: pub, EPOINT_PRIVATE_KEY: "   ", EPOINT_CREATE_PAYMENT_URL: "https://epoint.example.test/request", EPOINT_STATUS_URL: "http://epoint.example.test/get-status", EPOINT_SPLIT_REQUEST_URL: "ftp://x", APP_BASE_URL: "https://www.shopbagati.com" });
  assert.deepEqual([bad.configComplete, bad.issues], [false, ["PRIVATE_KEY_MISSING", "STATUS_URL_INVALID", "SPLIT_URL_INVALID", "APP_BASE_URL_NOT_CANONICAL_HTTPS"]]);
  // Its source never prints, never exposes a key, and no route uses it.
  const source = read("lib/payments/epoint-readiness.ts");
  assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\//g, ""), /console\.|privateKey:|publicKey:|EPOINT_PRIVATE_KEY\b(?!\?\.trim\(\))/);
  const routes = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => { const p = `${dir}/${name}`; return statSync(join(root, p)).isDirectory() ? routes(p) : /\.(?:ts|tsx)$/.test(name) ? [p] : []; });
  for (const file of routes("app")) assert.doesNotMatch(read(file), /epoint-readiness|describeEpointReadiness/, file);
});

// ------------------------------------------------------------------------------------------------ labels, logs, scope

test("labels: the two new audit actions have the approved labels", () => {
  assert.equal(AUDIT_ACTION_LABELS[SPLIT_AUDIT.paid], "Ödəniş daxil oldu");
  assert.equal(AUDIT_ACTION_LABELS[SPLIT_AUDIT.attemptFailed], "Ödəniş cəhdi alınmadı");
});

test("no test reached the network; no key value in any log line", () => {
  assert.equal(fetchCalls, 0);
  assert.ok(logged.length > 3);
  assert.doesNotMatch(logged.join("\n"), new RegExp(TEST_PRIVATE));
  for (const line of logged) {
    const entry = JSON.parse(line) as Record<string, string>;
    for (const key of Object.keys(entry)) assert.ok(["event", "code", "orderId", "storeOrderId", "traceId"].includes(key), `${key} in ${line}`);
  }
});

test("scope: EPOINT-D commits touch only the listed files; no migration, no admin page, no pay-button logic", (t) => {
  let commits: string[];
  try { commits = execFileSync("git", ["log", "--format=%H", "--grep=^EPOINT-D", `${BASE_COMMIT}..HEAD`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean); } catch { t.skip("no git history here"); return; }
  if (commits.length === 0) { t.skip("EPOINT-D not committed yet"); return; }
  const allowed = new Set([
    "lib/payments/epoint-split.ts", "lib/payments/epoint-split-store.ts", "lib/payments/epoint-protocol.ts", "lib/payments/epoint-checkout.ts", "lib/payments/epoint-config.ts",
    "lib/payments/epoint-readiness.ts", "lib/payments/provider.ts", "lib/payments/store-order-pay.ts", "lib/order-expiry-runtime.ts", "lib/audit-action-labels.ts",
    "app/api/payments/epoint/initiate/route.ts", "app/(customer)/orders/[orderId]/page.tsx", "components/checkout-form.tsx", "package.json",
  ]);
  const changed = new Set(commits.flatMap((sha) => execFileSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", sha], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean)));
  for (const file of changed) assert.ok(allowed.has(file) || /^scripts\/[\w.-]+\.test\.(?:ts|mjs)$/.test(file), `unexpected file ${file}`);
  for (const file of changed) assert.doesNotMatch(file, /^(?:prisma\/|app\/admin\/|components\/store-order-pay-button|components\/order-payment-lines|app\/api\/payments\/epoint\/(?:callback|reconcile))/, `${file} must stay untouched`);
});
