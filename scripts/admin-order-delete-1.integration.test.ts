/**
 * ADMIN-ORDER-DELETE-1 on real PostgreSQL: the delete transaction, the foreign keys, the row locks against a second click and
 * against a late Epoint settlement, stock untouched, and what the seller / customer / admin lists count afterwards.
 *
 * Safety: database only through BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL (loopback, port 5433, name contains "verify")
 * with BAGATI_VERIFY_SCHEMA = an already-migrated cat_* scratch schema. The Prisma client is created here and handed to
 * lib/prisma.ts through globalThis.prisma before any library code is imported (.env and DATABASE_URL are never used).
 * Orders are written directly by this seed, never through checkout. Epoint stays off; global fetch throws. Rerunnable:
 * every row carries a random tag and the assertions look at this run's rows only.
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
const tag = randomUUID().replace(/-/g, "").slice(0, 8);
const D = (value: string) => new Prisma.Decimal(value);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("ADMIN-ORDER-DELETE-1 on PostgreSQL: delete, refusals, foreign keys, locks, stock, lists", async (t) => {
  if ("skip" in guard) { t.skip(`NOT VERIFIED: ${guard.skip}`); return; }
  if ("refuse" in guard) throw new Error(`refusing: ${guard.refuse}`);
  const db = new PrismaClient({ datasources: { db: { url: guard.url } } });
  const [where] = await db.$queryRaw<{ port: number; schema: string; db: string }[]>`SELECT inet_server_port() AS port, current_schema() AS schema, current_database() AS db`;
  if (Number(where.port) !== 5433 || where.schema !== process.env.BAGATI_VERIFY_SCHEMA || !where.db.includes("verify")) throw new Error(`refusing: ${JSON.stringify(where)}`);
  (globalThis as unknown as { prisma: PrismaClient }).prisma = db;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("network is not allowed in this test"); }) as typeof fetch;
  const savedSwitch = process.env.EPOINT_PAYMENTS_ENABLED;
  delete process.env.EPOINT_PAYMENTS_ENABLED;
  try {
    const M = await import("../lib/admin-order-delete");
    const { settleSplitResult } = await import("../lib/payments/epoint-split");
    const { prismaSplitSettlementStore } = await import("../lib/payments/epoint-split-store");
    const { settleVerifiedEpointResult, reconcileOwnedOrder } = await import("../lib/payments/epoint-checkout");
    const { prisma } = await import("../lib/prisma");
    assert.equal(prisma, db, "lib/prisma uses this client");

    // ---- seed: owner, two stores with a product each (stock 9/1 and 4/0), a customer, orders written directly
    const city = await db.city.create({ data: { name: `Bakı ${tag}`, slug: `baki-${tag}` } });
    const owner = await db.user.create({ data: { email: `owner-${tag}@d.invalid`, passwordHash: "x", role: "ADMIN", emailVerifiedAt: new Date() } });
    async function makeStore(letter: string) {
      const seller = await db.user.create({ data: { email: `seller-${letter}-${tag}@d.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: `Mağaza ${letter} ${tag}`, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `Satıcı ${letter}`, voen: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)).slice(0, 10), legalAddress: "Bakı" } } }, include: { vendorProfile: true } });
      const store = await db.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `Mağaza ${letter} ${tag}`, slug: `store-${letter}-${tag}`, status: "ACTIVE", origin: "SELLER_SUBMITTED", isActive: true, legalInfoApproved: true, deliveryFee: 4, freeDeliveryThreshold: 100 } });
      const product = await db.product.create({ data: { storeId: store.id, name: `Köynək ${letter} ${tag}`, slug: `p-${letter}-${tag}`, price: D("10.00"), status: "ACTIVE" } });
      const inventory = await db.inventory.create({ data: { productId: product.id, quantity: letter === "a" ? 9 : 4, reserved: letter === "a" ? 1 : 0 } });
      await db.inventoryAdjustment.create({ data: { inventoryId: inventory.id, actorUserId: seller.id, delta: 2, previousQuantity: 7, newQuantity: 9, reason: "seed" } });
      return { store, product, seller };
    }
    const A = await makeStore("a"), B = await makeStore("b");
    const customer = await db.user.create({ data: { email: `customer-${tag}@d.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date() } });
    const snapshot = { recipientName: `Aysel ${tag}`, phone: "+994501112233", line1: `Nizami küçəsi ${tag}` };

    type Opt = { status?: "CANCELLED" | "NEW"; payments?: { status: "PENDING" | "FAILED" | "PAID" | "REFUNDED"; providerReference?: string | null }[] };
    async function makeOrder(name: string, options: Opt = {}) {
      const status = options.status ?? "CANCELLED";
      const order = await db.order.create({
        data: { userId: customer.id, status, subtotal: D("40.00"), deliveryFee: D("0.00"), total: D("40.00"), addressSnapshot: snapshot,
          delivery: { create: { status: "PENDING" } },
          storeOrders: { create: [A, B].map((side) => ({ storeId: side.store.id, status, subtotal: D("20.00"), commissionRateSnapshot: D("0.1000"),
            items: { create: [{ productId: side.product.id, productName: side.product.name, unitPrice: D("10.00"), quantity: 2, lineTotal: D("20.00") }] } })) } },
        include: { storeOrders: { include: { items: true }, orderBy: { storeId: "asc" } } },
      });
      const ref = order.id.slice(-8).toUpperCase();
      for (const [index, side] of [A, B].entries()) {
        const so = order.storeOrders.find((row) => row.storeId === side.store.id)!;
        await db.notification.create({ data: { userId: side.seller.id, storeId: side.store.id, title: "Yeni sifariş", body: `Sifariş #${ref} · 1 məhsul · 20.00 AZN. Sifarişi təsdiqləyin və ya rədd edin.` } });
        const conversation = await db.conversation.create({ data: { storeId: side.store.id, customerId: customer.id, context: "ORDER", contextKey: `order:${so.id}`, storeOrderId: so.id, lastMessagePreview: "Salam", lastSenderRole: "CUSTOMER" } });
        await db.conversationMessage.create({ data: { conversationId: conversation.id, senderRole: "CUSTOMER", senderUserId: customer.id, body: `Salam ${name}` } });
        const payment = options.payments?.[index];
        if (payment) await db.payment.create({ data: { orderId: order.id, storeOrderId: so.id, status: payment.status, providerReference: payment.providerReference ?? null, amount: D("20.00") } });
      }
      await db.orderCancellationRequest.create({ data: { storeOrderId: order.storeOrders[0].id, customerId: customer.id, status: "APPROVED", reason: "Fikrimi dəyişdim" } });
      return order;
    }
    const counts = async (orderId: string) => {
      const storeOrderIds = (await db.storeOrder.findMany({ where: { orderId }, select: { id: true } })).map((row) => row.id);
      return {
        order: await db.order.count({ where: { id: orderId } }),
        storeOrder: storeOrderIds.length,
        orderItem: await db.orderItem.count({ where: { storeOrderId: { in: storeOrderIds } } }),
        payment: await db.payment.count({ where: { orderId } }),
        delivery: await db.delivery.count({ where: { orderId } }),
        cancellation: await db.orderCancellationRequest.count({ where: { storeOrderId: { in: storeOrderIds } } }),
        notification: await db.notification.count({ where: { body: { startsWith: `Sifariş #${orderId.slice(-8).toUpperCase()} ` } } }),
      };
    };
    const stock = async () => ({
      inventory: await db.inventory.findMany({ where: { productId: { in: [A.product.id, B.product.id] } }, orderBy: { id: "asc" }, select: { id: true, quantity: true, reserved: true, updatedAt: true } }),
      history: await db.inventoryAdjustment.findMany({ where: { inventory: { productId: { in: [A.product.id, B.product.id] } } }, orderBy: { id: "asc" } }),
    });
    const run = (orderId: string) => db.$transaction((tx) => M.deleteCancelledOrder(tx, { orderId, adminId: owner.id, adminLevel: "OWNER" }));

    // ---- 1. the deletable order: everything of it goes; conversations and messages stay without the link; stock identical
    const X = await makeOrder("x", { payments: [{ status: "FAILED" }, { status: "FAILED" }] });
    const xPayment = (await db.payment.findFirstOrThrow({ where: { orderId: X.id } })).id;
    await db.auditLog.create({ data: { action: "EPOINT_SPLIT_ATTEMPT_STARTED", entityType: "Payment", entityId: xPayment, metadata: { transaction: `te${tag}` } } });
    await db.auditLog.create({ data: { action: "EPOINT_SPLIT_ATTEMPT_FAILED", entityType: "Payment", entityId: xPayment, metadata: { transaction: `te${tag}` } } });
    const keep = await makeOrder("keep");
    const before = await stock();
    const listsBefore = { seller: await db.storeOrder.count({ where: { storeId: A.store.id } }), customer: await db.order.count({ where: { userId: customer.id } }) };
    assert.deepEqual(await counts(X.id), { order: 1, storeOrder: 2, orderItem: 2, payment: 2, delivery: 1, cancellation: 1, notification: 2 });
    const done = await run(X.id);
    assert.equal(done.kind, "DELETED");
    assert.deepEqual(await counts(X.id), { order: 0, storeOrder: 0, orderItem: 0, payment: 0, delivery: 0, cancellation: 0, notification: 0 });
    assert.deepEqual(await counts(keep.id), { order: 1, storeOrder: 2, orderItem: 2, payment: 0, delivery: 1, cancellation: 1, notification: 2 }, "the other order is untouched");
    assert.deepEqual(await stock(), before, "stock, reserved, updatedAt and stock history identical");
    assert.deepEqual({ seller: await db.storeOrder.count({ where: { storeId: A.store.id } }), customer: await db.order.count({ where: { userId: customer.id } }) }, { seller: listsBefore.seller - 1, customer: listsBefore.customer - 1 }, "gone from the seller's and the customer's lists");
    const conversations = await db.conversation.findMany({ where: { contextKey: { in: X.storeOrders.map((row) => `order:${row.id}`) } }, include: { messages: true } });
    assert.deepEqual(conversations.map((row) => [row.storeOrderId, row.messages.length]), [[null, 1], [null, 1]], "messages stay, the order link is emptied by the foreign key");
    assert.equal(await db.auditLog.count({ where: { entityType: "Payment", entityId: xPayment } }), 2, "audit rows stay");
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "ADMIN_ORDER_DELETED", entityId: X.id } });
    assert.equal(audit.actorId, owner.id);
    const meta = audit.metadata as Record<string, unknown>;
    assert.deepEqual([meta.orderRef, meta.status, meta.total, meta.adminLevel, [...(meta.storeIds as string[])].sort()], [X.id.slice(-8).toUpperCase(), "CANCELLED", "40.00", "OWNER", [A.store.id, B.store.id].sort()]);
    for (const value of [snapshot.recipientName, snapshot.phone, snapshot.line1, customer.email, customer.id]) assert.ok(!JSON.stringify(audit).includes(value), value);
    // No orphan anywhere (the foreign keys would have refused them, this proves nothing was left behind).
    const [orphans] = await db.$queryRaw<{ items: number; payments: number }[]>`SELECT (SELECT count(*)::int FROM "OrderItem" i WHERE NOT EXISTS (SELECT 1 FROM "StoreOrder" s WHERE s."id" = i."storeOrderId")) AS items, (SELECT count(*)::int FROM "Payment" p WHERE NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."id" = p."orderId")) AS payments`;
    assert.deepEqual(orphans, { items: 0, payments: 0 });

    // ---- 2. refusals: nothing changes
    const refusedCases: [string, Opt, string][] = [
      ["paid", { payments: [{ status: "PAID", providerReference: `tp${tag}` }, { status: "FAILED" }] }, "PAYMENT_NOT_FINAL"],
      ["refunded", { payments: [{ status: "REFUNDED", providerReference: `tr${tag}` }] }, "PAYMENT_NOT_FINAL"],
      ["pending", { payments: [{ status: "PENDING" }] }, "PAYMENT_NOT_FINAL"],
      ["open-at-epoint", { payments: [{ status: "FAILED", providerReference: `to${tag}` }] }, "PAYMENT_NOT_FINAL"],
      ["new", { status: "NEW" }, "NOT_CANCELLED"],
    ];
    for (const [name, options, reason] of refusedCases) {
      const order = await makeOrder(name, options);
      const was = await counts(order.id);
      assert.deepEqual(await run(order.id), { kind: "NOT_ALLOWED", reason }, name);
      assert.deepEqual(await counts(order.id), was, `${name}: unchanged`);
    }
    const mismatch = await makeOrder("mismatch", { payments: [{ status: "FAILED" }] });
    const mismatchPayment = (await db.payment.findFirstOrThrow({ where: { orderId: mismatch.id } })).id;
    await db.auditLog.create({ data: { action: "EPOINT_SPLIT_AMOUNT_MISMATCH", entityType: "Payment", entityId: mismatchPayment, metadata: { review: "manual" } } });
    assert.deepEqual(await run(mismatch.id), { kind: "NOT_ALLOWED", reason: "MONEY_RECORD" });
    const reviewed = await makeOrder("reviewed");
    await db.review.create({ data: { userId: customer.id, productId: A.product.id, rating: 5, orderItemId: reviewed.storeOrders[0].items[0].id } });
    assert.deepEqual(await run(reviewed.id), { kind: "NOT_ALLOWED", reason: "KEPT_RECORD" });
    assert.equal(await db.review.count({ where: { orderItemId: reviewed.storeOrders[0].items[0].id } }), 1, "the review stays");

    // ---- 3. double click: two transactions at once -> one DELETED, one NOT_FOUND, one audit row
    const Y = await makeOrder("y", { payments: [{ status: "FAILED" }] });
    const both = await Promise.all([run(Y.id), run(Y.id)]);
    assert.deepEqual(both.map((item) => item.kind).sort(), ["DELETED", "NOT_FOUND"]);
    assert.equal(await db.auditLog.count({ where: { action: "ADMIN_ORDER_DELETED", entityId: Y.id } }), 1);

    // ---- 4. a settlement that holds the payment row and makes it PAID first: the delete waits, then refuses
    const Z = await makeOrder("z", { payments: [{ status: "FAILED" }] });
    const zPayment = (await db.payment.findFirstOrThrow({ where: { orderId: Z.id } })).id;
    let deleteStartedAt = 0;
    const settlement = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${zPayment} FOR UPDATE`;
      await tx.payment.update({ where: { id: zPayment }, data: { status: "PAID", providerReference: `tz${tag}` } });
      await sleep(600);
    }, { timeout: 10_000 });
    await sleep(100);
    deleteStartedAt = Date.now();
    const zResult = await run(Z.id);
    await settlement;
    assert.deepEqual(zResult, { kind: "NOT_ALLOWED", reason: "PAYMENT_NOT_FINAL" });
    assert.ok(Date.now() - deleteStartedAt >= 400, "the delete waited for the payment row lock");
    assert.equal((await counts(Z.id)).order, 1, "the paid order stays");

    // ---- 5. the delete holds the rows; a late Epoint result (real settlement code) waits, then finds nothing
    const W = await makeOrder("w", { payments: [{ status: "FAILED" }] });
    const wPayment = (await db.payment.findFirstOrThrow({ where: { orderId: W.id } })).id;
    const auditBefore = await db.auditLog.count();
    const slowDelete = db.$transaction(async (tx) => {
      const outcome = await M.deleteCancelledOrder(tx, { orderId: W.id, adminId: owner.id, adminLevel: "OWNER" });
      await sleep(600);
      return outcome;
    }, { timeout: 10_000 });
    await sleep(150);
    const late = await settleSplitResult(prismaSplitSettlementStore(db), { paymentId: wPayment, transaction: `tw${tag}`, providerStatus: "success", amount: "20.00", currency: "AZN", operationCode: "100" }, () => undefined);
    assert.equal((await slowDelete).kind, "DELETED");
    assert.deepEqual(late, { type: "reject", code: "NOT_FOUND" }, "split callback after the delete");
    assert.deepEqual(await settleVerifiedEpointResult({ paymentId: wPayment, transaction: `tw${tag}`, providerStatus: "success", amount: "20.00", currency: "AZN", operationCode: "100" }), { type: "reject", code: "NOT_FOUND" }, "older whole-order callback");
    assert.deepEqual(await reconcileOwnedOrder(customer.id, W.id), { ok: false, code: "ORDER_NOT_FOUND" }, "the customer's payment check");
    assert.equal(await db.payment.count({ where: { id: wPayment } }), 0, "nothing re-created");
    assert.equal(await db.auditLog.count(), auditBefore + 1, "only the delete's own audit row");
    assert.deepEqual(await stock(), before, "stock still identical after every step");
  } finally {
    globalThis.fetch = realFetch;
    if (savedSwitch === undefined) delete process.env.EPOINT_PAYMENTS_ENABLED; else process.env.EPOINT_PAYMENTS_ENABLED = savedSwitch;
    await db.$disconnect();
  }
});
