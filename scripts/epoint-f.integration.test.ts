/**
 * EPOINT-F on real PostgreSQL: the admin payments overview query, the attention rules, "Geri ödənilib kimi qeyd et"
 * (once, audited, then no longer "refund needed" in the B2 reader and the refunds list) and "Epoint-də yoxla" with
 * Epoint off (the stored status, nobody contacted).
 *
 * Safety: database only through BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL (loopback, port 5433, name contains "verify")
 * with BAGATI_VERIFY_SCHEMA = an already-migrated cat_* scratch schema. The Prisma client is created here and handed to
 * lib/prisma.ts through globalThis.prisma before any library code is imported (.env and DATABASE_URL are never used).
 * Epoint stays off (the switch is removed from this process's environment); global fetch throws. Rerunnable: every
 * row carries a random tag and the assertions look at this run's rows (or the run's own stores) only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";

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

test("EPOINT-F on PostgreSQL: overview counts/filters/bounds, attention reasons, mark refunded once, check with Epoint off", async (t) => {
  if ("skip" in guard) { t.skip(`NOT VERIFIED: ${guard.skip}`); return; }
  if ("refuse" in guard) throw new Error(`refusing: ${guard.refuse}`);
  const db = new PrismaClient({ datasources: { db: { url: guard.url } } });
  const [where] = await db.$queryRaw<{ port: number; schema: string; db: string }[]>`SELECT inet_server_port() AS port, current_schema() AS schema, current_database() AS db`;
  if (Number(where.port) !== 5433 || where.schema !== process.env.BAGATI_VERIFY_SCHEMA || !where.db.includes("verify")) throw new Error(`refusing: ${JSON.stringify(where)}`);
  (globalThis as unknown as { prisma: PrismaClient }).prisma = db;
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => { fetchCalls += 1; throw new Error("network is not allowed in this test"); }) as typeof fetch;
  const savedSwitch = process.env.EPOINT_PAYMENTS_ENABLED;
  delete process.env.EPOINT_PAYMENTS_ENABLED;
  try {
    const F = await import("../lib/admin-payments");
    const { readEpointConfig } = await import("../lib/payments/epoint-config");
    const { storeOrderPaidWhere, storeOrderRefundNeeded } = await import("../lib/payments/store-order-paid");
    const { SPLIT_AUDIT } = await import("../lib/payments/epoint-split");
    assert.equal(readEpointConfig(), null, "Epoint is off in this process");

    // ---- the migration is applied: the new index exists on this schema
    const indexes = await db.$queryRaw<{ indexname: string; indexdef: string }[]>`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'Payment' AND indexname = 'Payment_status_createdAt_idx'`;
    assert.equal(indexes.length, 1);
    assert.match(indexes[0].indexdef, /\("status", "createdAt"\)|\(status, "createdAt"\)/);

    // ---- seed: an admin, two stores, a customer, orders with per-store payments and one older order-level payment
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const city = await db.city.create({ data: { name: `Bakı ${tag}`, slug: `baki-${tag}` } });
    const admin = await db.user.create({ data: { email: `admin-${tag}@f.invalid`, passwordHash: "x", role: "ADMIN", emailVerifiedAt: new Date() } });
    async function makeStore(letter: string) {
      const seller = await db.user.create({ data: { email: `seller-${letter}-${tag}@f.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: `Mağaza ${letter} ${tag}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `Satıcı ${letter}`, voen: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)).slice(0, 10), legalAddress: "Bakı" } } }, include: { vendorProfile: true } });
      return db.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `Mağaza ${letter} ${tag}`, slug: `store-${letter}-${tag}`, status: "ACTIVE", origin: "SELLER_SUBMITTED", isActive: true, legalInfoApproved: true, deliveryFee: 4, freeDeliveryThreshold: 100, epointSplitUser: `i00000000${letter === "a" ? 2 : 3}` } });
    }
    const A = await makeStore("a"), B = await makeStore("b");
    const customer = await db.user.create({ data: { email: `customer-${tag}@f.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date() } });
    async function makeOrder(statusA: string, statusB: string, createdAt = new Date()) {
      return db.order.create({
        data: { userId: customer.id, status: "PENDING", createdAt, subtotal: D("100.00"), deliveryFee: D("4.00"), total: D("104.00"), addressSnapshot: { recipientName: "Test" },
          storeOrders: { create: [
            { storeId: A.id, status: statusA as never, createdAt, subtotal: D("60.00"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("0.00") },
            { storeId: B.id, status: statusB as never, createdAt, subtotal: D("40.00"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("4.00") },
          ] } },
        include: { storeOrders: true },
      });
    }
    const pay = (orderId: string, storeOrderId: string | null, status: string, amount: string, extra: Partial<Prisma.PaymentUncheckedCreateInput> = {}) => db.payment.create({ data: {
      orderId, storeOrderId, status: status as never, amount: D(amount), provider: "epoint",
      ...(storeOrderId ? { sellerAmount: D((Number(amount) * 0.9).toFixed(2)), platformAmount: D((Number(amount) * 0.1).toFixed(2)), commissionRateSnapshot: D("0.1000") } : {}), ...extra,
    } });
    const soOf = (order: { storeOrders: Array<{ id: string; storeId: string }> }, storeId: string) => order.storeOrders.find((row) => row.storeId === storeId)!.id;

    // 1. paid, then store A cancelled: A needs a refund; B paid and confirmed does not.
    const o1 = await makeOrder("CANCELLED", "CONFIRMED");
    const p1A = await pay(o1.id, soOf(o1, A.id), "PAID", "60.00", { providerReference: `te-${tag}-1a` });
    const p1B = await pay(o1.id, soOf(o1, B.id), "PAID", "40.00", { providerReference: `te-${tag}-1b` });
    // 2. returned store order with a paid payment: also a refund candidate.
    const o2 = await makeOrder("RETURNED", "NEW");
    const p2A = await pay(o2.id, soOf(o2, A.id), "PAID", "60.00", { providerReference: `te-${tag}-2a` });
    const p2B = await pay(o2.id, soOf(o2, B.id), "PENDING", "40.00");
    // 3. open tries: one started 40 minutes ago (stale), one restarted 5 minutes ago (not stale), one claim (not a try).
    const o3 = await makeOrder("NEW", "NEW", ago(120));
    const p3A = await pay(o3.id, soOf(o3, A.id), "PENDING", "60.00", { providerReference: `te-${tag}-3a`, createdAt: ago(120) });
    const p3B = await pay(o3.id, soOf(o3, B.id), "PENDING", "40.00", { providerReference: `te-${tag}-3b`, createdAt: ago(120) });
    const o4 = await makeOrder("NEW", "NEW", ago(120));
    const p4A = await pay(o4.id, soOf(o4, A.id), "PENDING", "60.00", { providerReference: `claim:${tag}`, createdAt: ago(120) });
    await db.auditLog.createMany({ data: [
      { action: SPLIT_AUDIT.attemptStarted, entityType: "Payment", entityId: p3A.id, createdAt: ago(40), metadata: { paymentId: p3A.id } },
      { action: SPLIT_AUDIT.attemptStarted, entityType: "Payment", entityId: p3B.id, createdAt: ago(90), metadata: { paymentId: p3B.id } },
      { action: SPLIT_AUDIT.attemptStarted, entityType: "Payment", entityId: p3B.id, createdAt: ago(5), metadata: { paymentId: p3B.id } },
    ] });
    // 4. mismatch and duplicate audit rows (with secrets in the metadata that must never be shown).
    const o5 = await makeOrder("CONFIRMED", "CONFIRMED");
    const p5A = await pay(o5.id, soOf(o5, A.id), "PAID", "60.00", { providerReference: `te-${tag}-5a` });
    const p5B = await pay(o5.id, soOf(o5, B.id), "FAILED", "40.00");
    await db.auditLog.createMany({ data: [
      { action: SPLIT_AUDIT.amountMismatch, entityType: "Payment", entityId: p5A.id, metadata: { paymentId: p5A.id, bankCode: "000", traceId: `trace-${tag}`, card_mask: "411111******1111", rrn: "123456789012" } },
      { action: SPLIT_AUDIT.duplicatePaid, entityType: "Payment", entityId: p5B.id, metadata: { paymentId: p5B.id, signature: "SIG", data: "DATA" } },
    ] });
    // 5. an older order-level payment of an order with a cancelled store order: needs a refund, but no mark (no store).
    const o6 = await makeOrder("CANCELLED", "CONFIRMED");
    const p6 = await pay(o6.id, null, "PAID", "104.00", { providerReference: `te-${tag}-6` });
    // 6. many payments for store A to page through.
    const o7 = await makeOrder("NEW", "NEW");
    await db.payment.createMany({ data: Array.from({ length: 26 }, (_, index) => ({ orderId: o7.id, storeOrderId: soOf(o7, A.id), status: "FAILED" as const, amount: D("60.00"), provider: "epoint", createdAt: ago(200 + index) })) });

    // ---- attention reasons
    const reasons = await F.attentionReasons(db, new Date());
    const mine = (id: string) => reasons.get(id) ?? [];
    assert.deepEqual(mine(p1A.id), ["REFUND_NEEDED"]);
    assert.deepEqual(mine(p2A.id), ["REFUND_NEEDED"]);
    assert.deepEqual(mine(p6.id), ["REFUND_NEEDED"]);
    assert.deepEqual(mine(p3A.id), ["STALE_TRY"]);
    assert.deepEqual(mine(p5A.id), ["AMOUNT_MISMATCH"]);
    assert.deepEqual(mine(p5B.id), ["DUPLICATE_PAID"]);
    for (const id of [p1B.id, p2B.id, p3B.id, p4A.id]) assert.deepEqual(mine(id), [], id);

    // ---- overview: store filter, page bounds, counts per status match the database, search, attention filter
    const storeA = { ...F.parseAdminPaymentQuery({ store: A.id }) };
    const pageOne = await F.loadAdminPayments(db, storeA);
    const totalA = await db.payment.count({ where: { storeOrder: { storeId: A.id } } });
    assert.equal(totalA, 5 + 26, "orders 1-5 (one each) + 26; the order-level payment has no store");
    assert.equal(pageOne.total, totalA);
    assert.equal(pageOne.items.length, 25, "bounded page");
    const pageTwo = await F.loadAdminPayments(db, { ...storeA, page: 2 });
    assert.equal(pageTwo.items.length, totalA - 25);
    assert.equal(new Set([...pageOne.items, ...pageTwo.items].map((item) => item.id)).size, totalA, "no row twice, none missing");
    assert.ok(pageOne.stores.some((store) => store.id === A.id) && pageOne.stores.some((store) => store.id === B.id));
    for (const status of ["PENDING", "PAID", "FAILED", "REFUNDED"] as const) {
      const listed = await F.loadAdminPayments(db, { ...storeA, filter: status });
      assert.equal(listed.total, await db.payment.count({ where: { status, storeOrder: { storeId: A.id } } }), status);
      assert.ok(listed.items.every((item) => item.status === status));
    }
    const attentionA = await F.loadAdminPayments(db, { ...storeA, filter: "ATTENTION" });
    assert.deepEqual(new Set(attentionA.items.map((item) => item.id)), new Set([p1A.id, p2A.id, p3A.id, p5A.id]));
    const search = await F.loadAdminPayments(db, F.parseAdminPaymentQuery({ q: `#${o1.id.slice(-8).toUpperCase()}` }));
    assert.deepEqual(new Set(search.items.map((item) => item.id)), new Set([p1A.id, p1B.id]));
    // Row view: shares, store, the mark only where allowed, safe audit fields only; the legacy row has no store.
    const row1A = pageOne.items.find((item) => item.id === p1A.id) ?? pageTwo.items.find((item) => item.id === p1A.id)!;
    assert.deepEqual([row1A.amount, row1A.sellerAmount, row1A.platformAmount, row1A.storeName, row1A.canMarkRefunded], ["60.00", "54.00", "6.00", A.name, true]);
    const all5 = await F.loadAdminPayments(db, F.parseAdminPaymentQuery({ q: o5.id.slice(-8) }));
    const row5A = all5.items.find((item) => item.id === p5A.id)!;
    assert.deepEqual(row5A.audit.map((entry) => entry.fields), [["000", `trace-${tag}`]]);
    assert.doesNotMatch(JSON.stringify(all5.items), /411111|123456789012|"SIG"|"DATA"|card_mask|rrn|signature/);
    const legacy = (await F.loadAdminPayments(db, F.parseAdminPaymentQuery({ q: o6.id.slice(-8) }))).items.find((item) => item.id === p6.id)!;
    assert.deepEqual([legacy.storeId, legacy.storeName, legacy.canMarkRefunded, legacy.reasons], [null, null, false, ["REFUND_NEEDED"]]);

    // ---- refunds list and the B2 reader BEFORE the mark
    const refundsList = () => db.storeOrder.findMany({ where: { status: "CANCELLED", ...storeOrderPaidWhere(), storeId: A.id }, select: { id: true } });
    const refundNeeded = async (storeOrderId: string) => storeOrderRefundNeeded(await db.payment.findMany({ where: { orderId: o1.id }, select: { status: true, storeOrderId: true, providerReference: true } }), { id: storeOrderId, status: "CANCELLED" });
    assert.ok((await refundsList()).some((row) => row.id === soOf(o1, A.id)));
    assert.equal(await refundNeeded(soOf(o1, A.id)), true);

    // ---- mark refunded through the real handler and a real transaction
    const deps = (over: Partial<import("../lib/admin-payments").MarkDeps> = {}): import("../lib/admin-payments").MarkDeps => ({
      requireAdmin: async () => ({ id: admin.id }), csrf: () => null, allow: () => true, readBody: async () => ({}),
      transaction: (fn) => db.$transaction((tx) => fn(tx)), ...over,
    });
    const first = await F.handleAdminPaymentRefunded(p1A.id, deps());
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { status: "REFUNDED", label: "Geri qaytarılıb", changed: true });
    const second = await F.handleAdminPaymentRefunded(p1A.id, deps());
    assert.deepEqual(await second.json(), { status: "REFUNDED", label: "Geri qaytarılıb", changed: false });
    // Two clicks at the same time: the row lock lets exactly one of them change it.
    const both = await Promise.all([F.handleAdminPaymentRefunded(p2A.id, deps()), F.handleAdminPaymentRefunded(p2A.id, deps())]);
    assert.deepEqual((await Promise.all(both.map((response) => response.json()))).map((body) => body.changed).sort(), [false, true]);
    assert.equal((await db.payment.findUniqueOrThrow({ where: { id: p1A.id } })).status, "REFUNDED");
    const marks = await db.auditLog.findMany({ where: { action: "ADMIN_PAYMENT_MARKED_REFUNDED", entityId: { in: [p1A.id, p2A.id] } }, orderBy: { createdAt: "asc" } });
    assert.equal(marks.length, 2, "one audit row per payment, never two");
    const markOf1 = marks.find((row) => row.entityId === p1A.id)!;
    assert.equal(markOf1.actorId, admin.id);
    assert.deepEqual(markOf1.metadata, { paymentId: p1A.id, storeOrderId: soOf(o1, A.id), amount: "60.00", adminId: admin.id });
    // Refused: paid but confirmed, the legacy payment, a pending payment. Nothing changes.
    for (const [id, status] of [[p1B.id, "PAID"], [p6.id, "PAID"], [p2B.id, "PENDING"]] as const) {
      const refused = await F.handleAdminPaymentRefunded(id, deps());
      assert.equal(refused.status, 409, id);
      assert.equal((await db.payment.findUniqueOrThrow({ where: { id } })).status, status);
    }
    assert.equal(await db.auditLog.count({ where: { action: "ADMIN_PAYMENT_MARKED_REFUNDED", entityId: { in: [p1B.id, p6.id, p2B.id] } } }), 0);

    // ---- AFTER the mark: not "refund needed" any more (B2 reader, refunds list, overview reasons); listed as REFUNDED
    assert.equal(await refundNeeded(soOf(o1, A.id)), false);
    assert.ok(!(await refundsList()).some((row) => row.id === soOf(o1, A.id)));
    const after = await F.attentionReasons(db, new Date());
    assert.equal(after.get(p1A.id), undefined);
    assert.equal(after.get(p2A.id), undefined);
    const refunded = await F.loadAdminPayments(db, { ...storeA, filter: "REFUNDED" });
    assert.deepEqual(new Set(refunded.items.map((item) => item.id)), new Set([p1A.id, p2A.id]));
    const audited = refunded.items.find((item) => item.id === p1A.id)!;
    assert.deepEqual(audited.audit.map((entry) => entry.label), ["Ödəniş geri ödənilib kimi qeyd edildi"]);

    // ---- "Epoint-də yoxla" with Epoint off: the stored status, nobody asked, audited
    let remote = 0;
    const check = await F.handleAdminPaymentCheck(p3A.id, {
      requireAdmin: async () => ({ id: admin.id }), csrf: () => null, allow: () => true,
      loadPayment: (id) => db.payment.findUnique({ where: { id }, select: { id: true, status: true, providerReference: true, storeOrderId: true } }),
      epointEnabled: () => readEpointConfig() !== null,
      checkRemote: async () => { remote += 1; return "PAID"; },
      audit: async ({ actorId, paymentId, metadata }) => { await db.auditLog.create({ data: { actorId, action: F.ADMIN_PAYMENT_STATUS_CHECKED, entityType: "Payment", entityId: paymentId, metadata } }); },
    });
    assert.deepEqual(await check.json(), { status: "PENDING", label: "Gözləyir", epointAsked: false });
    assert.equal(remote, 0);
    const checked = await db.auditLog.findMany({ where: { action: "ADMIN_PAYMENT_STATUS_CHECKED", entityId: p3A.id } });
    assert.equal(checked.length, 1);
    assert.deepEqual(checked[0].metadata, { paymentId: p3A.id, storeOrderId: soOf(o3, A.id), statusBefore: "PENDING", statusAfter: "PENDING", epointAsked: "no", result: "STORED" });
    assert.equal((await db.payment.findUniqueOrThrow({ where: { id: p3A.id } })).status, "PENDING");
    assert.equal(fetchCalls, 0, "nothing contacted anyone");
  } finally {
    globalThis.fetch = realFetch;
    if (savedSwitch === undefined) delete process.env.EPOINT_PAYMENTS_ENABLED; else process.env.EPOINT_PAYMENTS_ENABLED = savedSwitch;
    await db.$disconnect();
  }
});
