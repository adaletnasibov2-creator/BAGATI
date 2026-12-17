/**
 * EPOINT-B2: every "is it paid" reader works per STORE ORDER. No payment flow change; Epoint stays off.
 * No network and no database (in-memory fakes with injected transactions).
 * (a) the shared helper: truth table, order summary, lines, SQL fragments; (b) older orders behave exactly as before;
 * (c) DELIVERED rule and the store-only cancel; (d) cancellation rules; (e) expiry per store order;
 * (f) seller list / finance, customer list, admin; (g) no reader checks the order's payments directly; (h) scope.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  anyStoreOrderPaid, hasPendingStoreOrderPayment, hasStartedStoreOrderPayment, hasStoreOrderPaymentClaim, isLegacyOrderPayments, isStoreOrderPaid,
  loadStoreOrderPaid, mostDecisivePaymentStatus, orderPaymentLines, PAID_PAYMENT_SELECT, paymentsOfStoreOrder, storeNameOfPayment, storeOrderNotPaidWhere,
  storeOrderPaidWhere, storeOrderPaymentStatus, storeOrderPaymentStatuses, storeOrderRefundNeeded, summarizeOrderPayments, type PaidPayment,
} from "../lib/payments/store-order-paid";
import { OrderFulfillmentError, transitionAdminOrder, transitionVendorStoreOrder, cancelStoreOrderLocked } from "../lib/order-fulfillment";
import { canCancelOrderDirectly, canRequestStoreOrderCancellation, isCancellationStoreOrderPaid, isOrderPaid, orderCancellationView, refundNeeded, type CancellationOrder } from "../lib/order-cancellation";
import { decideOrderExpiry, decideStoreOrderExpiry, planOrderExpiry, type ExpiryOrder } from "../lib/order-expiry";
import { summarizeVendorFinance } from "../lib/vendor-finance";
import { summarizePaymentStatus } from "../lib/vendor-order-search";
import { listCustomerOrderPage } from "../lib/customer-order-pagination";
import { paymentStatusLabel } from "../lib/order-status";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const NOW = new Date("2026-12-01T12:00:00.000Z");

// One order paid per store: store A's payment PAID, store B's PENDING. And an older order with one order-level row.
const MIXED: PaidPayment[] = [{ status: "PAID", storeOrderId: "soA", providerReference: "te1" }, { status: "PENDING", storeOrderId: "soB", providerReference: null }];
const legacy = (...statuses: string[]): PaidPayment[] => statuses.map((status) => ({ status, storeOrderId: null, providerReference: null }));

// ------------------------------------------------------------------------------------------------ (a) helper

test("(a) truth table: own PAID, own PENDING, older order-level PAID, older none, mixed order", () => {
  // Own payment PAID / PENDING.
  assert.equal(isStoreOrderPaid([{ status: "PAID", storeOrderId: "soA" }], "soA"), true);
  assert.equal(isStoreOrderPaid([{ status: "PENDING", storeOrderId: "soA" }], "soA"), false);
  // Mixed order: A paid, B pending. B is never paid because of A.
  assert.deepEqual([isStoreOrderPaid(MIXED, "soA"), isStoreOrderPaid(MIXED, "soB")], [true, false]);
  assert.deepEqual([storeOrderPaymentStatuses(MIXED, "soA"), storeOrderPaymentStatuses(MIXED, "soB")], [["PAID"], ["PENDING"]]);
  assert.deepEqual([storeOrderPaymentStatus(MIXED, "soA"), storeOrderPaymentStatus(MIXED, "soB")], ["PAID", "PENDING"]);
  // A store order of a per-store order without its own row is not paid and has no status.
  assert.deepEqual([isStoreOrderPaid(MIXED, "soC"), storeOrderPaymentStatus(MIXED, "soC"), storeOrderPaymentStatuses(MIXED, "soC")], [false, null, []]);
  // Older order: the order-level payment speaks for every store order.
  assert.deepEqual([isStoreOrderPaid(legacy("PAID"), "soA"), isStoreOrderPaid(legacy("PAID"), "soB")], [true, true]);
  assert.deepEqual([isStoreOrderPaid(legacy("PENDING"), "soA"), isStoreOrderPaid(legacy(), "soA")], [false, false]);
  assert.deepEqual([isStoreOrderPaid(legacy("FAILED", "PAID"), "soA"), isStoreOrderPaid(legacy("FAILED", "PENDING"), "soA")], [true, false]);
  // What counts as an older order: no row with a storeOrderId (also no rows at all).
  assert.deepEqual([isLegacyOrderPayments(legacy("PAID")), isLegacyOrderPayments([]), isLegacyOrderPayments(MIXED), isLegacyOrderPayments([{ status: "PAID" }])], [true, true, false, true]);
  assert.deepEqual(paymentsOfStoreOrder(MIXED, "soB"), [MIXED[1]]);
  assert.deepEqual(paymentsOfStoreOrder(legacy("FAILED", "PAID"), "soB").map((row) => row.status), ["FAILED", "PAID"]);
});

test("(a) started / pending / claim, refund needed, any part paid", () => {
  const rows: PaidPayment[] = [
    { status: "PENDING", storeOrderId: "soA", providerReference: "te000000001" },
    { status: "PENDING", storeOrderId: "soB", providerReference: "claim:abc-00000000" },
    { status: "PENDING", storeOrderId: "soC", providerReference: null },
    { status: "FAILED", storeOrderId: "soD", providerReference: null },
  ];
  assert.deepEqual(["soA", "soB", "soC", "soD"].map((id) => hasPendingStoreOrderPayment(rows, id)), [true, true, true, false]);
  assert.deepEqual(["soA", "soB", "soC", "soD"].map((id) => hasStartedStoreOrderPayment(rows, id)), [true, true, false, false]);
  assert.deepEqual(["soA", "soB", "soC", "soD"].map((id) => hasStoreOrderPaymentClaim(rows, id)), [false, true, false, false]);
  // Refund needed: cancelled AND itself paid. Cancelled + pending / failed = nothing; open + paid = nothing.
  assert.equal(storeOrderRefundNeeded(MIXED, { id: "soA", status: "CANCELLED" }), true);
  assert.equal(storeOrderRefundNeeded(MIXED, { id: "soB", status: "CANCELLED" }), false, "B was never paid: no refund flag although A is paid");
  assert.equal(storeOrderRefundNeeded(MIXED, { id: "soA", status: "CONFIRMED" }), false);
  assert.equal(storeOrderRefundNeeded(MIXED, { id: "soA", status: "RETURNED" }), false, "returns have their own flow");
  assert.equal(storeOrderRefundNeeded(legacy("PAID"), { id: "soB", status: "CANCELLED" }), true, "older order: as before");
  assert.equal(storeOrderRefundNeeded(legacy("PENDING"), { id: "soB", status: "CANCELLED" }), false);
  assert.deepEqual([anyStoreOrderPaid(MIXED, [{ id: "soA" }, { id: "soB" }]), anyStoreOrderPaid(MIXED, [{ id: "soB" }]), anyStoreOrderPaid(legacy("PAID"), []), anyStoreOrderPaid(legacy("PENDING"), [{ id: "soA" }])], [true, false, true, false]);
  assert.deepEqual([mostDecisivePaymentStatus(["FAILED", "PENDING"]), mostDecisivePaymentStatus(["PENDING", "PAID"]), mostDecisivePaymentStatus(["PAID", "REFUNDED"]), mostDecisivePaymentStatus([])], ["PENDING", "PAID", "REFUNDED", null]);
});

test("(a) order summary: per store order list and ONE overall status with existing words only", () => {
  const two = [{ id: "soA", status: "NEW" }, { id: "soB", status: "NEW" }];
  const mixed = summarizeOrderPayments(MIXED, two);
  assert.equal(mixed.legacy, false);
  assert.deepEqual(mixed.storeOrders.map((row) => [row.storeOrderId, row.status, row.paid, row.pending, row.started, row.refundNeeded]), [["soA", "PAID", true, false, false, false], ["soB", "PENDING", false, true, false, false]]);
  // Some paid -> "Ödəniş gözləyir" (owner decision); all paid -> "Ödənilib"; none -> "Ödəniş gözləyir".
  assert.equal(mixed.overall, "PENDING");
  assert.equal(paymentStatusLabel(mixed.overall ?? undefined), "Ödəniş gözləyir");
  const allPaid = summarizeOrderPayments([{ status: "PAID", storeOrderId: "soA" }, { status: "PAID", storeOrderId: "soB" }], two);
  assert.deepEqual([allPaid.overall, paymentStatusLabel(allPaid.overall ?? undefined)], ["PAID", "Ödənilib"]);
  assert.equal(summarizeOrderPayments([{ status: "PENDING", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }], two).overall, "PENDING");
  // A cancelled store order (its payment FAILED) does not hold the order back: the open ones decide.
  assert.equal(summarizeOrderPayments([{ status: "PAID", storeOrderId: "soA" }, { status: "FAILED", storeOrderId: "soB" }], [{ id: "soA", status: "CONFIRMED" }, { id: "soB", status: "CANCELLED" }]).overall, "PAID");
  // Everything cancelled and nothing paid -> "Ödəniş alınmadı"; cancelled but A paid -> "Ödənilib" (refund is a separate flag).
  const closed = [{ id: "soA", status: "CANCELLED" }, { id: "soB", status: "CANCELLED" }];
  assert.equal(summarizeOrderPayments([{ status: "FAILED", storeOrderId: "soA" }, { status: "FAILED", storeOrderId: "soB" }], closed).overall, "FAILED");
  const refund = summarizeOrderPayments([{ status: "PAID", storeOrderId: "soA" }, { status: "FAILED", storeOrderId: "soB" }], closed);
  assert.deepEqual([refund.overall, refund.storeOrders.map((row) => row.refundNeeded)], ["PAID", [true, false]]);
  // Older order: the newest row (first of a newest-first list), as each list showed before; no rows -> null.
  assert.deepEqual([summarizeOrderPayments(legacy("PENDING", "FAILED"), two).overall, summarizeOrderPayments(legacy("PAID"), two).overall, summarizeOrderPayments([], two).overall], ["PENDING", "PAID", null]);
  assert.equal(summarizeOrderPayments(legacy("PAID"), two).legacy, true);
  assert.equal(paymentStatusLabel(undefined), "Ödəniş qeydi yoxdur");
});

test("(a) payment lines with the store name; SQL fragments say the same rule; database-backed variant", async () => {
  const storeOrders = [{ id: "soB", store: { name: "Mağaza B" } }, { id: "soA", store: { name: "Mağaza A" } }];
  const rows = [{ id: "p1", status: "PAID", storeOrderId: "soA", amount: "20.00" }, { id: "p2", status: "PENDING", storeOrderId: "soB", amount: "80.00" }];
  // One line per store order, in the store orders' order, each with its store's name and its own amount.
  assert.deepEqual(orderPaymentLines(rows, storeOrders).map((line) => [line.storeName, line.payment.id, line.payment.amount]), [["Mağaza B", "p2", "80.00"], ["Mağaza A", "p1", "20.00"]]);
  // Older order: its rows as given, no store name.
  const old = [{ id: "p9", status: "PENDING", storeOrderId: null, amount: "104.00" }];
  assert.deepEqual(orderPaymentLines(old, storeOrders).map((line) => [line.storeName, line.payment.id]), [[null, "p9"]]);
  assert.deepEqual(orderPaymentLines([], storeOrders), []);
  assert.deepEqual([storeNameOfPayment(storeOrders, rows[0]), storeNameOfPayment(storeOrders, old[0]), storeNameOfPayment(storeOrders, { storeOrderId: "ghost" })], ["Mağaza A", null, null]);
  // (a) own PAID, or (b) no per-store row on the order and an order-level PAID row.
  assert.deepEqual(storeOrderPaidWhere(), { OR: [{ payments: { some: { status: "PAID" } } }, { order: { payments: { some: { status: "PAID" }, none: { storeOrderId: { not: null } } } } }] });
  assert.deepEqual(storeOrderNotPaidWhere(), { NOT: storeOrderPaidWhere() });
  assert.deepEqual(PAID_PAYMENT_SELECT, { status: true, storeOrderId: true, providerReference: true });
  const db = { storeOrder: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "ghost" ? null : { id: where.id, order: { payments: MIXED } }) } };
  assert.deepEqual([await loadStoreOrderPaid(db, "soA"), await loadStoreOrderPaid(db, "soB"), await loadStoreOrderPaid(db, "ghost")], [true, false, false]);
  // Pure: no database import, no environment, nothing printed, nothing about starting or refunding a payment.
  const source = read("lib/payments/store-order-paid.ts");
  assert.doesNotMatch(source, /^import /m);
  assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, ""), /process\.env|console\.|fetch\(|\.update|\.create\(|\.delete/);
});

// ------------------------------------------------------------------------------------------------ (b) older orders

test("(b) an older order (order-level payment) gives exactly the old answers, for every combination", () => {
  const STATUSES = ["PENDING", "AUTHORIZED", "PAID", "FAILED", "REFUNDED"];
  const sets: string[][] = [[]];
  for (const a of STATUSES) { sets.push([a]); for (const b of STATUSES) sets.push([a, b]); }
  for (const set of sets) {
    const rows = legacy(...set);
    const oldPaid = set.includes("PAID"); // every reader's old rule: any PAID row of the order
    for (const id of ["soA", "soB"]) {
      assert.equal(isStoreOrderPaid(rows, id), oldPaid, `paid [${set}]`);
      assert.deepEqual(storeOrderPaymentStatuses(rows, id), set, `statuses [${set}]`);
      // seller list: most decisive; seller order page, customer list, admin dashboard: newest row.
      assert.equal(storeOrderPaymentStatus(rows, id, "decisive"), summarizePaymentStatus(set).status, `decisive [${set}]`);
      assert.equal(storeOrderPaymentStatus(rows, id, "newest"), set[0] ?? null, `newest [${set}]`);
      for (const status of ["NEW", "CANCELLED", "RETURNED", "DELIVERED"]) assert.equal(refundNeeded({ payments: rows }, { id, status }), status === "CANCELLED" && oldPaid, `refund ${status} [${set}]`);
    }
    assert.equal(isOrderPaid({ payments: rows }), oldPaid);
    assert.equal(summarizeOrderPayments(rows, [{ id: "soA", status: "NEW" }]).overall, set[0] ?? null);
  }
});

// ------------------------------------------------------------------------------------------------ (c) DELIVERED rule, store-only cancel

type FakeStoreOrder = { id: string; orderId: string; storeId: string; status: string };
type FakePayment = { id: string; orderId: string; storeOrderId: string | null; status: string; providerReference: string | null };

/** One order with store orders A and B and their payments; `legacyPayment` gives an older order instead. */
function fulfillmentWorld(options: { statusA?: string; statusB?: string; payA?: string; payB?: string; legacyPayment?: string } = {}) {
  const storeOrders: FakeStoreOrder[] = [
    { id: "soA", orderId: "order1", storeId: "storeA", status: options.statusA ?? "HANDED_TO_COURIER" },
    { id: "soB", orderId: "order1", storeId: "storeB", status: options.statusB ?? "HANDED_TO_COURIER" },
  ];
  const payments: FakePayment[] = options.legacyPayment
    ? [{ id: "payOrder", orderId: "order1", storeOrderId: null, status: options.legacyPayment, providerReference: null }]
    : [
      { id: "payA", orderId: "order1", storeOrderId: "soA", status: options.payA ?? "PAID", providerReference: "te1" },
      { id: "payB", orderId: "order1", storeOrderId: "soB", status: options.payB ?? "PENDING", providerReference: null },
    ];
  const order = { id: "order1", status: "PENDING" };
  const paymentWrites: string[] = [];
  type Args = { where: Record<string, string>; data: { status: string }; include?: unknown };
  const tx = {
    $queryRaw: async () => [],
    $executeRawUnsafe: async () => 0,
    orderCancellationRequest: { count: async () => 0, updateMany: async () => ({ count: 0 }) },
    order: {
      findUnique: async ({ include }: Args) => (include ? { ...order, payments: payments.map((p) => ({ ...p })), storeOrders: storeOrders.map((so) => ({ ...so })) } : { ...order }),
      update: async ({ data }: Args) => { order.status = data.status; return { ...order }; },
    },
    storeOrder: {
      findFirst: async ({ where, include }: Args) => {
        const row = storeOrders.find((so) => so.id === where.id && so.storeId === where.storeId);
        if (!row) return null;
        return include ? { ...row, order: { id: order.id, payments: payments.map((p) => ({ status: p.status, storeOrderId: p.storeOrderId, providerReference: p.providerReference })) } } : { ...row };
      },
      updateMany: async ({ where, data }: Args) => { const row = storeOrders.find((so) => so.id === where.id && so.status === where.status); if (!row) return { count: 0 }; row.status = data.status; return { count: 1 }; },
      findMany: async () => storeOrders.map((so) => ({ status: so.status })),
      findUnique: async ({ where }: Args) => { const row = storeOrders.find((so) => so.id === where.id); return row ? { ...row, items: [] } : null; },
    },
    orderItem: { findMany: async () => [] },
    payment: {
      updateMany: async ({ where, data }: Args) => {
        let count = 0;
        for (const row of payments) if (Object.entries(where).every(([key, value]) => (row as unknown as Record<string, unknown>)[key] === value)) { Object.assign(row, data); count++; paymentWrites.push(`${row.id}:${data.status}`); }
        return { count };
      },
    },
  };
  return { tx, storeOrders, payments, order, paymentWrites };
}
/** The progress e-mail hook logs "no e-mail" for these fakes; keep the test output clean. */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const error = console.error; console.error = () => undefined;
  try { return await fn(); } finally { console.error = error; }
}
const code = async (fn: () => Promise<unknown>) => quiet(fn).then(() => "OK", (error) => (error instanceof OrderFulfillmentError ? error.code : `THROW ${String(error)}`));

test("(c) DELIVERED: store A (paid) can be delivered, store B (unpaid) cannot, although A of the same order is paid", async () => {
  const w = fulfillmentWorld();
  assert.equal(await code(() => transitionVendorStoreOrder(w.tx, { id: "soB", storeId: "storeB", actorUserId: "sellerB", targetStatus: "DELIVERED" })), "PAYMENT_NOT_SETTLED");
  assert.equal(w.storeOrders[1].status, "HANDED_TO_COURIER");
  assert.equal(await code(() => transitionVendorStoreOrder(w.tx, { id: "soA", storeId: "storeA", actorUserId: "sellerA", targetStatus: "DELIVERED" })), "OK");
  assert.equal(w.storeOrders[0].status, "DELIVERED");
  assert.deepEqual(w.paymentWrites, [], "no payment is written by a delivery");
  // Admin, whole order: one unpaid store order refuses DELIVERED for the order; nothing is changed.
  const admin = fulfillmentWorld();
  assert.equal(await code(() => transitionAdminOrder(admin.tx, { orderId: "order1", actorUserId: "admin", targetStatus: "DELIVERED" })), "PAYMENT_NOT_SETTLED");
  assert.deepEqual(admin.storeOrders.map((so) => so.status), ["HANDED_TO_COURIER", "HANDED_TO_COURIER"]);
  const bothPaid = fulfillmentWorld({ payB: "PAID" });
  assert.equal(await code(() => transitionAdminOrder(bothPaid.tx, { orderId: "order1", actorUserId: "admin", targetStatus: "DELIVERED" })), "OK");
  assert.deepEqual(bothPaid.storeOrders.map((so) => so.status), ["DELIVERED", "DELIVERED"]);
  // Epoint off (today): nothing is paid, so nothing can be DELIVERED, exactly as before.
  const off = fulfillmentWorld({ payA: "PENDING" });
  for (const [id, storeId] of [["soA", "storeA"], ["soB", "storeB"]]) assert.equal(await code(() => transitionVendorStoreOrder(off.tx, { id, storeId, actorUserId: "seller", targetStatus: "DELIVERED" })), "PAYMENT_NOT_SETTLED");
});

test("(c) an older order (one order-level payment): DELIVERED for every store order when it is PAID, for none when it is not", async () => {
  const paid = fulfillmentWorld({ legacyPayment: "PAID" });
  for (const [id, storeId] of [["soA", "storeA"], ["soB", "storeB"]]) assert.equal(await code(() => transitionVendorStoreOrder(paid.tx, { id, storeId, actorUserId: "seller", targetStatus: "DELIVERED" })), "OK");
  const pending = fulfillmentWorld({ legacyPayment: "PENDING" });
  for (const [id, storeId] of [["soA", "storeA"], ["soB", "storeB"]]) assert.equal(await code(() => transitionVendorStoreOrder(pending.tx, { id, storeId, actorUserId: "seller", targetStatus: "DELIVERED" })), "PAYMENT_NOT_SETTLED");
});

test("(c) a store cancels only its own store order: its PENDING payment ends (FAILED); a PAID one is never touched", async () => {
  // Store B (unpaid) cancels: B's payment FAILED in the same transaction, A's payment and store order untouched.
  const w = fulfillmentWorld({ statusA: "CONFIRMED", statusB: "NEW" });
  assert.equal(await code(() => transitionVendorStoreOrder(w.tx, { id: "soB", storeId: "storeB", actorUserId: "sellerB", targetStatus: "CANCELLED" })), "OK");
  assert.deepEqual(w.payments.map((p) => [p.id, p.status]), [["payA", "PAID"], ["payB", "FAILED"]]);
  assert.deepEqual(w.paymentWrites, ["payB:FAILED"]);
  assert.deepEqual(w.storeOrders.map((so) => so.status), ["CONFIRMED", "CANCELLED"]);
  assert.equal(storeOrderRefundNeeded(w.payments, w.storeOrders[1]), false, "cancelled + never paid: no refund flag");
  assert.equal(summarizeOrderPayments(w.payments, w.storeOrders).overall, "PAID", "the open store order (A) is paid");
  // Store A (paid) cancels: no payment row is written, no money moves; A alone counts as refund needed.
  const paid = fulfillmentWorld({ statusA: "CONFIRMED", statusB: "NEW" });
  assert.equal(await code(() => transitionVendorStoreOrder(paid.tx, { id: "soA", storeId: "storeA", actorUserId: "sellerA", targetStatus: "CANCELLED" })), "OK");
  assert.deepEqual([paid.paymentWrites, paid.payments.map((p) => p.status)], [[], ["PAID", "PENDING"]]);
  assert.deepEqual(paid.storeOrders.map((so) => storeOrderRefundNeeded(paid.payments, so)), [true, false]);
  // The customer / expiry cancel path (cancelStoreOrderLocked) is the same transition.
  const viaCustomer = fulfillmentWorld({ statusA: "NEW", statusB: "NEW", payA: "PENDING" });
  await quiet(() => cancelStoreOrderLocked(viaCustomer.tx, { id: "soA", storeId: "storeA", actorUserId: "customer", source: "CUSTOMER_CANCEL" }));
  assert.deepEqual(viaCustomer.payments.map((p) => p.status), ["FAILED", "PENDING"]);
  // An older order: the order-level payment has no store order and is left exactly as before.
  const old = fulfillmentWorld({ statusA: "NEW", statusB: "NEW", legacyPayment: "PENDING" });
  assert.equal(await code(() => transitionVendorStoreOrder(old.tx, { id: "soB", storeId: "storeB", actorUserId: "sellerB", targetStatus: "CANCELLED" })), "OK");
  assert.deepEqual([old.paymentWrites, old.payments.map((p) => p.status)], [[], ["PENDING"]]);
  // Only this one statement writes a payment in the file, and only for a cancel, only a PENDING row of this store order.
  const source = read("lib/order-fulfillment.ts");
  assert.equal(source.match(/tx\.payment\./g)?.length, 1);
  assert.match(source, /if \(input\.targetStatus === "CANCELLED"\) await tx\.payment\.updateMany\(\{ where: \{ storeOrderId: storeOrder\.id, status: "PENDING" \}, data: \{ status: "FAILED" \} \}\);/);
  // FAILED is an existing value of the enum; no status was added.
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /enum PaymentStatus \{\n {2}PENDING\n {2}AUTHORIZED\n {2}PAID\n {2}FAILED\n {2}REFUNDED\n\}/);
});

// ------------------------------------------------------------------------------------------------ (d) cancellation rules

const cancelOrder = (payments: PaidPayment[], statusA = "NEW", statusB = "NEW"): CancellationOrder => ({ status: "PENDING", payments, storeOrders: [{ id: "soA", status: statusA, shipmentStatus: null }, { id: "soB", status: statusB, shipmentStatus: null }] });

test("(d) customer cancel: nothing paid -> direct as today; any part paid -> request per store (owner decision, no new text)", () => {
  // Epoint off / nothing paid: the whole order can be cancelled directly, exactly as before.
  const unpaid = cancelOrder([{ status: "PENDING", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }]);
  assert.deepEqual([canCancelOrderDirectly(unpaid), isOrderPaid(unpaid)], [true, false]);
  assert.deepEqual([canRequestStoreOrderCancellation(unpaid, "soA"), canRequestStoreOrderCancellation(unpaid, "soB")], [false, false]);
  // A paid, B unpaid: no direct cancel; a request for each store (existing list and sentences).
  const mixed = cancelOrder(MIXED);
  assert.deepEqual([canCancelOrderDirectly(mixed), isOrderPaid(mixed)], [false, true]);
  assert.deepEqual([canRequestStoreOrderCancellation(mixed, "soA"), canRequestStoreOrderCancellation(mixed, "soB")], [true, true]);
  assert.deepEqual(orderCancellationView(mixed), { direct: false, storeOrders: [{ id: "soA", state: "REQUEST", lastRequestRejected: false }, { id: "soB", state: "REQUEST", lastRequestRejected: false }] });
  assert.deepEqual([isCancellationStoreOrderPaid(mixed, "soA"), isCancellationStoreOrderPaid(mixed, "soB")], [true, false]);
  // After the stores approve: "refund pending (manual)" for A only.
  const cancelled = cancelOrder([{ status: "PAID", storeOrderId: "soA" }, { status: "FAILED", storeOrderId: "soB" }], "CANCELLED", "CANCELLED");
  assert.deepEqual(cancelled.storeOrders.map((storeOrder) => refundNeeded(cancelled, storeOrder)), [true, false]);
  // Older order: unchanged (paid -> no direct, refund flag for every cancelled store order).
  const oldPaid = cancelOrder(legacy("PAID"), "CANCELLED", "NEW");
  assert.deepEqual([canCancelOrderDirectly(oldPaid), refundNeeded(oldPaid, oldPaid.storeOrders[0]), refundNeeded(oldPaid, oldPaid.storeOrders[1])], [false, true, false]);
  assert.equal(canCancelOrderDirectly(cancelOrder(legacy("PENDING"))), true);
  // The customer-facing component and its texts are untouched.
  const component = read("components/order-cancel-actions.tsx");
  for (const text of ["Bütün sifarişi ləğv etmək istədiyinizə əminsiniz? Bu əməliyyat geri qaytarılmır.", "Mağaza sifarişi təsdiqləyib və ya ödəniş edilib. Ləğv üçün mağazaya müraciət göndərin; qərarı mağaza verir.", "Sifarişi ləğv et"]) assert.ok(component.includes(text), text);
});

test("(d) cancellation service: every paid / refund decision is this store order's own payment", () => {
  const service = read("lib/order-cancellation-service.ts");
  assert.match(service, /payments: \{ select: \{ id: true, status: true, storeOrderId: true, providerReference: true \} \},/);
  assert.match(service, /paid: isCancellationStoreOrderPaid\(rules, storeOrder\.id\) \}/);
  assert.match(service, /const paid = isCancellationStoreOrderPaid\(\{ payments: storeOrder\.order\.payments \}, storeOrder\.id\);/);
  assert.match(service, /refundPendingManual: input\.decision === "APPROVE" && paid \}/);
  assert.doesNotMatch(service, /payments\.some\(\(payment\) => payment\.status === "PAID"\)|isOrderPaid/);
  // The direct cancel still ends every PENDING payment of the order and reports how many.
  assert.match(service, /const pendingPayments = order\.payments\.filter\(\(payment\) => payment\.status === "PENDING"\)\.length;/);
  assert.match(service, /await tx\.payment\.updateMany\(\{ where: \{ orderId: order\.id, status: "PENDING" \}, data: \{ status: "FAILED" \} \}\);\n\s*const failed = \{ count: pendingPayments \};/);
  // Nothing in the cancellation code contacts Epoint or refunds anything.
  for (const file of ["lib/order-cancellation.ts", "lib/order-cancellation-service.ts"]) assert.doesNotMatch(read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, ""), /epoint|fetch\(|REFUNDED/i, file);
});

// ------------------------------------------------------------------------------------------------ (e) expiry

const OLD = new Date(NOW.getTime() - 2 * 3_600_000);
const expiryOrder = (payments: ExpiryOrder["payments"], statusA = "NEW", statusB = "NEW"): ExpiryOrder => ({ status: "PENDING", createdAt: OLD, payments, storeOrders: [{ id: "soA", status: statusA, shipmentStatus: null }, { id: "soB", status: statusB, shipmentStatus: null }] });
const pay = (id: string, storeOrderId: string | null, status: string, providerReference: string | null = null) => ({ id, storeOrderId, status, providerReference });

test("(e) expiry per store order: a paid or started payment of store A never stops (or causes) the expiry of store B", () => {
  // A paid, B never started: only B expires.
  const paidA = expiryOrder([pay("pA", "soA", "PAID", "te1"), pay("pB", "soB", "PENDING")]);
  assert.deepEqual([decideStoreOrderExpiry(paidA, "soA", NOW, 60), decideStoreOrderExpiry(paidA, "soB", NOW, 60)], ["PAID", "EXPIRE"]);
  assert.deepEqual(planOrderExpiry(paidA, NOW, 60), { decision: "EXPIRE", perStore: true, storeOrderIds: ["soB"] });
  // A's bank page is open (try in flight) or its start is running (claim): B still expires, A is left alone.
  for (const [reference, reason] of [["te000000009", "PAYMENT_IN_FLIGHT"], ["claim:abc-00000000", "CLAIM_IN_PROGRESS"]] as const) {
    const order = expiryOrder([pay("pA", "soA", "PENDING", reference), pay("pB", "soB", "PENDING")]);
    assert.deepEqual([decideStoreOrderExpiry(order, "soA", NOW, 60), decideStoreOrderExpiry(order, "soB", NOW, 60)], [reason, "EXPIRE"]);
    assert.deepEqual(planOrderExpiry(order, NOW, 60).storeOrderIds, ["soB"]);
  }
  // A already confirmed by its store (unpaid): A stays, B expires. Both untouched: both expire.
  assert.deepEqual(planOrderExpiry(expiryOrder([pay("pA", "soA", "PENDING"), pay("pB", "soB", "PENDING")], "CONFIRMED", "NEW"), NOW, 60).storeOrderIds, ["soB"]);
  assert.deepEqual(planOrderExpiry(expiryOrder([pay("pA", "soA", "PENDING"), pay("pB", "soB", "PENDING")]), NOW, 60), { decision: "EXPIRE", perStore: true, storeOrderIds: ["soA", "soB"] });
  // Nothing expires: the reason reported is the most "do not touch" one.
  assert.deepEqual(planOrderExpiry(expiryOrder([pay("pA", "soA", "PAID"), pay("pB", "soB", "PENDING", "te2")]), NOW, 60), { decision: "PAYMENT_IN_FLIGHT", perStore: true, storeOrderIds: [] });
  assert.equal(planOrderExpiry(expiryOrder([pay("pA", "soA", "PAID"), pay("pB", "soB", "PAID")]), NOW, 60).decision, "PAID");
  assert.equal(planOrderExpiry({ ...expiryOrder([pay("pA", "soA", "PENDING"), pay("pB", "soB", "PENDING")]), createdAt: new Date(NOW.getTime() - 60_000) }, NOW, 60).decision, "TOO_YOUNG");
  assert.equal(planOrderExpiry(expiryOrder([pay("pA", "soA", "FAILED"), pay("pB", "soB", "FAILED")], "CANCELLED", "CANCELLED"), NOW, 60).decision, "CLOSED");
  // A store order with an open cancellation request or a dispatched shipment is not expired.
  const requested = expiryOrder([pay("pA", "soA", "PENDING"), pay("pB", "soB", "PENDING")]);
  requested.storeOrders[0].latestRequestStatus = "REQUESTED";
  requested.storeOrders[1].shipmentStatus = "SHIPPED";
  assert.deepEqual([decideStoreOrderExpiry(requested, "soA", NOW, 60), decideStoreOrderExpiry(requested, "soB", NOW, 60)], ["NOT_OPEN", "NOT_OPEN"]);
  // Older order: the whole order or nothing, by the unchanged rule.
  const old = expiryOrder([pay("p1", null, "PENDING")]);
  assert.deepEqual(planOrderExpiry(old, NOW, 60), { decision: decideOrderExpiry(old, NOW, 60), perStore: false, storeOrderIds: ["soA", "soB"] });
  assert.deepEqual(planOrderExpiry(expiryOrder([pay("p1", null, "PAID")]), NOW, 60), { decision: "PAID", perStore: false, storeOrderIds: [] });
  assert.deepEqual(planOrderExpiry(expiryOrder([pay("p1", null, "PENDING")], "CONFIRMED", "NEW"), NOW, 60), { decision: "NOT_OPEN", perStore: false, storeOrderIds: [] }, "older order: one confirmed store still holds the whole order");
});

test("(e) expiry service and tick: only the planned store orders, their own payments, per-store candidates", () => {
  const source = read("lib/order-expiry.ts");
  assert.match(source, /if \(!plan\.storeOrderIds\.includes\(storeOrder\.id\)\) continue;/);
  // The order-wide payment update still exists, but only for an older order.
  assert.match(source, /const failed = plan\.perStore\n\s*\? \{ count: [^\n]* \}\n\s*: await tx\.payment\.updateMany\(\{ where: \{ orderId: order\.id, status: "PENDING", providerReference: null \}, data: \{ status: "FAILED" \} \}\);/);
  // Candidates: an older order as before, or a per-store order with an unconfirmed store order whose own payment is neither settled nor claimed.
  assert.match(source, /\{ status: "PENDING", AND: \[\{ payments: \{ none: \{ storeOrderId: \{ not: null \} \} \} \}, \{ payments: \{ none: \{ OR: \[\{ status: \{ in: SETTLED_PAYMENT_STATUSES \} \}, \{ status: "PENDING", providerReference: \{ startsWith: CLAIM_PREFIX \} \}\] \} \} \}\] \},/);
  assert.match(source, /storeOrders: \{ some: \{ status: \{ in: \["NEW", "PENDING"\] \}, AND: \[\{ payments: \{ some: \{\} \} \}, \{ payments: \{ none: \{ OR: \[\{ status: \{ in: SETTLED_PAYMENT_STATUSES \} \}/);
  assert.match(source, /if \(paid && !perStore\) \{ result\.skippedPaid\+\+; continue; \}\n\s*if \(open && !perStore\) \{/);
  // A part of the order expired: the e-mail names that store (same template); the whole order: the one e-mail as before.
  assert.match(source, /if \(!stillOpen\) await enqueueEmail\(tx, \{ eventKey: `order-expired:\$\{order\.id\}:customer`, recipient: order\.user\.email, template: "ORDER_STATUS", payload: \{ orderRef: order\.id, storeName: "BAGATI", status: "CANCELLED", reason: ORDER_EXPIRED_UNPAID_REASON \} \}\);/);
  assert.match(source, /eventKey: `order-expired:\$\{storeOrder\.id\}:customer`, recipient: order\.user\.email, template: "ORDER_STATUS", payload: \{ orderRef: order\.id, storeName: storeOrder\.store\.name, status: "CANCELLED", reason: ORDER_EXPIRED_UNPAID_REASON \}/);
});

// ------------------------------------------------------------------------------------------------ (f) seller, customer, admin

test("(f) seller list badge and finance: store B of a mixed order is never shown or counted as paid", () => {
  // The route feeds summarizePaymentStatus / summarizeVendorFinance with the store order's own statuses.
  const badgeA = summarizePaymentStatus(storeOrderPaymentStatuses(MIXED, "soA")), badgeB = summarizePaymentStatus(storeOrderPaymentStatuses(MIXED, "soB"));
  assert.deepEqual([badgeA, badgeB], [{ status: "PAID", label: "Ödənilib" }, { status: "PENDING", label: "Ödəniş gözləyir" }]);
  const row = (id: string, subtotal: string) => ({ id, status: "CONFIRMED", subtotal, deliveryFee: "4.00", commissionRateSnapshot: "0.1000", createdAt: NOW, deliveredAt: null, paymentStatuses: storeOrderPaymentStatuses(MIXED, id), itemQuantity: 1, returnRequests: [] });
  const financeA = summarizeVendorFinance([row("soA", "20.00")]), financeB = summarizeVendorFinance([row("soB", "80.00")]);
  assert.deepEqual([financeA.paidInProgress, financeA.awaitingPayment], [{ orders: 1, amountCents: 2400 }, { orders: 0, amountCents: 0 }]);
  assert.deepEqual([financeB.paidInProgress, financeB.awaitingPayment], [{ orders: 0, amountCents: 0 }, { orders: 1, amountCents: 8400 }]);
  // Epoint off (every payment PENDING): everything "awaiting", nothing "paid", as today.
  const off: PaidPayment[] = [{ status: "PENDING", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }];
  assert.deepEqual(summarizePaymentStatus(storeOrderPaymentStatuses(off, "soA")), { status: "PENDING", label: "Ödəniş gözləyir" });
  // The finance math itself (goods-based sales, commission) is untouched.
  const route = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.match(route, /order,payment:summarizePaymentStatus\(storeOrderPaymentStatuses\(payments,row\.id\)\)\};\}\);/);
  assert.match(route, /paymentStatuses:storeOrderPaymentStatuses\(row\.order\.payments,row\.id\),itemQuantity:/);
  assert.equal(route.match(/payments:\{select:\{status:true,storeOrderId:true\}\}/g)?.length, 2);
  // The order's payment rows never reach the browser from the list (only the one badge).
  assert.match(route, /const \{payments,\.\.\.order\}=row\.order;/);
  assert.doesNotMatch(route, /payments\.map\(\(p:any\)=>p\.status\)/);
});

test("(f) seller dashboard and order page, admin refunds / order page / dashboard: per store order", () => {
  const dashboard = read("app/vendor/[storeId]/page.tsx");
  assert.match(dashboard, /db\.storeOrder\.aggregate\(\{ where: \{ storeId, status: \{ notIn: \["DELIVERED", "CANCELLED", "RETURNED"\] \}, \.\.\.storeOrderNotPaidWhere\(\) \}, _sum: \{ subtotal: true, deliveryFee: true \} \}\),/);
  const sellerOrder = read("app/vendor/[storeId]/orders/[storeOrderId]/page.tsx");
  assert.match(sellerOrder, /const paid = isStoreOrderPaid\(order\.order\.payments, order\.id\);/);
  assert.match(sellerOrder, /const paymentStatus = storeOrderPaymentStatus\(order\.order\.payments, order\.id, "newest"\) \?\? undefined;/);
  assert.match(sellerOrder, /payments: \{ select: \{ status: true, storeOrderId: true \}, orderBy: \{ createdAt: "desc" \} \}/);
  assert.doesNotMatch(sellerOrder, /db\.payment\.|providerReference/);
  const refunds = read("app/admin/_sections/refunds.tsx");
  assert.match(refunds, /where: \{ status: "CANCELLED", \.\.\.storeOrderPaidWhere\(\) \},/);
  assert.match(refunds, /payments: \{ where: \{ status: "PAID" \}, select: \{ amount: true \} \},/);
  // The amount to refund of a per-store payment is what was paid (that store's goods); an older order as before.
  assert.match(refunds, /row\.payments\.length \? row\.payments\.reduce\(\(sum, payment\) => sum \+ Number\(payment\.amount\), 0\) : Number\(row\.subtotal\) \+ Number\(row\.deliveryFee\)/);
  const adminOrder = read("app/admin/_sections/order-detail.tsx");
  assert.match(adminOrder, /\{storeNameOfPayment\(order\.storeOrders, payment\) \? `\$\{storeNameOfPayment\(order\.storeOrders, payment\)\} · ` : ""\}\{adminStatusLabel\("payment", payment\.status\)\} ·/);
  assert.match(adminOrder, /\{owner && refundNeeded\(order, group\) && <p /);
  const adminHome = read("app/admin/page.tsx");
  assert.match(adminHome, /payments: \{ select: \{ status: true, storeOrderId: true \}, orderBy: \{ createdAt: "desc" \} \}, storeOrders: \{ select: \{ id: true, status: true \} \}/);
  assert.match(adminHome, /\{recentOrderPayment\(order\) \? adminStatusLabel\("payment", recentOrderPayment\(order\) as string\) : "Ödəniş qeydi yoxdur\."\}/);
});

test("(f) customer order list: one status per order from its store orders; older orders and no-payment orders as before", async () => {
  const at = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
  const so = (id: string, status = "NEW") => ({ id, status, store: { name: `Mağaza ${id}` }, _count: { items: 1 } });
  const found = [
    { id: "o-mixed", status: "PENDING", total: "104.00", createdAt: at(1), storeOrders: [so("soA"), so("soB")], payments: [{ status: "PENDING", storeOrderId: "soB" }, { status: "PAID", storeOrderId: "soA" }] },
    { id: "o-paid", status: "CONFIRMED", total: "50.00", createdAt: at(2), storeOrders: [so("soC"), so("soD")], payments: [{ status: "PAID", storeOrderId: "soC" }, { status: "PAID", storeOrderId: "soD" }] },
    { id: "o-off", status: "PENDING", total: "30.00", createdAt: at(3), storeOrders: [so("soE"), so("soF")], payments: [{ status: "PENDING", storeOrderId: "soE" }, { status: "PENDING", storeOrderId: "soF" }] },
    { id: "o-old", status: "PENDING", total: "20.00", createdAt: at(4), storeOrders: [so("soG")], payments: [{ status: "PENDING", storeOrderId: null }, { status: "FAILED", storeOrderId: null }] },
    { id: "o-none", status: "PENDING", total: "10.00", createdAt: at(5), storeOrders: [so("soH")], payments: [] },
    { id: "o-part-cancelled", status: "CONFIRMED", total: "60.00", createdAt: at(6), storeOrders: [so("soI", "CONFIRMED"), so("soJ", "CANCELLED")], payments: [{ status: "PAID", storeOrderId: "soI" }, { status: "FAILED", storeOrderId: "soJ" }] },
  ];
  type Query = { where: unknown; select: { payments: unknown; storeOrders: { select: { status: boolean } } } };
  const seen: Query[] = [];
  const client = { order: { findMany: async (query: Query) => { seen.push(query); return found; } } } as unknown as Parameters<typeof listCustomerOrderPage>[0];
  const page = await listCustomerOrderPage(client, "customer-1");
  const args = seen[0];
  assert.deepEqual(page.items.map((item) => [item.id, item.paymentStatus, paymentStatusLabel(item.paymentStatus ?? undefined)]), [
    ["o-mixed", "PENDING", "Ödəniş gözləyir"], ["o-paid", "PAID", "Ödənilib"], ["o-off", "PENDING", "Ödəniş gözləyir"],
    ["o-old", "PENDING", "Ödəniş gözləyir"], ["o-none", null, "Ödəniş qeydi yoxdur"], ["o-part-cancelled", "PAID", "Ödənilib"],
  ]);
  assert.deepEqual(args.select.payments, { orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { status: true, storeOrderId: true } });
  assert.equal(args.select.storeOrders.select.status, true);
  assert.deepEqual(args.where, { userId: "customer-1" }, "only the customer's own orders, as before");
  const list = read("app/(customer)/orders/page.tsx");
  assert.match(list, /Son ödəniş cəhdi: <Badge tone=\{paymentStatusTone\(order\.paymentStatus\)\}>\{paymentStatusLabel\(order\.paymentStatus \?\? undefined\)\}<\/Badge>/);
});

test("(f) customer order page: one payment line per store order with the store name; return check asks for the whole order", () => {
  const page = read("app/(customer)/orders/[orderId]/page.tsx");
  // EPOINT-HARDEN-1 (G7): + provider, providerReference (read on the server for the proof lines; never sent to the browser).
  // EPOINT-HARDEN-1 (G8): + splitRefusal, splitUser (is this store's goods payable online?).
  assert.match(page, /payments:\{select:\{id:true,status:true,amount:true,currency:true,createdAt:true,storeOrderId:true,provider:true,providerReference:true,splitRefusal:true,splitUser:true\}\}/);
  // EPOINT-C2: the same line JSX now lives in components/order-payment-lines.tsx (the page passes it the same lines).
  assert.match(page, /<OrderPaymentLines lines=\{orderPaymentLines\(order\.payments,order\.storeOrders\)\} /);
  assert.match(read("components/order-payment-lines.tsx"), /\{lines\.map\(\(\{payment,storeName\}\)=><div key=\{payment\.id\} data-payment-line=\{storeName\?"store":"order"\} className="[^"]*">\{storeName&&<span className="[^"]*">\{storeName\}<\/span>\}<Badge tone=\{paymentStatusTone\(payment\.status\)\}>\{paymentStatusLabel\(payment\.status\)\}<\/Badge>\{payment\.currency==="AZN"\?formatPrice\(payment\.amount\):/);
  // The heading, the sentence under it and the cancel panel are the existing ones.
  for (const text of ["Ödəniş statusu", "Uğurlu ödəniş yalnız bankın server təsdiqindən sonra göstərilir. Bu ünvana qayıtmaq ödənişi təsdiqləmir.", "refundPending:refundNeeded(order,group)"]) assert.ok(page.includes(text), text);
  // EPOINT-C2: + the store order id from the return link, when it belongs to this order (undefined otherwise = whole order).
  assert.match(page, /\{query\.payment==="return"&&<EpointReturnCheck orderId=\{order\.id\} storeOrderId=\{returnStoreOrderId\}\/>\}/);
  const check = read("components/epoint-return-check.tsx");
  assert.match(check, /body: JSON\.stringify\(storeOrderId \? \{ orderId, storeOrderId \} : \{ orderId \}\)/);
  assert.deepEqual([...check.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/"([^"]*[əöüğışçƏÖÜĞİŞÇ][^"]*)"/g)].map((m) => m[1]), ["Ödəniş bankdan yoxlanılır", "Ödəniş statusu yeniləndi", "Ödəniş statusu yenilənmədi. Səhifəni yenidən açın."], "the three existing texts, nothing new");
});

// ------------------------------------------------------------------------------------------------ (g) reader pins

test("(g) no reader checks the ORDER's payments directly: each one goes through lib/payments/store-order-paid.ts", () => {
  const HELPER = /from "@\/lib\/payments\/store-order-paid"/;
  // file -> how it reaches the helper (directly, or through lib/order-cancellation.ts for the cancellation service)
  const readers: Array<[string, RegExp]> = [
    ["lib/order-fulfillment.ts", HELPER],
    ["lib/order-cancellation.ts", HELPER],
    ["lib/order-cancellation-service.ts", /isCancellationStoreOrderPaid,[\s\S]*from "@\/lib\/order-cancellation"/],
    ["lib/order-expiry.ts", HELPER],
    ["lib/customer-order-pagination.ts", HELPER],
    ["app/vendor/[storeId]/orders/[storeOrderId]/page.tsx", HELPER],
    ["app/api/vendor/[storeId]/[section]/route.ts", HELPER],
    ["app/vendor/[storeId]/page.tsx", HELPER],
    ["app/admin/_sections/refunds.tsx", HELPER],
    ["app/admin/_sections/order-detail.tsx", HELPER],
    ["app/admin/page.tsx", HELPER],
    ["app/(customer)/orders/[orderId]/page.tsx", HELPER],
  ];
  // An order-level "is it paid" / "which status" written by hand.
  const forbidden: Array<[string, RegExp]> = [
    ["order filter by PAID", /order: ?\{ ?payments: ?\{ ?(?:some|none): ?\{ ?status: ?"PAID"/],
    ["payment count by order", /payment\.count\(\{ ?where: ?\{ ?orderId/],
    ["any PAID row of the order", /payments\.some\(\(?\w+\)? ?=> ?\w+\.status ?=== ?"PAID"\)/],
    ["statuses of all order rows", /order\.payments\.map\(\(\w+(?::[^)]*)?\) ?=> ?\w+\.status\)/],
    ["first order row as the status", /order\.payments\[0\]/],
    ["includes PAID on order rows", /order\.payments\.[a-z]+\([^)]*\)\.includes\("PAID"\)/],
  ];
  for (const [file, viaHelper] of readers) {
    assert.ok(existsSync(join(root, file)), file);
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    assert.match(read(file), viaHelper, `${file} must use the shared helper`);
    for (const [name, pattern] of forbidden) assert.doesNotMatch(code, pattern, `${file}: ${name}`);
  }
  // The customer list page and the seller list component show what the server computed.
  assert.doesNotMatch(read("app/(customer)/orders/page.tsx"), /order\.payments/);
  assert.match(read("components/vendor-orders.tsx"), /order\.payment\.label/);
  // lib/vendor-finance.ts and lib/vendor-order-search.ts stay pure calculators over the statuses they are given.
  assert.match(read("lib/vendor-finance.ts"), /const bucket = order\.paymentStatuses\.includes\("PAID"\) \? summary\.paidInProgress : summary\.awaitingPayment;/);
  // The two deliberate order-wide statements: ending every PENDING payment of an order that is cancelled / expired as a whole.
  assert.equal(read("lib/order-cancellation-service.ts").match(/tx\.payment\.updateMany\(/g)?.length, 1);
  assert.equal(read("lib/order-expiry.ts").match(/tx\.payment\.updateMany\(/g)?.length, 1);
});

// ------------------------------------------------------------------------------------------------ (h) scope

test("(h) scope: EPOINT-B2 commits change readers and tests only; no payment flow file, no checkout form, no migration, no new text file", (t) => {
  let commits: string[];
  try {
    commits = execFileSync("git", ["log", "--format=%H", "--grep=^EPOINT-B2", "37076f5..HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch { t.skip("no git history here"); return; }
  if (commits.length === 0) { t.skip("EPOINT-B2 not committed yet"); return; }
  const allowed = new Set([
    "lib/payments/store-order-paid.ts", "lib/order-fulfillment.ts", "lib/order-cancellation.ts", "lib/order-cancellation-service.ts", "lib/order-expiry.ts",
    "lib/customer-order-pagination.ts", "app/vendor/[storeId]/orders/[storeOrderId]/page.tsx", "app/api/vendor/[storeId]/[section]/route.ts", "app/vendor/[storeId]/page.tsx",
    "app/admin/_sections/refunds.tsx", "app/admin/_sections/order-detail.tsx", "app/admin/page.tsx",
    "app/(customer)/orders/[orderId]/page.tsx", "app/(customer)/orders/page.tsx", "components/epoint-return-check.tsx", "package.json",
  ]);
  const changed = new Set(commits.flatMap((sha) => execFileSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", sha], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean)));
  for (const file of changed) assert.ok(allowed.has(file) || /^scripts\/[\w.-]+\.test\.(?:ts|mjs)$/.test(file), `unexpected file ${file}`);
  for (const file of changed) assert.doesNotMatch(file, /^(?:prisma\/|lib\/payments\/epoint-|app\/api\/payments\/|lib\/payments\/split-math|lib\/payments\/store-order-payments|components\/checkout-form|components\/order-cancel-actions|lib\/order-status|lib\/vendor-finance|lib\/vendor-order-search)/, `${file} must stay untouched`);
});
