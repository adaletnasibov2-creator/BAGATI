/**
 * EPOINT-B3 on real PostgreSQL: the split start and the settlement of ONE store order's payment.
 *
 * A multi-store order is written exactly as POST /api/orders writes it (the same row builder,
 * lib/payments/store-order-payments.ts), then the real functions of lib/payments/epoint-checkout.ts run against the
 * database with a FAKE Epoint transport: start for store A (two at once), failed start for store B, callback for
 * store A only, repeated and simultaneous callbacks, amount mismatch, declined card + retry, reconcile, Epoint off.
 *
 * Safety: database only through BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL (loopback, port 5433, name contains
 * "verify") with BAGATI_VERIFY_SCHEMA = an already-migrated cat_* scratch schema (never migrates). The Prisma client
 * is created here with that URL and handed to lib/prisma.ts through globalThis.prisma BEFORE any library code is
 * imported, so .env and DATABASE_URL are never used. Epoint is switched on only inside this process, with a key made
 * at run time and example.test addresses; the transport is a function in this file and global fetch throws.
 * Skips (NOT VERIFIED) without the URL, the cluster or the schema.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { encodeEpointData, epointSignature } from "../lib/payments/epoint-signature";
import { storeOrderPaymentRows } from "../lib/payments/store-order-payments";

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
const TEST_PRIVATE = randomBytes(24).toString("hex");
const tag = randomUUID().slice(0, 8);
let fetchCalls = 0;

type Call = { url: string; payload: Record<string, unknown> };
function fakeTransport() {
  const calls: Call[] = [];
  const statuses = new Map<string, { status: string; amount: string }>();
  const state = { fail: false, delayMs: 0 };
  let next = 0;
  const run = async (url: string, body: URLSearchParams) => {
    const payload = JSON.parse(Buffer.from(body.get("data") ?? "", "base64").toString("utf8")) as Record<string, unknown>;
    calls.push({ url, payload });
    if (state.delayMs) await new Promise((done) => setTimeout(done, state.delayMs));
    if (url.endsWith("/split")) {
      if (state.fail) throw new Error("EPOINT_REQUEST_FAILED");
      next += 1;
      return { status: "success", redirect_url: `https://bank.example.test/pay/${next}`, transaction: `te${tag}${next}`, trace_id: `trace-${next}` };
    }
    const transaction = String(payload.transaction);
    const answer = statuses.get(transaction);
    if (!answer) throw new Error("EPOINT_REQUEST_FAILED");
    return { ...answer, transaction, operation_code: "100", trace_id: `trace-status-${transaction}` };
  };
  return { calls, statuses, state, run, split: () => calls.filter((call) => call.url.endsWith("/split")) };
}

function signed(fields: Record<string, unknown>) {
  const data = encodeEpointData(JSON.stringify(fields));
  return { data, signature: epointSignature(TEST_PRIVATE, data) };
}

const EPOINT_ON = {
  EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: TEST_PRIVATE,
  EPOINT_CREATE_PAYMENT_URL: "https://payments.example.test/create", EPOINT_STATUS_URL: "https://payments.example.test/status",
  EPOINT_SPLIT_REQUEST_URL: "https://payments.example.test/split", APP_BASE_URL: "https://shopbagati.com",
};

test("EPOINT-B3 on PostgreSQL: start, failed start, callback for one store only, mismatch, declined + retry, reconcile", async (t) => {
  if ("skip" in guard) { t.skip(`NOT VERIFIED: ${guard.skip}`); return; }
  if ("refuse" in guard) throw new Error(`refusing: ${guard.refuse}`);
  const db = new PrismaClient({ datasources: { db: { url: guard.url } } });
  const [where] = await db.$queryRaw<{ port: number; schema: string; db: string }[]>`SELECT inet_server_port() AS port, current_schema() AS schema, current_database() AS db`;
  if (Number(where.port) !== 5433 || where.schema !== process.env.BAGATI_VERIFY_SCHEMA || !where.db.includes("verify")) throw new Error(`refusing: ${JSON.stringify(where)}`);
  // lib/prisma.ts reuses globalThis.prisma: the library below can only ever reach this guarded client.
  (globalThis as unknown as { prisma: PrismaClient }).prisma = db;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { fetchCalls += 1; throw new Error("network is not allowed in this test"); }) as typeof fetch;
  const savedEnv = Object.fromEntries(Object.keys(EPOINT_ON).map((key) => [key, process.env[key]]));
  Object.assign(process.env, EPOINT_ON);
  const info = console.info; const logs: string[] = [];
  console.info = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
  try {
    const { startStoreOrderEpointCheckout, acceptEpointCallback, reconcileOwnedOrder } = await import("../lib/payments/epoint-checkout");

    // ---- seed: one customer, three stores, one order with three store orders, payments from the route's row builder
    const city = await db.city.create({ data: { name: `Bakı ${tag}`, slug: `baki-${tag}` } });
    const plan = await db.subscriptionPlan.create({ data: { name: `Pro ${tag}`, slug: `pro-${tag}`, monthlyPrice: 49 } });
    const hours = (h: number) => new Date(Date.now() - h * 3_600_000);
    async function makeStore(letter: string, splitUser: string | null) {
      const seller = await db.user.create({ data: { email: `seller-${letter}-${tag}@b3.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: `Mağaza ${letter} ${tag}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `Satıcı ${letter}`, voen: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)).slice(0, 10), legalAddress: "Bakı" } } }, include: { vendorProfile: true } });
      return db.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `Mağaza ${letter} ${tag}`, slug: `store-${letter}-${tag}`, status: "ACTIVE", origin: "SELLER_SUBMITTED", isActive: true, legalInfoApproved: true, deliveryFee: 4, freeDeliveryThreshold: 100, epointSplitUser: splitUser,
        subscription: { create: { planId: plan.id, status: "ACTIVE", startedAt: hours(480), currentPeriodStart: hours(480), currentPeriodEnd: hours(-240), accessSource: "ADMIN_MANUAL" } } } });
    }
    const storeA = await makeStore("a", "i000000002"), storeB = await makeStore("b", "i000000003"), storeC = await makeStore("c", null);
    const customer = await db.user.create({ data: { email: `customer-${tag}@b3.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date() } });
    const stranger = await db.user.create({ data: { email: `stranger-${tag}@b3.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date() } });
    const D = (value: string) => new Prisma.Decimal(value);
    const createdAt = new Date();
    // Goods 103.99 + 80.00 + 10.00 = 193.99; delivery 4.00 for B and C (A is above its free-delivery limit): total 201.99.
    const order = await db.order.create({
      data: { userId: customer.id, status: "PENDING", subtotal: D("193.99"), deliveryFee: D("8.00"), total: D("201.99"), addressSnapshot: { recipientName: "Test", phone: "+994551234567", line1: "Test" },
        storeOrders: { create: [
          { storeId: storeA.id, status: "NEW", createdAt, subtotal: D("103.99"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("0.00") },
          { storeId: storeB.id, status: "NEW", createdAt, subtotal: D("80.00"), commissionRateSnapshot: D("0.1500"), deliveryFee: D("4.00") },
          { storeId: storeC.id, status: "NEW", createdAt, subtotal: D("10.00"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("4.00") },
        ] } },
      include: { storeOrders: true },
    });
    const splitUsers = new Map<string, unknown>([[storeA.id, storeA.epointSplitUser], [storeB.id, storeB.epointSplitUser], [storeC.id, storeC.epointSplitUser]]);
    await db.payment.createMany({ data: storeOrderPaymentRows(order.id, order.storeOrders, createdAt, splitUsers) });
    const so = (storeId: string) => order.storeOrders.find((row) => row.storeId === storeId)!;
    const soA = so(storeA.id), soB = so(storeB.id), soC = so(storeC.id);
    const payment = async (storeOrderId: string) => db.payment.findFirstOrThrow({ where: { storeOrderId } });
    const state = async (storeOrderId: string) => { const row = await payment(storeOrderId); return [row.status, row.providerReference]; };
    const audits = async (action: string) => db.auditLog.count({ where: { action, entityId: { in: [(await payment(soA.id)).id, (await payment(soB.id)).id, (await payment(soC.id)).id, order.id] } } });

    // The rows as the order route writes them: goods only, split snapshot, the store's Epoint ID of this moment.
    const rows = await db.payment.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(rows.map((row) => [row.amount.toFixed(2), row.sellerAmount?.toFixed(2), row.platformAmount?.toFixed(2), row.splitUser, row.status, row.providerReference]), [
      ["103.99", "93.59", "10.40", "i000000002", "PENDING", null], ["80.00", "68.00", "12.00", "i000000003", "PENDING", null], ["10.00", "9.00", "1.00", null, "PENDING", null],
    ]);
    assert.equal(rows.reduce((sum, row) => sum.add(row.amount), D("0")).toFixed(2), "193.99", "payments sum to the goods, never to the total with delivery");

    const transport = fakeTransport();
    const paymentA = await payment(soA.id), paymentB = await payment(soB.id);

    // ---- start for store A, two requests at the same moment: exactly one reaches Epoint
    transport.state.delayMs = 150;
    const both = await Promise.all([startStoreOrderEpointCheckout(customer.id, soA.id, transport.run), startStoreOrderEpointCheckout(customer.id, soA.id, transport.run)]);
    transport.state.delayMs = 0;
    assert.deepEqual(both.map((result) => (result.ok ? "ok" : result.code)).sort(), ["ATTEMPT_IN_PROGRESS", "ok"]);
    assert.equal(transport.split().length, 1);
    const sent = transport.split()[0].payload;
    assert.deepEqual([sent.amount, sent.split_amount, sent.split_user, sent.currency, sent.language, sent.public_key], ["10.40", "93.59", "i000000002", "AZN", "az", "i000000001"]);
    assert.equal(sent.success_redirect_url, `https://shopbagati.com/orders/${order.id}?payment=return&store=${soA.id}`); // EPOINT-D added the store order
    assert.equal(String(sent.order_id).split(".")[0], paymentA.id);
    const txA1 = `te${tag}1`;
    assert.deepEqual(await state(soA.id), ["PENDING", txA1]);
    assert.equal(await db.auditLog.count({ where: { action: "EPOINT_SPLIT_ATTEMPT_STARTED", entityType: "Payment", entityId: paymentA.id } }), 1);
    // EPOINT-SPLIT-AMOUNT-FIX-1: the started row keeps how the try was sent; the settlement reads the mode back.
    const startedMeta = (await db.auditLog.findFirstOrThrow({ where: { action: "EPOINT_SPLIT_ATTEMPT_STARTED", entityId: paymentA.id } })).metadata as Record<string, unknown>;
    assert.deepEqual([startedMeta.amountMode, startedMeta.sentAmount, startedMeta.sentSplitAmount, startedMeta.transaction], ["sum", "10.40", "93.59", txA1]);

    // ---- a later admin change of the store's Epoint ID never redirects this payment
    await db.store.update({ where: { id: storeA.id }, data: { epointSplitUser: "i000000099" } });
    const second = await startStoreOrderEpointCheckout(customer.id, soA.id, transport.run);
    assert.equal(second.ok, true, "an abandoned try does not block a new one");
    assert.equal(transport.split()[1].payload.split_user, "i000000002", "the snapshot, not the store's new value");
    assert.notEqual(transport.split()[1].payload.order_id, sent.order_id, "a new order_id per try");
    const txA2 = `te${tag}2`;
    assert.deepEqual(await state(soA.id), ["PENDING", txA2]);

    // ---- refusals: another customer, a store without an Epoint ID; nothing is sent, nothing is written
    const before = transport.calls.length;
    assert.deepEqual(await startStoreOrderEpointCheckout(stranger.id, soA.id, transport.run), { ok: false, code: "STORE_ORDER_NOT_FOUND" });
    assert.deepEqual(await startStoreOrderEpointCheckout(customer.id, soC.id, transport.run), { ok: false, code: "NO_SPLIT_USER" });
    assert.equal(transport.calls.length, before);
    assert.deepEqual(await state(soC.id), ["PENDING", null]);

    // ---- a failed start for store B releases the claim in the database; the retry works
    transport.state.fail = true;
    assert.deepEqual(await startStoreOrderEpointCheckout(customer.id, soB.id, transport.run), { ok: false, code: "EPOINT_REQUEST_FAILED" });
    assert.deepEqual(await state(soB.id), ["PENDING", null], "not locked");
    transport.state.fail = false;

    // ---- callback for store A only (the FIRST try's bank page was paid: an older try still pays the payment)
    transport.statuses.set(txA1, { status: "success", amount: "103.99" });
    const paid = signed({ order_id: sent.order_id, status: "success", transaction: txA1, amount: "103.99", operation_code: "100", code: "000", trace_id: "trace-cb" });
    const five = await Promise.all(Array.from({ length: 5 }, () => acceptEpointCallback(paid.data, paid.signature, transport.run)));
    assert.deepEqual(five.map((result) => result.code).sort(), ["PAID", "UNCHANGED", "UNCHANGED", "UNCHANGED", "UNCHANGED"], "five simultaneous callbacks apply once");
    assert.deepEqual(await state(soA.id), ["PAID", txA1]);
    assert.deepEqual(await state(soB.id), ["PENDING", null], "store B stays PENDING");
    assert.deepEqual(await state(soC.id), ["PENDING", null], "store C stays PENDING");
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status, "PENDING", "the order row is not touched");
    assert.deepEqual(await acceptEpointCallback(paid.data, paid.signature, transport.run), { ok: true, status: 200, code: "UNCHANGED" });
    assert.deepEqual(await startStoreOrderEpointCheckout(customer.id, soA.id, transport.run), { ok: false, code: "ALREADY_PAID" });
    // The second try of A is paid too (a real double charge): unchanged, one audit row for a manual refund.
    transport.statuses.set(txA2, { status: "success", amount: "103.99" });
    const twice = signed({ order_id: transport.split()[1].payload.order_id, status: "success", transaction: txA2, amount: "103.99", operation_code: "100" });
    assert.deepEqual(await acceptEpointCallback(twice.data, twice.signature, transport.run), { ok: true, status: 200, code: "UNCHANGED" });
    assert.deepEqual(await state(soA.id), ["PAID", txA1]);
    assert.equal(await audits("EPOINT_SPLIT_DUPLICATE_PAID"), 1);

    // ---- bad signature: nothing changes
    assert.deepEqual(await acceptEpointCallback(paid.data, `${paid.signature.startsWith("x") ? "y" : "x"}${paid.signature.slice(1)}`, transport.run), { ok: false, status: 400, code: "EPOINT_SIGNATURE_INVALID" });

    // ---- store B: amount mismatch is never PAID and is recorded; a declined card keeps it PENDING and a retry works
    const startB = await startStoreOrderEpointCheckout(customer.id, soB.id, transport.run);
    assert.equal(startB.ok, true);
    const orderIdB = transport.split().at(-1)!.payload.order_id;
    const txB1 = startB.ok ? startB.transaction : "";
    transport.statuses.set(txB1, { status: "success", amount: "68.00" });
    const share = signed({ order_id: orderIdB, status: "success", transaction: txB1, amount: "68.00", operation_code: "100" });
    assert.deepEqual(await acceptEpointCallback(share.data, share.signature, transport.run), { ok: false, status: 422, code: "AMOUNT" });
    assert.deepEqual(await state(soB.id), ["PENDING", txB1]);
    assert.equal(await db.auditLog.count({ where: { action: "EPOINT_SPLIT_AMOUNT_MISMATCH", entityId: paymentB.id } }), 1);
    transport.statuses.set(txB1, { status: "failed", amount: "80.00" });
    const declined = signed({ order_id: orderIdB, status: "failed", transaction: txB1, amount: "80.00", operation_code: "100", code: "116" });
    assert.deepEqual(await acceptEpointCallback(declined.data, declined.signature, transport.run), { ok: true, status: 200, code: "ATTEMPT_FAILED" });
    assert.deepEqual(await state(soB.id), ["PENDING", null]);
    const retryB = await startStoreOrderEpointCheckout(customer.id, soB.id, transport.run);
    assert.equal(retryB.ok, true);
    const txB2 = retryB.ok ? retryB.transaction : "";

    // ---- reconcile ("check my payment"): B's new try is paid, the callback never came
    assert.deepEqual(await reconcileOwnedOrder(customer.id, order.id, transport.run, soA.id), { ok: true, status: "PAID" });
    assert.deepEqual(await reconcileOwnedOrder(customer.id, order.id, transport.run), { ok: true, status: "PENDING" }, "B unreachable and C unpaid: still pending");
    transport.statuses.set(txB2, { status: "success", amount: "80.00" });
    assert.deepEqual(await reconcileOwnedOrder(customer.id, order.id, transport.run, soB.id), { ok: true, status: "PAID" });
    assert.deepEqual([await state(soA.id), await state(soB.id), await state(soC.id)], [["PAID", txA1], ["PAID", txB2], ["PENDING", null]]);
    assert.deepEqual(await reconcileOwnedOrder(stranger.id, order.id, transport.run), { ok: false, code: "ORDER_NOT_FOUND" });

    // ---- paid after the store order was cancelled: PAID + the existing audit action, nothing refunded
    const order2 = await db.order.create({
      data: { userId: customer.id, status: "PENDING", subtotal: D("50.00"), deliveryFee: D("4.00"), total: D("54.00"), addressSnapshot: { recipientName: "Test" },
        storeOrders: { create: [{ storeId: storeB.id, status: "NEW", createdAt, subtotal: D("50.00"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("4.00") }] } },
      include: { storeOrders: true },
    });
    await db.payment.createMany({ data: storeOrderPaymentRows(order2.id, order2.storeOrders, createdAt, splitUsers) });
    const soD = order2.storeOrders[0];
    const startD = await startStoreOrderEpointCheckout(customer.id, soD.id, transport.run);
    assert.equal(startD.ok, true);
    await db.storeOrder.update({ where: { id: soD.id }, data: { status: "CANCELLED" } });
    assert.deepEqual(await startStoreOrderEpointCheckout(customer.id, soD.id, transport.run), { ok: false, code: "STORE_ORDER_CANCELLED" });
    const txD = startD.ok ? startD.transaction : "";
    transport.statuses.set(txD, { status: "success", amount: "50.00" });
    const late = signed({ order_id: transport.split().at(-1)!.payload.order_id, status: "success", transaction: txD, amount: "50.00", operation_code: "100" });
    assert.deepEqual(await acceptEpointCallback(late.data, late.signature, transport.run), { ok: true, status: 200, code: "PAID" });
    assert.equal(await db.auditLog.count({ where: { action: "PAYMENT_PAID_AFTER_CANCELLATION", entityType: "Order", entityId: order2.id } }), 1);

    // ---- no Payment row was ever created or deleted by the flow; nothing left the machine; logs hold no secrets
    assert.equal(await db.payment.count({ where: { orderId: { in: [order.id, order2.id] } } }), 4);
    assert.equal(fetchCalls, 0);
    assert.ok(transport.calls.every((call) => call.url.startsWith("https://payments.example.test/")));
    const all = logs.join("\n");
    assert.ok(logs.length > 10);
    assert.doesNotMatch(all, new RegExp(TEST_PRIVATE));
    assert.doesNotMatch(all, /i000000002|i000000003|signature|"data"/);

    // ---- Epoint off: the start answers EPOINT_NOT_CONFIGURED, the callback 503; nothing is read from Epoint
    for (const key of Object.keys(EPOINT_ON)) delete process.env[key];
    const calls = transport.calls.length;
    assert.deepEqual(await startStoreOrderEpointCheckout(customer.id, soC.id, transport.run), { ok: false, code: "EPOINT_NOT_CONFIGURED" });
    assert.deepEqual(await acceptEpointCallback(paid.data, paid.signature, transport.run), { ok: false, status: 503, code: "EPOINT_NOT_CONFIGURED" });
    assert.deepEqual(await reconcileOwnedOrder(customer.id, order.id, transport.run), { ok: true, status: "PENDING" }, "stored status of the newest row, as before");
    assert.equal(transport.calls.length, calls);
  } finally {
    console.info = info;
    globalThis.fetch = realFetch;
    for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await db.$disconnect();
  }
});
