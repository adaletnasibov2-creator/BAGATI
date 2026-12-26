/**
 * EPOINT-F: admin payments overview (/admin/payments), "Epoint-də yoxla", "Geri ödənilib kimi qeyd et" and the last two
 * checkout texts (Epoint ON only). No database, no network: every dependency is injected or faked, and global fetch
 * throws (nothing here may contact Epoint).
 *
 * (1) texts and labels; (2) auth / CSRF / rate limit / capped body on both actions; (3) the mark: only PAID + cancelled
 * or returned store order, idempotent, one transaction with a row lock, never Epoint; (4) the check: Epoint off = the
 * stored status, no fetch; (5) attention rules; (6) bounded query shape, no N+1; (7) no card/rrn/key in the rendered
 * page; (8) text scanner; (9) REFUNDED is no longer "refund needed"; (10) checkout OFF byte-identical; plus routes,
 * migration, nav and scope.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { Prisma } from "@prisma/client";
import {
  ADMIN_PAYMENT_CHECK_RATE_LIMIT, ADMIN_PAYMENT_FILTERS, ADMIN_PAYMENT_MARKED_REFUNDED, ADMIN_PAYMENT_REFUND_MARK_RATE_LIMIT, ADMIN_PAYMENT_STATUS_CHECKED,
  ADMIN_PAYMENTS_EXISTING_TEXT, ADMIN_PAYMENTS_PAGE_SIZE, ADMIN_PAYMENTS_SCAN_LIMIT, ADMIN_PAYMENTS_TEXT, adminPaymentsWhere, attentionReasonLabel, attentionReasons,
  handleAdminPaymentCheck, handleAdminPaymentRefunded, loadAdminPayments, markPaymentRefunded, parseAdminPaymentQuery, paymentAuditView, refundMarkAllowed,
  STALE_TRY_MS, type CheckDeps, type MarkDeps,
} from "../lib/admin-payments";
import { AUDIT_ACTION_LABELS, auditActionLabel } from "../lib/audit-action-labels";
import { ADMIN_HIDDEN_ROUTES, ADMIN_NAV_GROUPS, activeAdminNavHref } from "../lib/admin-nav";
import { SPLIT_AUDIT } from "../lib/payments/epoint-split";
import { CHECKOUT_EPOINT_TEXT } from "../lib/payments/store-order-pay";
import { storeOrderRefundNeeded, storeOrderPaidWhere } from "../lib/payments/store-order-paid";
import { CANCELLATION_TEXT } from "../lib/order-cancellation";
import { CheckoutForm } from "../components/checkout-form";

(globalThis as { React?: typeof React }).React = React;

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const BASE_COMMIT = "9791355";
/** The checkout form right before DELIVERY-OUT-OF-PAYMENT-1 (main e5f9bd9), which rewrote its delivery step on purpose. */
const checkoutBeforeDeliveryOut = () => execFileSync("git", ["show", "e5f9bd9:components/checkout-form.tsx"], { cwd: root, encoding: "utf8" }).replace(/\r\n/g, "\n");
const old = (path: string) => { try { return execFileSync("git", ["show", `${BASE_COMMIT}:${path}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n/g, "\n"); } catch { return null; } };
const D = (value: string) => new Prisma.Decimal(value);
const NOW = new Date("2026-12-01T10:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

let fetchCalls = 0;
globalThis.fetch = (async () => { fetchCalls += 1; throw new Error("network is not allowed in this test"); }) as typeof fetch;

const LIB = "lib/admin-payments.ts";
const TEXTS = "lib/admin-payments-text.ts";
const PAGE = "app/admin/_sections/payments.tsx";
const ACTIONS = "components/admin-payment-actions.tsx";
const CHECK_ROUTE = "app/api/admin/payments/[paymentId]/check/route.ts";
const MARK_ROUTE = "app/api/admin/payments/[paymentId]/refunded/route.ts";
const MIGRATION = "prisma/migrations/20261201180000_payment_status_created_index/migration.sql";

// ------------------------------------------------------------------------------------------------ (1) texts

test("(1) the approved texts, exactly; existing words reused; the two audit labels", () => {
  assert.deepEqual(ADMIN_PAYMENTS_TEXT, {
    title: "Ödənişlər",
    chips: { ALL: "Hamısı", PENDING: "Gözləyir", PAID: "Ödənilib", FAILED: "Alınmadı", REFUNDED: "Geri ödənilib", ATTENTION: "Diqqət tələb edir" },
    columns: { order: "Sifariş", store: "Mağaza", amount: "Məbləğ", seller: "Satıcı payı", platform: "BAGATI payı", status: "Status", date: "Tarix" },
    check: "Epoint-də yoxla",
    markRefunded: "Geri ödənilib kimi qeyd et",
    confirmRefunded: "Bu ödənişin pulu Epoint kabinetində geri qaytarılıb? Bu qeyd geri götürülmür.",
  });
  // Every reused text already exists in the code at the base commit (outside the new files).
  for (const text of Object.values(ADMIN_PAYMENTS_EXISTING_TEXT)) {
    const hits = execFileSync("git", ["grep", "-l", "-F", text, BASE_COMMIT, "--", "app", "lib", "components"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
    assert.ok(hits.length > 0, `existing text "${text}"`);
  }
  assert.equal(AUDIT_ACTION_LABELS[ADMIN_PAYMENT_MARKED_REFUNDED], "Ödəniş geri ödənilib kimi qeyd edildi");
  assert.equal(AUDIT_ACTION_LABELS[ADMIN_PAYMENT_STATUS_CHECKED], "Admin ödənişi Epoint-də yoxladı");
  // Reasons use the existing labels only.
  assert.equal(attentionReasonLabel("AMOUNT_MISMATCH"), auditActionLabel(SPLIT_AUDIT.amountMismatch));
  assert.equal(attentionReasonLabel("DUPLICATE_PAID"), auditActionLabel(SPLIT_AUDIT.duplicatePaid));
  assert.equal(attentionReasonLabel("REFUND_NEEDED"), CANCELLATION_TEXT.refundPending);
  assert.equal(attentionReasonLabel("STALE_TRY"), auditActionLabel(SPLIT_AUDIT.attemptStarted));
  assert.deepEqual([...ADMIN_PAYMENT_FILTERS], ["PENDING", "PAID", "FAILED", "REFUNDED", "ATTENTION"]);
});

// ------------------------------------------------------------------------------------------------ fakes for the actions

const admin = { id: "admin-1" };
const allowAll = () => true;
const sameSite = () => null;

function checkDeps(over: Partial<CheckDeps> = {}) {
  const log = { loads: 0, remote: 0, audits: [] as Array<{ actorId: string; paymentId: string; metadata: Record<string, string> }> };
  const deps: CheckDeps = {
    requireAdmin: async () => admin, csrf: sameSite, allow: allowAll,
    loadPayment: async (id) => { log.loads += 1; return { id, status: "PENDING", providerReference: "te-real-tx", storeOrderId: "so-1" }; },
    epointEnabled: () => false,
    checkRemote: async () => { log.remote += 1; return "UNCHANGED"; },
    audit: async (entry) => { log.audits.push(entry); },
    ...over,
  };
  return { deps, log };
}

type FakePayment = { id: string; status: string; amount: Prisma.Decimal; storeOrderId: string | null; storeOrder: { status: string } | null };
function fakeTx(payment: FakePayment | null) {
  const log = { steps: [] as string[], audits: [] as Array<Record<string, unknown>> };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { log.steps.push(`lock:${strings.join("?")}:${values.join(",")}`); return []; },
    payment: {
      findUnique: async () => { log.steps.push("find"); return payment ? { ...payment } : null; },
      updateMany: async ({ where, data }: { where: { id: string; status: string }; data: { status: string } }) => {
        log.steps.push("update");
        if (!payment || payment.id !== where.id || payment.status !== where.status) return { count: 0 };
        payment.status = data.status;
        return { count: 1 };
      },
    },
    auditLog: { create: async ({ data }: { data: Record<string, unknown> }) => { log.steps.push("audit"); log.audits.push(data); return data; } },
  };
  return { tx, log };
}

function markDeps(payment: FakePayment | null, over: Partial<MarkDeps> = {}) {
  const fake = fakeTx(payment);
  let transactions = 0;
  const deps: MarkDeps = {
    requireAdmin: async () => admin, csrf: sameSite, allow: allowAll,
    readBody: async () => ({}),
    transaction: async (fn) => { transactions += 1; return fn(fake.tx); },
    ...over,
  };
  return { deps, log: fake.log, transactions: () => transactions };
}

const paid = (storeOrderStatus: string | null, extra: Partial<FakePayment> = {}): FakePayment => ({
  id: "pay-1", status: "PAID", amount: D("42.90"), storeOrderId: storeOrderStatus === null ? null : "so-1",
  storeOrder: storeOrderStatus === null ? null : { status: storeOrderStatus }, ...extra,
});

// ------------------------------------------------------------------------------------------------ (2) guards

test("(2) both actions: non-admin 403 first, then CSRF, then the id, then the rate limit; nothing loaded before", async () => {
  for (const kind of ["check", "mark"] as const) {
    const run = (over: Partial<CheckDeps & MarkDeps>) => {
      if (kind === "check") { const c = checkDeps(over); return { result: handleAdminPaymentCheck("pay-1", c.deps), touched: () => c.log.loads + c.log.audits.length }; }
      const m = markDeps(paid("CANCELLED"), over); return { result: handleAdminPaymentRefunded("pay-1", m.deps), touched: () => m.transactions() + m.log.steps.length };
    };
    const forbidden = run({ requireAdmin: async () => null });
    const res403 = await forbidden.result;
    assert.equal(res403.status, 403, kind);
    assert.deepEqual(await res403.json(), { error: "İcazə yoxdur", code: "FORBIDDEN" });
    assert.equal(forbidden.touched(), 0);
    const crossSite = run({ csrf: () => new Response("x", { status: 403 }) });
    assert.equal((await crossSite.result).status, 403);
    assert.equal(crossSite.touched(), 0);
    const limited = run({ allow: () => false });
    assert.equal((await limited.result).status, 429, `${kind}: rate limited`);
    assert.equal(limited.touched(), 0);
    const badId = kind === "check" ? await handleAdminPaymentCheck("../x", checkDeps().deps) : await handleAdminPaymentRefunded("a b", markDeps(paid("CANCELLED")).deps);
    assert.equal(badId.status, 404);
  }
  // Rate-limit budgets and scopes.
  assert.deepEqual(ADMIN_PAYMENT_CHECK_RATE_LIMIT, { limit: 20, windowMs: 60_000 });
  assert.deepEqual(ADMIN_PAYMENT_REFUND_MARK_RATE_LIMIT, { limit: 20, windowMs: 60_000 });
});

test("(2) mark: capped body (413), only an object or nothing (400); the routes pin CSRF, ADMIN, scope and the cap", async () => {
  const tooLarge = markDeps(paid("CANCELLED"), { readBody: async () => { throw new Error("BODY_TOO_LARGE"); } });
  const res413 = await handleAdminPaymentRefunded("pay-1", tooLarge.deps);
  assert.equal(res413.status, 413);
  assert.equal((await res413.json()).code, "PAYLOAD_TOO_LARGE");
  assert.equal(tooLarge.transactions(), 0);
  for (const body of [[1], "x", 5]) {
    const m = markDeps(paid("CANCELLED"), { readBody: async () => body });
    assert.equal((await handleAdminPaymentRefunded("pay-1", m.deps)).status, 400);
    assert.equal(m.transactions(), 0);
  }
  const broken = markDeps(paid("CANCELLED"), { readBody: async () => { throw new SyntaxError("bad json"); } });
  assert.equal((await handleAdminPaymentRefunded("pay-1", broken.deps)).status, 400);

  const check = code(CHECK_ROUTE), mark = code(MARK_ROUTE);
  for (const [route, scope, budget] of [[check, "admin-payment-check", "ADMIN_PAYMENT_CHECK_RATE_LIMIT"], [mark, "admin-payment-refunded", "ADMIN_PAYMENT_REFUND_MARK_RATE_LIMIT"]] as const) {
    assert.match(route, /requireAdmin: \(\) => requireRole\("ADMIN"\)/);
    assert.match(route, /csrf: \(\) => csrfRejection\(request\)/);
    assert.match(route, new RegExp(`allowAdminRequest\\("${scope}", adminId, request\\.headers, ${budget}\\)`));
    assert.deepEqual([...route.matchAll(/^export (?:async function|const) (\w+)/gm)].map((m) => m[1]), ["dynamic", "POST"], "POST only");
  }
  assert.match(mark, /readBody: \(\) => readJsonCapped\(request, JSON_BODY_LIMITS\.small\)/);
  assert.match(mark, /transaction: \(fn\) => prisma\.\$transaction\(\(tx\) => fn\(tx\)\)/);
  // Later scopes (DEVICES-1 "admin-user-devices") may follow the two payment scopes.
  assert.match(read("lib/admin-request-limit.ts"), /\| "admin-payment-check" \| "admin-payment-refunded"( \| "[a-z-]+")*, adminId/);
});

// ------------------------------------------------------------------------------------------------ (3) the mark

test("(3) mark: PAID + CANCELLED or RETURNED store order -> REFUNDED once, one audit row with ids and amount only", async () => {
  for (const storeOrderStatus of ["CANCELLED", "RETURNED"]) {
    const payment = paid(storeOrderStatus);
    const m = markDeps(payment);
    const before = fetchCalls;
    const response = await handleAdminPaymentRefunded("pay-1", m.deps);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "REFUNDED", label: "Geri qaytarılıb", changed: true });
    assert.equal(payment.status, "REFUNDED");
    assert.equal(m.transactions(), 1, "one transaction");
    // Lock first, then read, then the guarded update, then the audit row: all on the same transaction client.
    assert.deepEqual(m.log.steps.map((step) => step.split(":")[0]), ["lock", "find", "update", "audit"]);
    assert.match(m.log.steps[0], /^lock:SELECT "id" FROM "Payment" WHERE "id" = \? FOR UPDATE:pay-1$/);
    assert.deepEqual(m.log.audits, [{
      actorId: "admin-1", action: "ADMIN_PAYMENT_MARKED_REFUNDED", entityType: "Payment", entityId: "pay-1",
      metadata: { paymentId: "pay-1", storeOrderId: "so-1", amount: "42.90", adminId: "admin-1" },
    }]);
    assert.equal(fetchCalls, before, "never calls Epoint (or anything else)");
    // Idempotent: a second click changes nothing and writes no second audit row.
    const again = fakeTx(payment);
    const second = await handleAdminPaymentRefunded("pay-1", { ...m.deps, transaction: async (fn) => fn(again.tx) });
    assert.equal(second.status, 200);
    assert.deepEqual(await second.json(), { status: "REFUNDED", label: "Geri qaytarılıb", changed: false });
    assert.deepEqual(again.log.steps.map((step) => step.split(":")[0]), ["lock", "find"]);
    assert.equal(again.log.audits.length, 0);
  }
});

test("(3) mark: refused (409) for any other state; a missing payment is 404; nothing changes", async () => {
  const refused: FakePayment[] = [
    paid("CONFIRMED"), paid("DELIVERED"), paid("PENDING"),
    paid(null), // an older order-level payment: no store order to tie the refund to
    paid("CANCELLED", { status: "PENDING" }), paid("CANCELLED", { status: "FAILED" }), paid("RETURNED", { status: "AUTHORIZED" }),
  ];
  for (const payment of refused) {
    const status = payment.status;
    const m = markDeps(payment);
    const response = await handleAdminPaymentRefunded("pay-1", m.deps);
    assert.equal(response.status, 409, `${status}/${payment.storeOrder?.status ?? "legacy"}`);
    assert.deepEqual(await response.json(), { error: "Əməliyyat tamamlana bilmədi.", code: "NOT_ALLOWED" });
    assert.equal(payment.status, status);
    assert.ok(!m.log.steps.includes("update") && m.log.audits.length === 0);
  }
  const missing = markDeps(null);
  assert.equal((await handleAdminPaymentRefunded("pay-1", missing.deps)).status, 404);
  // A lost race (someone else changed it between read and write) is "already", never a second audit row.
  const raced = fakeTx(paid("CANCELLED"));
  raced.tx.payment.updateMany = async () => ({ count: 0 });
  assert.deepEqual(await markPaymentRefunded(raced.tx, { paymentId: "pay-1", adminId: "admin-1" }), { kind: "ALREADY" });
  assert.equal(raced.log.audits.length, 0);
  // The page offers the button by the same rule.
  assert.equal(refundMarkAllowed({ status: "PAID", storeOrderId: "so-1", storeOrderStatus: "RETURNED" }), true);
  assert.equal(refundMarkAllowed({ status: "PAID", storeOrderId: null, storeOrderStatus: null }), false);
  assert.equal(refundMarkAllowed({ status: "REFUNDED", storeOrderId: "so-1", storeOrderStatus: "CANCELLED" }), false);
  // The mark's code never reaches Epoint: no fetch, no Epoint module in the route or the mark.
  const markCode = code(MARK_ROUTE) + code(LIB).slice(code(LIB).indexOf("export async function markPaymentRefunded"));
  assert.doesNotMatch(markCode, /fetch\(|checkRemote|epoint-(?:protocol|split|checkout|config)|requestEpoint/i);
});

// ------------------------------------------------------------------------------------------------ (4) the check

test("(4) check with Epoint off: the stored status, no Epoint call, no fetch; audited", async () => {
  const before = fetchCalls;
  const { deps, log } = checkDeps();
  const response = await handleAdminPaymentCheck("pay-1", deps);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "PENDING", label: "Gözləyir", epointAsked: false });
  assert.equal(log.remote, 0);
  assert.equal(log.loads, 1);
  assert.equal(fetchCalls, before);
  assert.deepEqual(log.audits, [{ actorId: "admin-1", paymentId: "pay-1", metadata: { paymentId: "pay-1", storeOrderId: "so-1", statusBefore: "PENDING", statusAfter: "PENDING", epointAsked: "no", result: "STORED" } }]);
  // The route decides "off" with the existing config reader, and asks with the existing one-payment check.
  assert.match(code(CHECK_ROUTE), /epointEnabled: \(\) => readEpointConfig\(\) !== null/);
  assert.match(code(CHECK_ROUTE), /checkRemote: \(id\) => checkRemotePayment\(id\)/);
  assert.match(code(CHECK_ROUTE), /action: ADMIN_PAYMENT_STATUS_CHECKED, entityType: "Payment", entityId: id, metadata/);
});

test("(4) check with Epoint on: asks once only for an open try; an error is 502 and audited", async () => {
  let status = "PENDING";
  const on = checkDeps({ epointEnabled: () => true, loadPayment: async (id) => ({ id, status, providerReference: "te-real-tx", storeOrderId: "so-1" }), checkRemote: async () => { status = "PAID"; return "PAID"; } });
  const response = await handleAdminPaymentCheck("pay-1", on.deps);
  assert.deepEqual(await response.json(), { status: "PAID", label: "Ödənilib", epointAsked: true });
  assert.equal(on.log.audits[0].metadata.statusAfter, "PAID");
  // Not open: a claim, no reference, or not PENDING -> nobody is asked.
  for (const payment of [{ status: "PENDING", providerReference: "claim:x" }, { status: "PENDING", providerReference: null }, { status: "PAID", providerReference: "te-real-tx" }]) {
    const c = checkDeps({ epointEnabled: () => true, loadPayment: async (id) => ({ id, storeOrderId: null, ...payment }) });
    const answer = await (await handleAdminPaymentCheck("pay-1", c.deps)).json();
    assert.equal(answer.epointAsked, false);
    assert.equal(c.log.remote, 0);
    assert.equal(c.log.audits[0].metadata.storeOrderId, undefined, "no store order id for an order-level payment");
  }
  const failing = checkDeps({ epointEnabled: () => true, checkRemote: async () => "ERROR" });
  const res502 = await handleAdminPaymentCheck("pay-1", failing.deps);
  assert.equal(res502.status, 502);
  assert.deepEqual(await res502.json(), { error: "Ödəniş yoxlanılmadı", code: "EPOINT_STATUS_UNCONFIRMED" });
  assert.equal(failing.log.audits[0].metadata.result, "ERROR");
  const throwing = checkDeps({ epointEnabled: () => true, checkRemote: async () => { throw new Error("boom"); } });
  assert.equal((await handleAdminPaymentCheck("pay-1", throwing.deps)).status, 502);
  const missing = checkDeps({ loadPayment: async () => null });
  assert.equal((await handleAdminPaymentCheck("pay-1", missing.deps)).status, 404);
  assert.equal(missing.log.audits.length, 0);
});

// ------------------------------------------------------------------------------------------------ fake database for the overview

type Call = { model: string; op: string; args: Record<string, unknown> };
function fakeDb(input: {
  flagged?: Array<{ entityId: string; action: string }>;
  refund?: Array<{ id: string }>;
  started?: Array<{ id: string; createdAt: Date }>;
  starts?: Array<{ entityId: string; createdAt: Date }>;
  page?: Array<Record<string, unknown>>;
  total?: number;
  audits?: Array<Record<string, unknown>>;
}) {
  const calls: Call[] = [];
  const record = (model: string, op: string, args: Record<string, unknown>) => { calls.push({ model, op, args }); };
  const db = {
    auditLog: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        record("auditLog", "findMany", args);
        if (args.where.OR) return input.audits ?? [];
        if (args.where.action === SPLIT_AUDIT.attemptStarted) return input.starts ?? [];
        return input.flagged ?? [];
      },
    },
    payment: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        record("payment", "findMany", args);
        if (args.where.status === "PAID" && args.where.OR) return input.refund ?? [];
        if (args.where.status === "PENDING" && args.where.providerReference) return input.started ?? [];
        return input.page ?? [];
      },
      count: async (args: Record<string, unknown>) => { record("payment", "count", args); return input.total ?? (input.page ?? []).length; },
    },
    store: { findMany: async (args: Record<string, unknown>) => { record("store", "findMany", args); return [{ id: "st-1", name: "Mağaza A" }]; } },
  };
  return { db, calls };
}

const pageRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, orderId: `ord${id}`, storeOrderId: `so-${id}`, status: "PAID", amount: D("42.90"), sellerAmount: D("38.61"), platformAmount: D("4.29"), currency: "AZN",
  createdAt: minutesAgo(5), providerReference: "te-SECRETREF-1", storeOrder: { status: "CONFIRMED", store: { id: "st-1", name: "Mağaza A" } }, ...extra,
});

// ------------------------------------------------------------------------------------------------ (5) attention rules

test("(5) attention: mismatch / duplicate audit rows, PAID on a cancelled or returned store order, a try older than 30 min", async () => {
  const { db, calls } = fakeDb({
    flagged: [{ entityId: "p-mis", action: SPLIT_AUDIT.amountMismatch }, { entityId: "p-dup", action: SPLIT_AUDIT.duplicatePaid }, { entityId: "p-dup", action: SPLIT_AUDIT.duplicatePaid }],
    refund: [{ id: "p-ref" }],
    started: [{ id: "p-old", createdAt: minutesAgo(90) }, { id: "p-young", createdAt: minutesAgo(90) }, { id: "p-legacy", createdAt: minutesAgo(31) }, { id: "p-fresh", createdAt: minutesAgo(10) }],
    // Latest start first (the query orders by createdAt desc): p-young restarted 5 minutes ago.
    starts: [{ entityId: "p-young", createdAt: minutesAgo(5) }, { entityId: "p-old", createdAt: minutesAgo(31) }, { entityId: "p-young", createdAt: minutesAgo(80) }],
  });
  const reasons = await attentionReasons(db, NOW);
  assert.deepEqual(Object.fromEntries(reasons), { "p-mis": ["AMOUNT_MISMATCH"], "p-dup": ["DUPLICATE_PAID"], "p-ref": ["REFUND_NEEDED"], "p-old": ["STALE_TRY"], "p-legacy": ["STALE_TRY"] });
  assert.equal(STALE_TRY_MS, 30 * 60_000);
  // The where shapes: REFUNDED is never "refund needed"; claims are not tries; everything bounded.
  const [flagged, refund, started, starts] = calls;
  assert.deepEqual(flagged.args, { where: { action: { in: [SPLIT_AUDIT.amountMismatch, SPLIT_AUDIT.duplicatePaid] }, entityType: "Payment" }, select: { entityId: true, action: true }, orderBy: { createdAt: "desc" }, take: 500 });
  assert.deepEqual(refund.args, {
    where: { status: "PAID", OR: [
      { storeOrder: { status: { in: ["CANCELLED", "RETURNED"] } } },
      { storeOrderId: null, order: { storeOrders: { some: { status: { in: ["CANCELLED", "RETURNED"] } } } } },
    ] },
    select: { id: true }, orderBy: { createdAt: "desc" }, take: 500,
  });
  assert.deepEqual(started.args, { where: { status: "PENDING", providerReference: { not: null }, NOT: { providerReference: { startsWith: "claim:" } } }, select: { id: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 500 });
  assert.deepEqual(starts.args, { where: { action: SPLIT_AUDIT.attemptStarted, entityType: "Payment", entityId: { in: ["p-old", "p-young", "p-legacy", "p-fresh"] } }, select: { entityId: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 2000 });
  // No open tries: no fourth query.
  const quiet = fakeDb({});
  await attentionReasons(quiet.db, NOW);
  assert.equal(quiet.calls.length, 3);
});

test("(5) filters: chips, store, order-number search (escaped), page; unknown values ignored", () => {
  assert.deepEqual(parseAdminPaymentQuery({}), { filter: null, storeId: null, q: "", page: 1 });
  assert.deepEqual(parseAdminPaymentQuery({ status: "ATTENTION", store: "st-1", q: " #AB12CD34 ", page: "3" }), { filter: "ATTENTION", storeId: "st-1", q: "AB12CD34", page: 3 });
  assert.deepEqual(parseAdminPaymentQuery({ status: "AUTHORIZED", store: "x y", q: "a", page: "-1" }), { filter: null, storeId: null, q: "", page: 1 });
  assert.deepEqual(adminPaymentsWhere(parseAdminPaymentQuery({}), ["x"]), {});
  assert.deepEqual(adminPaymentsWhere(parseAdminPaymentQuery({ status: "ATTENTION" }), ["p1", "p2"]), { AND: [{ id: { in: ["p1", "p2"] } }] });
  assert.deepEqual(adminPaymentsWhere(parseAdminPaymentQuery({ status: "REFUNDED", store: "st-1", q: "AB_1%" }), []), { AND: [
    { status: "REFUNDED" }, { storeOrder: { storeId: "st-1" } }, { orderId: { contains: "ab\\_1\\%", mode: "insensitive" } },
  ] });
});

// ------------------------------------------------------------------------------------------------ (6) bounded

test("(6) one page = a fixed number of bounded queries, whatever the page holds (no N+1)", async () => {
  const shapes: string[][] = [];
  for (const size of [1, ADMIN_PAYMENTS_PAGE_SIZE]) {
    const rows = Array.from({ length: size }, (_, index) => pageRow(`p${index}`));
    const { db, calls } = fakeDb({ page: rows, total: 60, started: [{ id: "p0", createdAt: minutesAgo(40) }] });
    const result = await loadAdminPayments(db, parseAdminPaymentQuery({ page: "2" }), NOW);
    assert.equal(result.items.length, size);
    assert.equal(result.total, 60);
    shapes.push(calls.map((call) => `${call.model}.${call.op}`));
    for (const call of calls) if (call.op === "findMany") assert.ok(typeof call.args.take === "number" && (call.args.take as number) <= ADMIN_PAYMENTS_SCAN_LIMIT * 4, `${call.model}.findMany is bounded`);
    const list = calls.find((call) => call.model === "payment" && call.op === "findMany" && "skip" in call.args)!;
    assert.equal(list.args.take, 25);
    assert.equal(list.args.skip, 25);
    assert.deepEqual(list.args.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
    // The page's audit rows: ONE query for all rows of the page.
    const audit = calls.filter((call) => call.model === "auditLog" && (call.args.where as { OR?: unknown }).OR);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].args.take, 500);
  }
  assert.deepEqual(shapes[0], shapes[1], "same queries for 1 row and for 25 rows");
  assert.equal(shapes[0].length, 8);
  // Schema: the new index serves "newest first, optionally one status".
  assert.match(read("prisma/schema.prisma"), /@@index\(\[storeOrderId, status\]\)\n {2}\/\/\/ EPOINT-F: [^\n]+\n {2}@@index\(\[status, createdAt\]\)\n\}/);
});

// ------------------------------------------------------------------------------------------------ (7) rendered page

const fakeRouter = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };

test("(7) the rendered page: columns, links, legacy row, reasons, audit details; never card mask, rrn, keys, data or signature", async () => {
  const leaky = { card_mask: "416973******1234", cardMask: "5555XXXXXXXX4444", rrn: "RRN998877665544", data: "ZGF0YS1ibG9iLXZhbHVl", signature: "SIGNATUREVALUE123", private_key: "PRIVATEKEYVALUE", public_key: "i000000777", bankCode: "B-00", traceId: "trace-abc.1", amountMatched: "yes" };
  const rows = [
    pageRow("p1", { storeOrder: { status: "CANCELLED", store: { id: "st-1", name: "Mağaza A" } } }),
    pageRow("p2", { storeOrderId: null, storeOrder: null, status: "PENDING", sellerAmount: null, platformAmount: null, providerReference: "claim:abc" }),
  ];
  const { db } = fakeDb({
    page: rows, refund: [{ id: "p1" }],
    audits: [
      { action: SPLIT_AUDIT.paid, entityType: "Payment", entityId: "p1", createdAt: minutesAgo(30), metadata: leaky },
      { action: SPLIT_AUDIT.amountMismatch, entityType: "Payment", entityId: "p1", createdAt: minutesAgo(29), metadata: { bankCode: "<script>x</script>", traceId: "x".repeat(81) } },
    ],
  });
  (globalThis as { prisma?: unknown }).prisma = db;
  const { renderPayments } = await import("../app/admin/_sections/payments");
  const element = await renderPayments({ sp: {}, q: "", pageQuery: "", shell: (node: React.ReactNode) => node } as never);
  const html = renderToStaticMarkup(h(AppRouterContext.Provider, { value: fakeRouter as never }, element as React.ReactElement));
  for (const label of Object.values(ADMIN_PAYMENTS_TEXT.columns)) assert.ok(html.includes(`>${label}</th>`), label);
  for (const chip of Object.values(ADMIN_PAYMENTS_TEXT.chips)) assert.ok(html.includes(`>${chip}</a>`), chip);
  assert.ok(html.includes(`href="/admin/orders/ordp1"`) && html.includes(`href="/admin/stores/st-1"`));
  assert.ok(html.includes("42.90 ₼") && html.includes("38.61 ₼") && html.includes("4.29 ₼"));
  assert.ok(html.includes(">—<"), "legacy row: no store, no shares");
  assert.ok(html.includes(CANCELLATION_TEXT.refundPending), "reason shown");
  assert.equal((html.match(new RegExp(ADMIN_PAYMENTS_TEXT.markRefunded, "g")) ?? []).length, 1, "mark offered only for the PAID + cancelled row");
  assert.equal((html.match(new RegExp(ADMIN_PAYMENTS_TEXT.check, "g")) ?? []).length, 2);
  assert.ok(html.includes(`${auditActionLabel(SPLIT_AUDIT.paid)} · `) && html.includes(" · B-00 · yes · trace-abc.1<"), "safe audit fields only, in order");
  for (const value of [...Object.values(leaky).filter((v) => !["B-00", "trace-abc.1", "yes"].includes(v)), "SECRETREF", "<script>", "x".repeat(81), "card_mask", "cardMask", "rrn", "signature", "private_key"]) {
    assert.ok(!html.includes(value), `never rendered: ${value}`);
  }
  // The view helper's allow-list, directly.
  assert.deepEqual(paymentAuditView({ action: "X", createdAt: NOW, metadata: leaky }).fields, ["B-00", "yes", "trace-abc.1"]);
  assert.deepEqual(paymentAuditView({ action: "X", createdAt: NOW, metadata: ["B-00"] }).fields, []);
  // The list select never reads card or bank secrets.
  assert.doesNotMatch(code(LIB), /cardMask|card_mask|rrn|signature|privateKey|private_key|metadata: \{ select/i);
  delete (globalThis as { prisma?: unknown }).prisma;
});

// ------------------------------------------------------------------------------------------------ (8) text scanner

test("(8) the new files add no text beyond the approved and reused ones; no attribute text; no inline JSX text", () => {
  const approved = new Set<string>([...Object.values(ADMIN_PAYMENTS_TEXT).flatMap((value) => typeof value === "string" ? [value] : Object.values(value)), ...Object.values(ADMIN_PAYMENTS_EXISTING_TEXT)]);
  const LETTER = /[A-Za-zƏəÖöÜüĞğİıŞşÇç]/;
  const technical = (literal: string) => {
    const bare = literal.replace(/\$\{[^}]*\}/g, "");
    return /^[a-z0-9\s:/[\].#·_-]*$/.test(bare) || /^[A-Z_]+$/.test(bare) || ["use client", "Content-Type", "application/json", "POST", "az-AZ", "Asia/Baku"].includes(bare);
  };
  for (const file of [TEXTS, PAGE, ACTIONS]) {
    const source = code(file).replace(/^import [\s\S]*? from "[^"]+";$/gm, "");
    const literals = [...source.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2]).filter((literal) => LETTER.test(literal));
    for (const literal of literals) assert.ok(technical(literal) || approved.has(literal), `${file}: unexpected text "${literal}"`);
    assert.doesNotMatch(source, /\s(?:aria-label|alt|title|placeholder)="/, `${file}: no attribute text`);
    if (file.endsWith(".tsx")) assert.doesNotMatch(source, /(?<!=)>([^<>{}]*[A-Za-zƏəÖöÜüĞğİıŞşÇç][^<>{}]*)</, `${file}: no inline JSX text`);
  }
  // The server lib holds no text of its own (it re-exports the text module).
  const lib = code(LIB).replace(/^import [\s\S]*? from "[^"]+";$/gm, "");
  assert.doesNotMatch(lib, /[ƏəÖöÜüĞğİıŞşÇç]/);
  // The client component imports only browser-safe modules.
  assert.deepEqual([...read(ACTIONS).matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]), ["react", "@/components/use-fresh-page", "@/lib/admin-payments-text", "@/components/admin-ui/confirm-dialog", "@/components/admin-ui/styles"]);
  assert.doesNotMatch(read(TEXTS), /^import /m);
  // The confirm uses the shared dialog, danger style, the approved text; the mark posts "{}" (within the body cap).
  assert.match(code(ACTIONS), /await confirm\(\{ message: T\.confirmRefunded, danger: true \}\)/);
  assert.match(code(ACTIONS), /body: "\{\}"/);
});

// ------------------------------------------------------------------------------------------------ (9) refund-needed consistency

test("(9) REFUNDED is no longer refund needed: the B2 reader and the refunds list query", () => {
  const cancelled = { id: "so-1", status: "CANCELLED" };
  assert.equal(storeOrderRefundNeeded([{ status: "PAID", storeOrderId: "so-1" }], cancelled), true);
  assert.equal(storeOrderRefundNeeded([{ status: "REFUNDED", storeOrderId: "so-1" }], cancelled), false);
  // The refunds list (/admin/refunds) selects with storeOrderPaidWhere(): PAID only, so a REFUNDED payment drops out.
  assert.match(read("app/admin/_sections/refunds.tsx"), /where: \{ status: "CANCELLED", \.\.\.storeOrderPaidWhere\(\) \},/);
  assert.deepEqual(storeOrderPaidWhere().OR[0], { payments: { some: { status: "PAID" } } });
  // And the overview's own "refund needed" reason reads PAID only (pinned in (5)).
});

// ------------------------------------------------------------------------------------------------ (10) checkout

const props = (epointEnabled: boolean) => ({ addresses: [], cities: [{ id: "c1", name: "Bakı" }], stores: [{ id: "s1", name: "Mağaza A", cityId: "c1", cityName: "Bakı", subtotal: 20, deliveryRule: null, deliveryNote: null, confirmDelivery: null, items: [{ id: "i1", productId: "p1", unavailableReason: null, name: "Məhsul", quantity: 1, unitPrice: 20, basePrice: 20, campaignName: null, lineTotal: 20 }] }], total: 20, customerName: "Aysel", email: "a@example.test", epointEnabled });
const renderCheckout = (on: boolean) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: fakeRouter as never }, h(CheckoutForm, props(on))));

test("(10) checkout: ON shows \"Ödəniş\" and \"Ödəniş seçilib\"; OFF is byte-identical to main", () => {
  assert.equal(CHECKOUT_EPOINT_TEXT.heading, "Ödəniş");
  assert.equal(CHECKOUT_EPOINT_TEXT.selected, "Ödəniş seçilib");
  const on = renderCheckout(true), off = renderCheckout(false);
  assert.ok(on.includes(">Ödəniş seçilib<") && on.includes(">Ödəniş<"), "ON: new pill and heading");
  assert.ok(!on.includes("Epoint seçilib") && !/>Epoint</.test(on), "ON: old words gone");
  assert.ok(off.includes("Onlayn ödəniş bağlıdır") && off.includes("Ödəniş provayderi qoşulmayıb"), "OFF: today's texts");
  assert.ok(!off.includes("Ödəniş seçilib"));
  // Byte-identical OFF: main's component with only F's two ON expressions swapped back IS this file.
  // SIZE-1 S1 (a later task) added the chosen variant line to the checkout review: undone before comparing.
  const now = checkoutBeforeDeliveryOut()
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
    .replace("{/* EPOINT-HARDEN-1 (G8): only while Epoint is enabled, delivery fee above 0, goods payable online. */}{checkoutOnlineSplitLine(epointEnabled,store)&&<p data-checkout-online-split=\"\" className=\"mt-1 text-xs text-fg-secondary\">{checkoutOnlineSplitLine(epointEnabled,store)}</p>}", ""), before = old("components/checkout-form.tsx");
  if (before) {
    const restored = now
      .replace("useState(epointEnabled?CHECKOUT_EPOINT_TEXT.selected:", "useState(epointEnabled?\"Epoint seçilib\":")
      .replace("{epointEnabled?CHECKOUT_EPOINT_TEXT.heading:", "{epointEnabled?\"Epoint\":");
    assert.equal(restored, before, "only the Epoint-ON branches changed");
  }
});

// ------------------------------------------------------------------------------------------------ nav, migration, scope

test("nav: \"Ödənişlər\" in the Satış group, after Qaytarılma sorğuları; refunds stays hidden; /admin stays out of robots", () => {
  const sales = ADMIN_NAV_GROUPS.find((group) => group.id === "sales")!;
  const hrefs = sales.items.map(([href]) => href);
  assert.equal(hrefs.indexOf("/admin/payments"), hrefs.indexOf("/admin/returns") + 1);
  assert.equal(sales.items.find(([href]) => href === "/admin/payments")![1], "Ödənişlər");
  assert.deepEqual([...ADMIN_HIDDEN_ROUTES], ["/admin/refunds"]);
  assert.equal(activeAdminNavHref("/admin/payments"), "/admin/payments");
  assert.match(code("app/admin/_sections/index.ts"), /match: \(\{ route \}\) => route==="payments", render: renderPayments/);
  assert.doesNotMatch(read("app/robots.ts"), /\/admin/);
});

test("migration: one additive index, IF NOT EXISTS, nothing else; content pinned", () => {
  const sql = read(MIGRATION);
  const statements = sql.split("\n").filter((line) => line.trim() && !line.startsWith("--"));
  assert.deepEqual(statements, ['CREATE INDEX IF NOT EXISTS "Payment_status_createdAt_idx" ON "Payment"("status", "createdAt");']);
  assert.equal(createHash("sha256").update(sql).digest("hex"), "6fa8398e98c3fbeec758fd0cbd92688b2a93c1a96309cd2ced678858c5a204c5");
});

test("scope: EPOINT-F commits touch only the listed files; no payment start/settlement change", (t) => {
  let commits: string[];
  // "^EPOINT-F " with the space: EPOINT-F's own subjects ("EPOINT-F tests: ..."), not later "EPOINT-FIX-1 ..." commits.
  try { commits = execFileSync("git", ["log", "--format=%H", "--grep=^EPOINT-F ", `${BASE_COMMIT}..HEAD`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean); } catch { t.skip("no git history here"); return; }
  if (commits.length === 0) { t.skip("EPOINT-F not committed yet"); return; }
  const allowed = new Set([
    "prisma/schema.prisma", MIGRATION, LIB, TEXTS, PAGE, ACTIONS, CHECK_ROUTE, MARK_ROUTE,
    "lib/admin-nav.ts", "lib/admin-request-limit.ts", "lib/audit-action-labels.ts", "lib/payments/store-order-pay.ts", "components/checkout-form.tsx", "package.json",
  ]);
  const changed = new Set(commits.flatMap((sha) => execFileSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", sha], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean)));
  for (const file of changed) assert.ok(allowed.has(file) || /^scripts\/[\w.-]+\.test\.(?:ts|mjs)$/.test(file), `unexpected file ${file}`);
  for (const file of changed) assert.doesNotMatch(file, /^(?:lib\/payments\/epoint-|lib\/order-expiry-runtime|app\/api\/payments\/|app\/admin\/_sections\/refunds)/, `${file} must stay untouched`);
});
