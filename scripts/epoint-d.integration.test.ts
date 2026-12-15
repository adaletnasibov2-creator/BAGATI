/**
 * EPOINT-D on real PostgreSQL: the seller-share callback, the failed-try audit row and the expiry runtime's split check.
 *
 * Orders are written with the order route's own payment-row builder; tries are started through the real start
 * (startStoreOrderEpointCheckout) with a FAKE transport. Then: a callback whose amount is the SELLER share pays store A
 * only and its audit row says "seller"; a declined try writes the bank code only; the expiry tick (switch on only inside
 * this call, settings reader stubbed) asks the fake Epoint through the SPLIT settlement and never expires a store
 * order Epoint reports as paid, while the untouched store order of the same order expires.
 *
 * Safety: database only through BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL (loopback, port 5433, name contains "verify")
 * with BAGATI_VERIFY_SCHEMA = an already-migrated cat_* scratch schema. The Prisma client is created here and handed to
 * lib/prisma.ts through globalThis.prisma before any library code is imported (.env and DATABASE_URL are never used).
 * Epoint is switched on only inside this process with a key made at run time; global fetch throws.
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
const D = (value: string) => new Prisma.Decimal(value);

function fakeTransport() {
  const calls: Array<{ url: string; payload: Record<string, unknown> }> = [];
  const statuses = new Map<string, Record<string, string>>();
  let next = 0;
  const run = async (url: string, body: URLSearchParams) => {
    const payload = JSON.parse(Buffer.from(body.get("data") ?? "", "base64").toString("utf8")) as Record<string, unknown>;
    calls.push({ url, payload });
    if (url.endsWith("/split")) { next += 1; return { status: "success", redirect_url: `https://bank.example.test/pay/${next}`, transaction: `te${tag}${next}`, trace_id: `trace-${next}` }; }
    const transaction = String(payload.transaction);
    const answer = statuses.get(transaction);
    if (!answer) throw new Error("EPOINT_REQUEST_FAILED");
    return { operation_code: "100", ...answer, transaction, trace_id: `trace-status-${transaction}` };
  };
  return { calls, statuses, run, split: () => calls.filter((call) => call.url.endsWith("/split")) };
}
const signed = (fields: Record<string, unknown>) => { const data = encodeEpointData(JSON.stringify(fields)); return { data, signature: epointSignature(TEST_PRIVATE, data) }; };

const EPOINT_ON = {
  EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: TEST_PRIVATE,
  EPOINT_CREATE_PAYMENT_URL: "https://payments.example.test/create", EPOINT_STATUS_URL: "https://payments.example.test/status",
  EPOINT_SPLIT_REQUEST_URL: "https://payments.example.test/split", APP_BASE_URL: "https://shopbagati.com",
};

test("EPOINT-D on PostgreSQL: a callback with BAGATI's part pays store A only ('primary'); failed try audits the bank code; expiry checks the split status", async (t) => {
  if ("skip" in guard) { t.skip(`NOT VERIFIED: ${guard.skip}`); return; }
  if ("refuse" in guard) throw new Error(`refusing: ${guard.refuse}`);
  const db = new PrismaClient({ datasources: { db: { url: guard.url } } });
  const [where] = await db.$queryRaw<{ port: number; schema: string; db: string }[]>`SELECT inet_server_port() AS port, current_schema() AS schema, current_database() AS db`;
  if (Number(where.port) !== 5433 || where.schema !== process.env.BAGATI_VERIFY_SCHEMA || !where.db.includes("verify")) throw new Error(`refusing: ${JSON.stringify(where)}`);
  (globalThis as unknown as { prisma: PrismaClient }).prisma = db;
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => { fetchCalls += 1; throw new Error("network is not allowed in this test"); }) as typeof fetch;
  const saved = Object.fromEntries(Object.keys(EPOINT_ON).map((key) => [key, process.env[key]]));
  Object.assign(process.env, EPOINT_ON);
  const info = console.info, error = console.error; const logs: string[] = [];
  console.info = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
  console.error = () => undefined;
  try {
    const { startStoreOrderEpointCheckout, acceptEpointCallback } = await import("../lib/payments/epoint-checkout");
    const { checkRemotePayment } = await import("../lib/order-expiry-runtime");
    const { runOrderExpiryTick } = await import("../lib/order-expiry");
    const { SETTING_KEYS } = await import("../lib/settings/registry");

    // ---- seed: a customer, two stores with an Epoint ID, orders written as the order route writes them
    const city = await db.city.create({ data: { name: `Bakı ${tag}`, slug: `baki-${tag}` } });
    const plan = await db.subscriptionPlan.create({ data: { name: `Pro ${tag}`, slug: `pro-${tag}`, monthlyPrice: 49 } });
    const hours = (h: number) => new Date(Date.now() - h * 3_600_000);
    async function makeStore(letter: string, splitUser: string) {
      const seller = await db.user.create({ data: { email: `seller-${letter}-${tag}@d.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: `Mağaza ${letter} ${tag}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `Satıcı ${letter}`, voen: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)).slice(0, 10), legalAddress: "Bakı" } } }, include: { vendorProfile: true } });
      return db.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `Mağaza ${letter} ${tag}`, slug: `store-${letter}-${tag}`, status: "ACTIVE", origin: "SELLER_SUBMITTED", isActive: true, legalInfoApproved: true, deliveryFee: 4, freeDeliveryThreshold: 100, epointSplitUser: splitUser,
        subscription: { create: { planId: plan.id, status: "ACTIVE", startedAt: hours(480), currentPeriodStart: hours(480), currentPeriodEnd: hours(-240), accessSource: "ADMIN_MANUAL" } } } });
    }
    const A = await makeStore("a", "i000000002"), B = await makeStore("b", "i000000003");
    const customer = await db.user.create({ data: { email: `customer-${tag}@d.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date() } });
    const splitUsers = new Map<string, unknown>([[A.id, A.epointSplitUser], [B.id, B.epointSplitUser]]);
    async function makeOrder(createdAt = new Date()) {
      const order = await db.order.create({
        data: { userId: customer.id, status: "PENDING", createdAt, subtotal: D("183.99"), deliveryFee: D("4.00"), total: D("187.99"), addressSnapshot: { recipientName: "Test" },
          storeOrders: { create: [
            { storeId: A.id, status: "NEW", createdAt, subtotal: D("103.99"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("0.00") },
            { storeId: B.id, status: "NEW", createdAt, subtotal: D("80.00"), commissionRateSnapshot: D("0.1000"), deliveryFee: D("4.00") },
          ] } },
        include: { storeOrders: true },
      });
      await db.payment.createMany({ data: storeOrderPaymentRows(order.id, order.storeOrders, createdAt, splitUsers) });
      const so = (storeId: string) => order.storeOrders.find((row) => row.storeId === storeId)!;
      return { order, soA: so(A.id), soB: so(B.id) };
    }
    const payment = (storeOrderId: string) => db.payment.findFirstOrThrow({ where: { storeOrderId } });
    const transport = fakeTransport();

    // ---- 1. callback with BAGATI's part (EPOINT-SPLIT-AMOUNT-FIX-1): store A PAID, audit "primary"; store B untouched
    const o1 = await makeOrder();
    const started = await startStoreOrderEpointCheckout(customer.id, o1.soA.id, transport.run);
    assert.equal(started.ok, true);
    const sent = transport.split().at(-1)!.payload;
    assert.equal(sent.success_redirect_url, `https://shopbagati.com/orders/${o1.order.id}?payment=return&store=${o1.soA.id}`, "the return link names the store order");
    const tx = started.ok ? started.transaction : "";
    assert.equal((await payment(o1.soA.id)).sellerAmount?.toFixed(2), "93.59");
    transport.statuses.set(tx, { status: "success", amount: "10.40", code: "000" });
    const cb = signed({ order_id: sent.order_id, status: "success", transaction: tx, amount: "10.40", operation_code: "100", code: "000", card_mask: "411111******1111", rrn: "123456789012", trace_id: "trace-cb" });
    assert.deepEqual(await acceptEpointCallback(cb.data, cb.signature, transport.run), { ok: true, status: 200, code: "PAID" });
    const pA = await payment(o1.soA.id), pB = await payment(o1.soB.id);
    assert.deepEqual([pA.status, pB.status, pB.providerReference], ["PAID", "PENDING", null]);
    const paidRows = await db.auditLog.findMany({ where: { action: "EPOINT_SPLIT_PAID", entityId: pA.id } });
    assert.equal(paidRows.length, 1);
    const meta = paidRows[0].metadata as Record<string, unknown>;
    assert.deepEqual([meta.amountMatched, meta.reportedAmount, meta.bankCode, meta.storeOrderId], ["primary", "10.40", "000", o1.soA.id]);
    // The same callback, its "+"-mangled form (spaces instead of "+"), changes nothing more.
    const mangled = new URLSearchParams(`data=${cb.data}&signature=${cb.signature}`);
    assert.deepEqual(await acceptEpointCallback(mangled.get("data")!, mangled.get("signature")!, transport.run), { ok: true, status: 200, code: "UNCHANGED" });
    assert.equal(await db.auditLog.count({ where: { action: "EPOINT_SPLIT_PAID", entityId: pA.id } }), 1);

    // ---- 2. a declined try on store B: PENDING, reference cleared, one row with the bank code only
    const startedB = await startStoreOrderEpointCheckout(customer.id, o1.soB.id, transport.run);
    const txB = startedB.ok ? startedB.transaction : "";
    transport.statuses.set(txB, { status: "failed", amount: "80.00", code: "116", card_mask: "411111******1111", rrn: "123456789012", bank_transaction: "BT-9" });
    const declined = signed({ order_id: transport.split().at(-1)!.payload.order_id, status: "failed", transaction: txB, amount: "80.00", operation_code: "100", code: "116", card_mask: "411111******1111", rrn: "123456789012" });
    assert.deepEqual(await acceptEpointCallback(declined.data, declined.signature, transport.run), { ok: true, status: 200, code: "ATTEMPT_FAILED" });
    const failedRows = await db.auditLog.findMany({ where: { action: "EPOINT_SPLIT_ATTEMPT_FAILED", entityId: pB.id } });
    assert.deepEqual(failedRows.map((row) => [(row.metadata as Record<string, unknown>).bankCode, (row.metadata as Record<string, unknown>).providerStatus]), [["116", "failed"]]);
    assert.deepEqual([(await payment(o1.soB.id)).status, (await payment(o1.soB.id)).providerReference], ["PENDING", null]);
    const everything = JSON.stringify(await db.auditLog.findMany({ where: { entityId: { in: [pA.id, pB.id] } } })) + JSON.stringify(await db.payment.findMany({ where: { orderId: o1.order.id } })) + logs.join("\n");
    assert.doesNotMatch(everything, /411111|123456789012|BT-9|card_mask|rrn/i, "no card detail stored or logged");
    assert.doesNotMatch(everything, new RegExp(TEST_PRIVATE));

    // ---- 3. expiry: store A has an open try that Epoint reports as PAID (BAGATI's part), store B was never started
    const aged = await makeOrder(hours(3));
    const startedAged = await startStoreOrderEpointCheckout(customer.id, aged.soA.id, transport.run);
    const txAged = startedAged.ok ? startedAged.transaction : "";
    transport.statuses.set(txAged, { status: "success", amount: "10.40" });
    const asked: string[] = [];
    const tick = await runOrderExpiryTick({
      db: db as unknown as Parameters<typeof runOrderExpiryTick>[0]["db"],
      readSetting: async (key) => (key === SETTING_KEYS.ordersUnpaidExpiryEnabled ? true : 60),
      epointConfigured: () => true,
      checkRemotePayment: async (paymentId) => { asked.push(paymentId); return checkRemotePayment(paymentId, transport.run); },
      batch: 200,
    });
    assert.equal(tick.state, "ran");
    const agedA = await payment(aged.soA.id), agedB = await payment(aged.soB.id);
    assert.ok(asked.includes(agedA.id), "Epoint was asked about store A's open try");
    assert.deepEqual([agedA.status, (await db.storeOrder.findUniqueOrThrow({ where: { id: aged.soA.id } })).status], ["PAID", "NEW"], "a store order Epoint reports as paid is never expired");
    assert.deepEqual([agedB.status, (await db.storeOrder.findUniqueOrThrow({ where: { id: aged.soB.id } })).status], ["FAILED", "CANCELLED"], "the untouched store order expires");
    assert.equal((await db.auditLog.findFirstOrThrow({ where: { action: "EPOINT_SPLIT_PAID", entityId: agedA.id } }).then((row) => (row.metadata as Record<string, unknown>).amountMatched)), "primary");
    if (tick.state === "ran") assert.equal(tick.errors, 0);

    // ---- 4. EPOINT-SPLIT-AMOUNT-FIX-1: a bank window opened BEFORE the fix (its started row has no mode): never PAID by itself
    const o4 = await makeOrder(), p4 = await payment(o4.soA.id), oldTx = `teold${tag}`;
    await db.payment.update({ where: { id: p4.id }, data: { provider: "epoint", providerReference: oldTx } });
    await db.auditLog.create({ data: { action: "EPOINT_SPLIT_ATTEMPT_STARTED", entityType: "Payment", entityId: p4.id, metadata: { orderId: o4.order.id, storeOrderId: o4.soA.id, transaction: oldTx } } });
    transport.statuses.set(oldTx, { status: "success", amount: "103.99" });
    const oldCb = signed({ order_id: `${p4.id}.abc123-0a1b2c3d`, status: "success", transaction: oldTx, amount: "103.99", operation_code: "100" });
    for (const code of await Promise.all([1, 2].map(() => acceptEpointCallback(oldCb.data, oldCb.signature, transport.run)))) assert.deepEqual(code, { ok: false, status: 422, code: "AMOUNT" });
    assert.equal((await payment(o4.soA.id)).status, "PENDING");
    const review = await db.auditLog.findMany({ where: { action: "EPOINT_SPLIT_AMOUNT_MISMATCH", entityId: p4.id } });
    assert.deepEqual(review.map((row) => (row.metadata as Record<string, unknown>).attemptMode), ["unknown"], "one review row, also for two callbacks at once");
    // A new try of the same payment works at once and is paid by the total.
    const again = await startStoreOrderEpointCheckout(customer.id, o4.soA.id, transport.run), newTx = again.ok ? again.transaction : "";
    transport.statuses.set(newTx, { status: "success", amount: "103.99" });
    const newCb = signed({ order_id: transport.split().at(-1)!.payload.order_id, status: "success", transaction: newTx, amount: "103.99", operation_code: "100" });
    assert.deepEqual((await Promise.all([1, 2, 3].map(() => acceptEpointCallback(newCb.data, newCb.signature, transport.run)))).map((row) => row.code).sort(), ["PAID", "UNCHANGED", "UNCHANGED"]);

    // ---- 5. the switch: "total" sends the goods again; that try accepts the total only
    process.env.EPOINT_SPLIT_AMOUNT_MODE = "total";
    const o5 = await makeOrder(), t5 = await startStoreOrderEpointCheckout(customer.id, o5.soA.id, transport.run), tx5 = t5.ok ? t5.transaction : "";
    delete process.env.EPOINT_SPLIT_AMOUNT_MODE; // switched back while the window is open: the try keeps its own mode
    const sent5 = transport.split().at(-1)!.payload;
    assert.deepEqual([sent5.amount, sent5.split_amount], ["103.99", "93.59"]);
    for (const [amount, code] of [["10.40", "AMOUNT"], ["93.59", "AMOUNT"], ["103.99", "PAID"]] as const) {
      transport.statuses.set(tx5, { status: "success", amount });
      const cb5 = signed({ order_id: sent5.order_id, status: "success", transaction: tx5, amount, operation_code: "100" });
      assert.equal((await acceptEpointCallback(cb5.data, cb5.signature, transport.run)).code, code, amount);
    }

    assert.equal(fetchCalls, 0, "nothing left the machine");
    assert.ok(transport.calls.every((call) => call.url.startsWith("https://payments.example.test/")));
  } finally {
    console.info = info; console.error = error;
    globalThis.fetch = realFetch;
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await db.$disconnect();
  }
});
