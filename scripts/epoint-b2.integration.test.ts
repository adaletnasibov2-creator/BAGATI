/**
 * EPOINT-B2 on real PostgreSQL: every "is it paid" reader per STORE ORDER.
 *
 * Orders are written as POST /api/orders writes them (same payment row builder). Store A's payment is then marked
 * PAID directly in the scratch database (no Epoint, no settlement code), and the real library functions and the real
 * SQL filters are checked: DELIVERED rule for A vs B, seller dashboard filter, admin refunds filter, customer list
 * status, the store's own cancel of B, the customer's cancel of a partly paid order (request per store, refund needed
 * for A only), expiry of the unpaid part only, and an older order with one order-level payment.
 *
 * Safety: database only through BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL (loopback, port 5433, name contains
 * "verify") with BAGATI_VERIFY_SCHEMA = an already-migrated cat_* scratch schema (never migrates). The Prisma client is
 * created here with that URL and handed to lib/prisma.ts through globalThis.prisma before any library code is imported,
 * so .env and DATABASE_URL are never used. Epoint stays off; global fetch throws. Skips (NOT VERIFIED) otherwise.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { storeOrderPaymentRows } from "../lib/payments/store-order-payments";
import { isStoreOrderPaid, storeOrderNotPaidWhere, storeOrderPaidWhere, storeOrderRefundNeeded, summarizeOrderPayments } from "../lib/payments/store-order-paid";

function guarded(): { url: string } | { refuse: string } | { skip: string } {
  const raw = process.env.BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL;
  if (!raw) return { skip: "verify database URL is not set" };
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return { refuse: "the verify URL is not a valid URL" }; }
  if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) return { refuse: "verify database host must be loopback" };
  if (parsed.port !== "5433") return { refuse: "verify database port must be exactly 5433" };
  if (!decodeURIComponent(parsed.pathname).includes("verify")) return { refuse: "verify database name must contain \"verify\"" };
  const schema = process.env.BAGATI_VERIFY_SCHEMA;
  if (!schema) return { skip: "BAGATI_VERIFY_SCHEMA is not set (needs a migrated cat_* scratch schema)" };
  if (!/^cat_[a-z0-9_]{1,40}$/.test(schema)) return { refuse: "BAGATI_VERIFY_SCHEMA must be a cat_* scratch schema" };
  parsed.searchParams.set("schema", schema);
  return { url: parsed.toString() };
}

const guard = guarded();
const tag = randomUUID().slice(0, 8);
const D = (value: string) => new Prisma.Decimal(value);

test("EPOINT-B2 on PostgreSQL: A paid + B unpaid; DELIVERED rule, seller/admin/customer readers, cancels, expiry, older order", async (t) => {
  if ("skip" in guard) { t.skip(`NOT VERIFIED: ${guard.skip}`); return; }
  if ("refuse" in guard) throw new Error(`refusing: ${guard.refuse}`);
  const db = new PrismaClient({ datasources: { db: { url: guard.url } } });
  const [where] = await db.$queryRaw<{ port: number; schema: string; db: string }[]>`SELECT inet_server_port() AS port, current_schema() AS schema, current_database() AS db`;
  if (Number(where.port) !== 5433 || where.schema !== process.env.BAGATI_VERIFY_SCHEMA || !where.db.includes("verify")) throw new Error(`refusing: ${JSON.stringify(where)}`);
  (globalThis as unknown as { prisma: PrismaClient }).prisma = db;
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => { fetchCalls += 1; throw new Error("network is not allowed in this test"); }) as typeof fetch;
  const error = console.error; console.error = () => undefined; // the progress e-mail hook logs its skips
  try {
    const { transitionVendorStoreOrder, transitionAdminOrder, OrderFulfillmentError } = await import("../lib/order-fulfillment");
    const { cancelOrderByCustomer, requestStoreOrderCancellation, decideStoreOrderCancellation, OrderCancellationError } = await import("../lib/order-cancellation-service");
    const { expireUnpaidOrder, runOrderExpiryTick } = await import("../lib/order-expiry");
    const { SETTING_KEYS } = await import("../lib/settings/registry");
    const { listCustomerOrderPage } = await import("../lib/customer-order-pagination");
    const { stableEmailDedupeKey } = await import("../lib/email-outbox-core");

    // ---- seed
    const city = await db.city.create({ data: { name: `Bakı ${tag}`, slug: `baki-${tag}` } });
    const plan = await db.subscriptionPlan.create({ data: { name: `Pro ${tag}`, slug: `pro-${tag}`, monthlyPrice: 49 } });
    const hours = (h: number) => new Date(Date.now() - h * 3_600_000);
    async function makeStore(letter: string) {
      const seller = await db.user.create({ data: { email: `seller-${letter}-${tag}@b2.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: `Mağaza ${letter} ${tag}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `Satıcı ${letter}`, voen: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)).slice(0, 10), legalAddress: "Bakı" } } }, include: { vendorProfile: true } });
      const store = await db.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `Mağaza ${letter} ${tag}`, slug: `store-${letter}-${tag}`, status: "ACTIVE", origin: "SELLER_SUBMITTED", isActive: true, legalInfoApproved: true, deliveryFee: 4, freeDeliveryThreshold: 100,
        subscription: { create: { planId: plan.id, status: "ACTIVE", startedAt: hours(480), currentPeriodStart: hours(480), currentPeriodEnd: hours(-240), accessSource: "ADMIN_MANUAL" } } } });
      return { store, sellerId: seller.id };
    }
    const A = await makeStore("a"), B = await makeStore("b");
    const customer = await db.user.create({ data: { email: `customer-${tag}@b2.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date() } });
    const admin = await db.user.create({ data: { email: `admin-${tag}@b2.invalid`, passwordHash: "x", role: "ADMIN", emailVerifiedAt: new Date() } });

    /** A two-store order (A goods 20.00 + delivery 4.00, B goods 80.00 + delivery 4.00) with per-store payments, or an older order with one order-level payment. */
    async function makeOrder(options: { status?: string; legacy?: boolean; createdAt?: Date } = {}) {
      const createdAt = options.createdAt ?? new Date();
      const status = (options.status ?? "NEW") as "NEW";
      const order = await db.order.create({
        data: { userId: customer.id, status: "PENDING", createdAt, subtotal: D("100.00"), deliveryFee: D("8.00"), total: D("108.00"), addressSnapshot: { recipientName: "Test", phone: "+994551234567", line1: "Test" },
          storeOrders: { create: [
            { storeId: A.store.id, status, createdAt, subtotal: D("20.00"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("4.00") },
            { storeId: B.store.id, status, createdAt, subtotal: D("80.00"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("4.00") },
          ] } },
        include: { storeOrders: true },
      });
      if (options.legacy) await db.payment.create({ data: { orderId: order.id, status: "PENDING", amount: D("108.00"), currency: "AZN", createdAt } });
      else await db.payment.createMany({ data: storeOrderPaymentRows(order.id, order.storeOrders, createdAt) });
      const soA = order.storeOrders.find((row) => row.storeId === A.store.id)!, soB = order.storeOrders.find((row) => row.storeId === B.store.id)!;
      return { order, soA, soB };
    }
    const payments = (orderId: string) => db.payment.findMany({ where: { orderId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true, status: true, storeOrderId: true, providerReference: true, amount: true } });
    const paymentOf = async (storeOrderId: string) => (await db.payment.findFirstOrThrow({ where: { storeOrderId } })).status;
    const status = async (storeOrderId: string) => (await db.storeOrder.findUniqueOrThrow({ where: { id: storeOrderId } })).status;
    /** Store A's payment is PAID: written directly, as the task asks (no Epoint, no settlement code). */
    const payA = (storeOrderId: string) => db.payment.updateMany({ where: { storeOrderId, status: "PENDING" }, data: { status: "PAID", provider: "epoint", providerReference: `te${tag}${storeOrderId.slice(-4)}` } });
    const transition = async (storeOrderId: string, store: typeof A, target: "DELIVERED" | "CANCELLED" | "CONFIRMED") => {
      try { await db.$transaction((tx) => transitionVendorStoreOrder(tx, { id: storeOrderId, storeId: store.store.id, actorUserId: store.sellerId, targetStatus: target })); return "OK"; }
      catch (reason) { if (reason instanceof OrderFulfillmentError) return reason.code; throw reason; }
    };
    const cancelCode = async (fn: () => Promise<unknown>) => fn().then(() => "OK", (reason) => { if (reason instanceof OrderCancellationError) return reason.code; throw reason; });
    const awaiting = async (storeId: string) => Number((await db.storeOrder.aggregate({ where: { storeId, status: { notIn: ["DELIVERED", "CANCELLED", "RETURNED"] }, ...storeOrderNotPaidWhere() }, _sum: { subtotal: true } }))._sum.subtotal ?? 0);
    const refundList = async (orderId: string) => (await db.storeOrder.findMany({ where: { orderId, status: "CANCELLED", ...storeOrderPaidWhere() }, select: { storeId: true, payments: { where: { status: "PAID" }, select: { amount: true } } } })).map((row) => [row.storeId === A.store.id ? "A" : "B", row.payments.map((p) => p.amount.toFixed(2)).join()]);

    // ---- 1. Epoint off (today): nothing paid. Every reader says "waiting", nothing can be delivered.
    const off = await makeOrder({ status: "HANDED_TO_COURIER" });
    assert.deepEqual([await awaiting(A.store.id), await awaiting(B.store.id)], [20, 80]);
    assert.deepEqual([await transition(off.soA.id, A, "DELIVERED"), await transition(off.soB.id, B, "DELIVERED")], ["PAYMENT_NOT_SETTLED", "PAYMENT_NOT_SETTLED"]);
    assert.equal(summarizeOrderPayments(await payments(off.order.id), off.order.storeOrders).overall, "PENDING");

    // ---- 2. Mixed order: A paid, B unpaid. DELIVERED for A only; B is never treated as paid.
    await payA(off.soA.id);
    const mixedRows = await payments(off.order.id);
    assert.deepEqual([isStoreOrderPaid(mixedRows, off.soA.id), isStoreOrderPaid(mixedRows, off.soB.id)], [true, false]);
    assert.deepEqual([await awaiting(A.store.id), await awaiting(B.store.id)], [0, 80], "seller dashboard filter: A has nothing waiting, B still has its 80.00");
    assert.equal(await transition(off.soB.id, B, "DELIVERED"), "PAYMENT_NOT_SETTLED", "store B cannot deliver on store A's payment");
    assert.equal(await db.$transaction((tx) => transitionAdminOrder(tx, { orderId: off.order.id, actorUserId: admin.id, targetStatus: "DELIVERED" })).then(() => "OK", (reason) => (reason instanceof OrderFulfillmentError ? reason.code : "THROW")), "PAYMENT_NOT_SETTLED", "admin whole-order DELIVERED is refused while B is unpaid");
    assert.equal(await transition(off.soA.id, A, "DELIVERED"), "OK");
    assert.deepEqual([await status(off.soA.id), await status(off.soB.id), await paymentOf(off.soA.id), await paymentOf(off.soB.id)], ["DELIVERED", "HANDED_TO_COURIER", "PAID", "PENDING"]);
    // Customer list: one status for the order; "Ödəniş gözləyir" while B waits.
    const list = await listCustomerOrderPage(db, customer.id);
    assert.equal(list.items.find((item) => item.id === off.order.id)?.paymentStatus, "PENDING");

    // ---- 3. Store B cancels only its own store order: B's payment ends (FAILED), A untouched, no refund flag for B.
    const own = await makeOrder();
    await payA(own.soA.id);
    assert.equal(await transition(own.soB.id, B, "CANCELLED"), "OK");
    assert.deepEqual([await status(own.soA.id), await status(own.soB.id), await paymentOf(own.soA.id), await paymentOf(own.soB.id)], ["NEW", "CANCELLED", "PAID", "FAILED"]);
    assert.deepEqual(await refundList(own.order.id), [], "B was never paid: not on the refund list");
    assert.equal(summarizeOrderPayments(await payments(own.order.id), [{ id: own.soA.id, status: "NEW" }, { id: own.soB.id, status: "CANCELLED" }]).overall, "PAID");
    // ... and a store that cancels a PAID store order: the payment is not touched; that store order alone needs a refund.
    assert.equal(await transition(own.soA.id, A, "CANCELLED"), "OK");
    assert.equal(await paymentOf(own.soA.id), "PAID");
    assert.deepEqual(await refundList(own.order.id), [["A", "20.00"]], "refund list: A only, with what was paid (A's goods)");

    // ---- 4. Customer cancels a partly paid order: no direct cancel; request per store; refund needed for A only.
    const partly = await makeOrder();
    await payA(partly.soA.id);
    assert.equal(await cancelCode(() => cancelOrderByCustomer(db, { orderId: partly.order.id, customerId: customer.id })), "NOT_ALLOWED", "a paid part blocks the direct cancel (owner decision)");
    assert.deepEqual([await status(partly.soA.id), await status(partly.soB.id), await paymentOf(partly.soB.id)], ["NEW", "NEW", "PENDING"], "nothing changed");
    const requestB = await requestStoreOrderCancellation(db, { orderId: partly.order.id, storeOrderId: partly.soB.id, customerId: customer.id, reason: "fikrimi dəyişdim" });
    const requestA = await requestStoreOrderCancellation(db, { orderId: partly.order.id, storeOrderId: partly.soA.id, customerId: customer.id, reason: "fikrimi dəyişdim" });
    const decidedB = await decideStoreOrderCancellation(db, { storeId: B.store.id, requestId: requestB.id, actorUserId: B.sellerId, decision: "APPROVE" });
    assert.deepEqual([decidedB.status, decidedB.refundPendingManual], ["APPROVED", false], "B unpaid: approved, no refund");
    assert.deepEqual([await paymentOf(partly.soB.id), await paymentOf(partly.soA.id)], ["FAILED", "PAID"]);
    const decidedA = await decideStoreOrderCancellation(db, { storeId: A.store.id, requestId: requestA.id, actorUserId: A.sellerId, decision: "APPROVE" });
    assert.deepEqual([decidedA.status, decidedA.refundPendingManual], ["APPROVED", true], "A paid: approved, refund pending (manual)");
    assert.equal(await paymentOf(partly.soA.id), "PAID", "no money is moved, nothing is refunded automatically");
    assert.deepEqual(await refundList(partly.order.id), [["A", "20.00"]]);
    const partlyRows = await payments(partly.order.id);
    assert.deepEqual([storeOrderRefundNeeded(partlyRows, { id: partly.soA.id, status: "CANCELLED" }), storeOrderRefundNeeded(partlyRows, { id: partly.soB.id, status: "CANCELLED" })], [true, false]);
    const auditB = await db.auditLog.findFirstOrThrow({ where: { action: "ORDER_CANCELLATION_APPROVED", entityId: partly.soB.id } }), auditA = await db.auditLog.findFirstOrThrow({ where: { action: "ORDER_CANCELLATION_APPROVED", entityId: partly.soA.id } });
    assert.deepEqual([(auditB.metadata as { paid: boolean; refund: string | null }).paid, (auditB.metadata as { refund: string | null }).refund, (auditA.metadata as { paid: boolean }).paid, (auditA.metadata as { refund: string | null }).refund], [false, null, true, "pending_manual"]);

    // ---- 5. A fully unpaid order still cancels directly, as today: both payments end.
    const direct = await makeOrder();
    const cancelled = await cancelOrderByCustomer(db, { orderId: direct.order.id, customerId: customer.id });
    assert.deepEqual([cancelled.cancelledStoreOrderIds.length, cancelled.pendingPaymentsFailed, await paymentOf(direct.soA.id), await paymentOf(direct.soB.id)], [2, 2, "FAILED", "FAILED"]);

    // ---- 6. Expiry (called directly; the admin switch stays off): only the unpaid, untouched part expires.
    const aged = await makeOrder({ createdAt: hours(3) });
    await payA(aged.soA.id);
    const expired = await expireUnpaidOrder(db, { orderId: aged.order.id, now: new Date(), minutes: 60 });
    assert.deepEqual(expired, { outcome: "EXPIRED", storeOrderIds: [aged.soB.id] });
    assert.deepEqual([await status(aged.soA.id), await status(aged.soB.id), await paymentOf(aged.soA.id), await paymentOf(aged.soB.id)], ["NEW", "CANCELLED", "PAID", "FAILED"]);
    // The customer's e-mail of a partial expiry names store B (queued only; the worker is off).
    assert.equal(await db.emailOutbox.count({ where: { dedupeKey: stableEmailDedupeKey(`order-expired:${aged.soB.id}:customer`) } }), 1);
    assert.equal(await db.emailOutbox.count({ where: { dedupeKey: stableEmailDedupeKey(`order-expired:${aged.order.id}:customer`) } }), 0);
    assert.deepEqual(await expireUnpaidOrder(db, { orderId: aged.order.id, now: new Date(), minutes: 60 }), { outcome: "PAID" }, "a second run changes nothing");

    // ---- 6b. The tick itself: its candidate filter runs as real SQL. The switch is "on" only inside this call (the
    // settings reader is a stub; the admin setting in the database is not touched) and Epoint is answered by a stub.
    const tickMixed = await makeOrder({ createdAt: hours(3) });
    await payA(tickMixed.soA.id);
    const tickInFlight = await makeOrder({ createdAt: hours(3) });
    await db.payment.updateMany({ where: { storeOrderId: tickInFlight.soA.id }, data: { provider: "epoint", providerReference: `te${tag}fl` } });
    const tickOld = await makeOrder({ legacy: true, createdAt: hours(3) });
    const asked: string[] = [];
    const tick = await runOrderExpiryTick({
      db: db as unknown as Parameters<typeof runOrderExpiryTick>[0]["db"],
      readSetting: async (key) => (key === SETTING_KEYS.ordersUnpaidExpiryEnabled ? true : 60),
      epointConfigured: () => true,
      checkRemotePayment: async (paymentId) => { asked.push(paymentId); return "UNCHANGED"; },
      batch: 200,
    });
    assert.equal(tick.state, "ran");
    // At least the three aged orders made here (an earlier run of this test in the same schema leaves one more
    // candidate: its order whose bank page is "still open", which is rightly looked at again and rightly not expired).
    if (tick.state === "ran") assert.ok(tick.candidates >= 3 && tick.expired === 3 && tick.errors === 0 && tick.errorCodes.length === 0, JSON.stringify(tick));
    // A paid: only B expired. A's bank page still open (Epoint: unchanged): A is left alone, B still expired.
    assert.deepEqual([await status(tickMixed.soA.id), await status(tickMixed.soB.id), await paymentOf(tickMixed.soA.id), await paymentOf(tickMixed.soB.id)], ["NEW", "CANCELLED", "PAID", "FAILED"]);
    assert.deepEqual([await status(tickInFlight.soA.id), await status(tickInFlight.soB.id), await paymentOf(tickInFlight.soA.id), await paymentOf(tickInFlight.soB.id)], ["NEW", "CANCELLED", "PENDING", "FAILED"]);
    assert.ok(asked.includes((await db.payment.findFirstOrThrow({ where: { storeOrderId: tickInFlight.soA.id } })).id), "Epoint is asked about the started payment");
    assert.ok(!asked.includes((await db.payment.findFirstOrThrow({ where: { storeOrderId: tickMixed.soB.id } })).id) && !asked.includes((await db.payment.findFirstOrThrow({ where: { storeOrderId: tickMixed.soA.id } })).id), "never about a payment without a try, never about a paid one");
    // The older order expires as a whole, as before.
    assert.deepEqual([await status(tickOld.soA.id), await status(tickOld.soB.id), (await db.payment.findFirstOrThrow({ where: { orderId: tickOld.order.id } })).status], ["CANCELLED", "CANCELLED", "FAILED"]);

    // ---- 7. An older order (one order-level payment): exactly as before.
    const old = await makeOrder({ status: "HANDED_TO_COURIER", legacy: true });
    assert.deepEqual([await transition(old.soA.id, A, "DELIVERED"), await transition(old.soB.id, B, "DELIVERED")], ["PAYMENT_NOT_SETTLED", "PAYMENT_NOT_SETTLED"]);
    await db.payment.updateMany({ where: { orderId: old.order.id }, data: { status: "PAID" } });
    const oldRows = await payments(old.order.id);
    assert.deepEqual([isStoreOrderPaid(oldRows, old.soA.id), isStoreOrderPaid(oldRows, old.soB.id), summarizeOrderPayments(oldRows, old.order.storeOrders).overall], [true, true, "PAID"]);
    assert.equal(await db.storeOrder.count({ where: { orderId: old.order.id, ...storeOrderPaidWhere() } }), 2, "SQL filter: both store orders of a paid older order");
    assert.deepEqual([await transition(old.soA.id, A, "DELIVERED"), await transition(old.soB.id, B, "DELIVERED")], ["OK", "OK"]);
    const oldCancel = await makeOrder({ legacy: true });
    assert.equal(await transition(oldCancel.soB.id, B, "CANCELLED"), "OK");
    assert.equal((await db.payment.findFirstOrThrow({ where: { orderId: oldCancel.order.id } })).status, "PENDING", "an older order-level payment is not touched by one store's cancel, as before");

    // ---- SQL filter and the pure rule agree on every store order created here
    const all = await db.storeOrder.findMany({ where: { order: { userId: customer.id } }, select: { id: true, order: { select: { payments: { select: { status: true, storeOrderId: true } } } } } });
    const paidIds = new Set((await db.storeOrder.findMany({ where: { order: { userId: customer.id }, ...storeOrderPaidWhere() }, select: { id: true } })).map((row) => row.id));
    const notPaidIds = new Set((await db.storeOrder.findMany({ where: { order: { userId: customer.id }, ...storeOrderNotPaidWhere() }, select: { id: true } })).map((row) => row.id));
    assert.ok(all.length >= 20);
    for (const row of all) {
      assert.equal(paidIds.has(row.id), isStoreOrderPaid(row.order.payments, row.id), row.id);
      assert.equal(notPaidIds.has(row.id), !isStoreOrderPaid(row.order.payments, row.id), row.id);
    }
    assert.equal(fetchCalls, 0, "nothing tried to reach the network");
  } finally {
    console.error = error;
    globalThis.fetch = realFetch;
    await db.$disconnect();
  }
});
