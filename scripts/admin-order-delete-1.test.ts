/**
 * ADMIN-ORDER-DELETE-1: the admin deletes a cancelled order that was never paid. Unit tests on an in-memory stand-in for
 * the database (no real client: everything that reaches lib/prisma is imported dynamically AFTER the stand-in is set, and
 * the run uses an unreachable DATABASE_URL). Transactions of the stand-in run one after another (the row lock) and roll
 * back on an error. The real locks and foreign keys are proven on the 5433 verify cluster (release-output tools).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test, { before, beforeEach } from "node:test";
import { encodeEpointData, epointSignature } from "../lib/payments/epoint-signature";
import { ADMIN_ORDER_DELETE_TEXT } from "../lib/admin-order-delete-text";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");

/* eslint-disable @typescript-eslint/no-explicit-any -- a small in-memory stand-in for the Prisma client */
type Row = Record<string, any>;
const TABLES = ["order", "storeOrder", "orderItem", "payment", "delivery", "orderCancellationRequest", "notification", "auditLog", "review", "returnRequest", "inventory", "inventoryAdjustment", "conversation"] as const;
type Table = (typeof TABLES)[number];
let db: Record<Table, Row[]> = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>;
/** Every call that reaches the stand-in ("table.method"), reads included. */
const calls: string[] = [];
const writes: string[] = [];

function cond(value: unknown, want: any): boolean {
  if (want === null) return value === null || value === undefined;
  if (want && typeof want === "object" && !(want instanceof Date)) {
    if ("in" in want) return want.in.includes(value);
    if ("notIn" in want) return !want.notIn.includes(value);
    if ("startsWith" in want) return typeof value === "string" && value.startsWith(want.startsWith);
    throw new Error(`unsupported condition ${JSON.stringify(want)}`);
  }
  return value === want;
}
function fits(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => key === "OR" ? (want as Row[]).some((part) => fits(row, part)) : cond(row[key], want));
}
const byId = (a: Row, b: Row) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
function deleteRows(name: Table, where: Row) {
  const hit = db[name].filter((row) => fits(row, where));
  db[name] = db[name].filter((row) => !hit.includes(row));
  writes.push(`${name}.deleteMany`);
  if (name === "storeOrder") for (const conversation of db.conversation) if (hit.some((row) => row.id === conversation.storeOrderId)) conversation.storeOrderId = null; // FK ON DELETE SET NULL
  return { count: hit.length };
}
const generic = (name: Table) => ({
  deleteMany: async ({ where }: Row) => { calls.push(`${name}.deleteMany`); return deleteRows(name, where); },
  count: async ({ where }: Row) => { calls.push(`${name}.count`); return db[name].filter((row) => fits(row, where)).length; },
  create: async ({ data }: Row) => { calls.push(`${name}.create`); writes.push(`${name}.create`); const row = { id: `${name}-${db[name].length + 1}`, createdAt: new Date(), ...data }; db[name].push(row); return row; },
  update: async ({ where, data }: Row) => { calls.push(`${name}.update`); writes.push(`${name}.update`); return Object.assign(db[name].find((row) => fits(row, where))!, data); },
  updateMany: async ({ where, data }: Row) => { calls.push(`${name}.updateMany`); writes.push(`${name}.updateMany`); const hit = db[name].filter((row) => fits(row, where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length }; },
  findFirst: async ({ where }: Row) => { calls.push(`${name}.findFirst`); return db[name].find((row) => fits(row, where)) ?? null; },
});
const orderView = (order: Row) => ({
  ...order,
  storeOrders: db.storeOrder.filter((row) => row.orderId === order.id).sort(byId).map((row) => ({ ...row, _count: { returnRequests: db.returnRequest.filter((item) => item.storeOrderId === row.id).length } })),
  payments: db.payment.filter((row) => row.orderId === order.id).sort(byId).map((row) => ({ ...row })),
});
const models: Row = {
  ...Object.fromEntries(TABLES.map((name) => [name, generic(name)])),
  order: {
    ...generic("order"),
    findUnique: async ({ where }: Row) => { calls.push("order.findUnique"); const order = db.order.find((row) => row.id === where.id); return order ? orderView(order) : null; },
    findFirst: async ({ where }: Row) => { calls.push("order.findFirst"); const order = db.order.find((row) => fits(row, where)); return order ? orderView(order) : null; },
  },
  payment: {
    ...generic("payment"),
    findUnique: async ({ where }: Row) => {
      calls.push("payment.findUnique");
      const row = db.payment.find((item) => item.id === where.id);
      if (!row) return null;
      return { ...row, storeOrder: db.storeOrder.find((item) => item.id === row.storeOrderId) ?? null, order: db.order.find((item) => item.id === row.orderId) ?? null };
    },
  },
  review: {
    ...generic("review"),
    count: async ({ where }: Row) => {
      calls.push("review.count");
      const orderId = where.orderItem.storeOrder.orderId;
      const storeOrderIds = db.storeOrder.filter((row) => row.orderId === orderId).map((row) => row.id);
      const itemIds = db.orderItem.filter((row) => storeOrderIds.includes(row.storeOrderId)).map((row) => row.id);
      return db.review.filter((row) => itemIds.includes(row.orderItemId)).length;
    },
  },
};
const locks: string[] = [];
let chain: Promise<unknown> = Promise.resolve();
const fake: Row = new Proxy(models, {
  get(target, name: string) {
    if (name === "$transaction") return (work: (tx: unknown) => Promise<unknown>) => {
      const run = chain.then(async () => {
        const saved = structuredClone(db);
        try { return await work(fake); } catch (error) { db = saved; throw error; }
      });
      chain = run.catch(() => undefined);
      return run;
    };
    if (name === "$queryRaw") return async (query: TemplateStringsArray | { sql: string }) => {
      const text = Array.isArray(query) ? query.join("?") : String((query as { sql: string }).sql);
      calls.push("$queryRaw"); locks.push(text);
      if (!text.includes("FOR UPDATE")) throw new Error(`unexpected query ${text}`);
      return [];
    };
    if (name === "$executeRaw") return async () => { calls.push("$executeRaw"); writes.push("$executeRaw"); return 0; };
    if (name in target || typeof name === "symbol" || name === "then") return target[name];
    return new Proxy({}, { get: (_model, method) => () => { calls.push(`${name}.${String(method)}`); throw new Error(`unexpected ${name}.${String(method)}`); } });
  },
});
/* eslint-enable @typescript-eslint/no-explicit-any */

let mod: typeof import("../lib/admin-order-delete");
before(async () => {
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, fake, "no real database client");
  mod = await import("../lib/admin-order-delete");
});
beforeEach(() => { db = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>; calls.length = 0; writes.length = 0; locks.length = 0; });

// ------------------------------------------------------------------------------------------------- seed
const CUSTOMER = { email: "aysel.customer@example.test", name: "Aysel Məmmədova", phone: "+994501234567", address: "Nizami küçəsi 10, mənzil 5" };
type Seed = { status?: string; storeStatuses?: string[]; payments?: Row[]; audits?: Row[]; returns?: number; reviews?: number };
/** One order with two store orders (a line each), a delivery row, a cancel request, store notices and a conversation. */
function seed(id: string, options: Seed = {}) {
  const status = options.status ?? "CANCELLED";
  db.order.push({ id, userId: "cust1", status, subtotal: "40.00", deliveryFee: "0.00", total: "40.00", addressSnapshot: { recipientName: CUSTOMER.name, phone: CUSTOMER.phone, line1: CUSTOMER.address, email: CUSTOMER.email } });
  const statuses = options.storeStatuses ?? ["CANCELLED", "CANCELLED"];
  statuses.forEach((storeStatus, index) => {
    const so = `${id}-so${index + 1}`, store = `store${index + 1}`;
    db.storeOrder.push({ id: so, orderId: id, storeId: store, status: storeStatus, subtotal: "20.00" });
    db.orderItem.push({ id: `${so}-i1`, storeOrderId: so, productId: `p${index + 1}`, variantId: null, quantity: 2, unitPrice: "10.00", lineTotal: "20.00" });
    db.notification.push({ id: `${so}-n1`, userId: `seller${index + 1}`, storeId: store, title: "Yeni sifariş", body: `Sifariş #${id.slice(-8).toUpperCase()} · 1 məhsul · 20.00 AZN. Sifarişi təsdiqləyin və ya rədd edin.` });
    db.conversation.push({ id: `${so}-c1`, storeId: store, customerId: "cust1", context: "ORDER", storeOrderId: so });
  });
  db.orderCancellationRequest.push({ id: `${id}-r1`, storeOrderId: `${id}-so1`, customerId: "cust1", status: "APPROVED" });
  db.delivery.push({ id: `${id}-d1`, orderId: id, status: "PENDING" });
  (options.payments ?? []).forEach((payment, index) => db.payment.push({ id: `${id}_pay${index + 1}`, orderId: id, storeOrderId: `${id}-so${index + 1}`, status: "FAILED", providerReference: null, amount: "20.00", currency: "AZN", ...payment }));
  for (const audit of options.audits ?? []) db.auditLog.push({ id: `a${db.auditLog.length + 1}`, actorId: null, metadata: {}, ...audit });
  for (let index = 0; index < (options.returns ?? 0); index++) db.returnRequest.push({ id: `${id}-ret${index}`, storeOrderId: `${id}-so1`, orderItemId: `${id}-so1-i1` });
  for (let index = 0; index < (options.reviews ?? 0); index++) db.review.push({ id: `${id}-rev${index}`, orderItemId: `${id}-so1-i1`, rating: 5 });
}
/** Stock rows and their history: never touched by a delete. */
function seedStock() {
  db.inventory.push({ id: "inv1", productId: "p1", variantId: null, quantity: 7, reserved: 1 }, { id: "inv2", productId: "p2", variantId: null, quantity: 3, reserved: 0 });
  db.inventoryAdjustment.push({ id: "adj1", inventoryId: "inv1", delta: 2, reason: "Sifariş o-so1 ləğv edildiyi üçün stok bərpa edildi" });
}

// ------------------------------------------------------------------------------------------------- the handler
type Who = { id: string; access: { level: "OWNER" | "CEO" | "MANAGER" | "HELPER"; sections: string[] } } | null;
const OWNER: Who = { id: "owner1", access: { level: "OWNER", sections: [] } };
const ALL_TICKS = ["orders", "orders:edit", "customers", "customers:edit", "products", "products:edit", "catalog", "catalog:edit", "stores", "stores:edit", "applications", "applications:edit", "support", "support:edit", "homepage", "homepage:edit"];
const staff = (level: "CEO" | "MANAGER" | "HELPER", sections = ALL_TICKS): Who => ({ id: `${level.toLowerCase()}1`, access: { level, sections } });
function deps(who: Who, extra: Partial<Row> = {}) {
  return {
    requireAdmin: async () => who,
    csrf: () => null,
    allow: () => true,
    readBody: async () => ({}),
    transaction: <T>(fn: (tx: unknown) => Promise<T>) => fake.$transaction(fn) as Promise<T>,
    ...extra,
  };
}
async function del(orderId: string, who: Who = OWNER, extra: Partial<Row> = {}) {
  const response = await mod.handleAdminOrderDelete(orderId, deps(who, extra));
  return { status: response.status, body: await response.json() as Row };
}
const left = (id: string) => ({
  order: db.order.filter((row) => row.id === id).length,
  storeOrder: db.storeOrder.filter((row) => row.orderId === id).length,
  orderItem: db.orderItem.filter((row) => row.storeOrderId.startsWith(`${id}-`)).length,
  payment: db.payment.filter((row) => row.orderId === id).length,
  delivery: db.delivery.filter((row) => row.orderId === id).length,
  orderCancellationRequest: db.orderCancellationRequest.filter((row) => row.storeOrderId.startsWith(`${id}-`)).length,
  notification: db.notification.filter((row) => row.id.startsWith(`${id}-`)).length,
});
const NONE = { order: 0, storeOrder: 0, orderItem: 0, payment: 0, delivery: 0, orderCancellationRequest: 0, notification: 0 };

async function refused(id: string, options: Seed, label: string) {
  seed(id, options);
  const before = structuredClone(db);
  const answer = await del(id);
  assert.deepEqual([answer.status, answer.body.error], [409, ADMIN_ORDER_DELETE_TEXT.refused], label);
  assert.deepEqual(db, before, `${label}: nothing changed`);
  assert.equal(db.auditLog.filter((row) => row.action === "ADMIN_ORDER_DELETED").length, 0, label);
}

test("deletable: cancelled, no payment: everything of the order goes, children first, other orders stay, conversations keep only their text", async () => {
  seed("ord_keep_00000001"); seed("ord_del_000000a1");
  const answer = await del("ord_del_000000a1");
  assert.deepEqual([answer.status, answer.body], [200, { deleted: true, message: "Sifariş silindi." }]);
  assert.deepEqual(left("ord_del_000000a1"), NONE);
  assert.deepEqual(left("ord_keep_00000001"), { order: 1, storeOrder: 2, orderItem: 2, payment: 0, delivery: 1, orderCancellationRequest: 1, notification: 2 });
  assert.deepEqual(db.conversation.filter((row) => row.id.startsWith("ord_del_")).map((row) => row.storeOrderId), [null, null], "the messages stay; only the order link is emptied");
  assert.deepEqual(locks.map((text) => /FROM "(\w+)"/.exec(text)?.[1]), ["Order", "Payment"], "the order row first, then its payments");
  const order = writes.filter((name) => name.endsWith(".deleteMany"));
  assert.deepEqual(order, ["notification.deleteMany", "orderCancellationRequest.deleteMany", "orderItem.deleteMany", "payment.deleteMany", "delivery.deleteMany", "storeOrder.deleteMany", "order.deleteMany"]);
});

test("not cancelled: refused for everyone, also the OWNER, also when only one store order is still open", async () => {
  await refused("ord_new_0000000b", { status: "NEW", storeStatuses: ["NEW", "NEW"] }, "NEW");
  for (const status of ["PENDING", "CONFIRMED", "PREPARING", "READY", "HANDED_TO_COURIER", "PROCESSING", "SHIPPED", "DELIVERED", "RETURNED"]) {
    db = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>;
    await refused(`ord_${status.toLowerCase()}_x`, { status, storeStatuses: [status] }, status);
  }
  db = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>;
  await refused("ord_mixed_000000c", { status: "CANCELLED", storeStatuses: ["CANCELLED", "PREPARING"] }, "one store order open");
});

test("paid, refunded, partly refunded, authorized: never deletable (they stay as accounting records)", async () => {
  await refused("ord_paid_0000000d", { payments: [{ status: "PAID", providerReference: "te-1" }] }, "paid");
  await refused("ord_refd_0000000e", { payments: [{ status: "REFUNDED", providerReference: "te-2" }] }, "refunded");
  await refused("ord_part_0000000f", { payments: [{ status: "REFUNDED", providerReference: "te-3" }, { status: "FAILED" }] }, "one store's part refunded");
  await refused("ord_part_0000000g", { payments: [{ status: "PAID", providerReference: "te-4" }, { status: "FAILED" }] }, "one store's part paid");
  await refused("ord_auth_0000000h", { payments: [{ status: "AUTHORIZED", providerReference: "te-5" }] }, "authorized");
});

test("a try that can still change refuses: PENDING, a start claim, or FAILED that still holds an Epoint transaction", async () => {
  await refused("ord_pend_0000000i", { payments: [{ status: "PENDING" }] }, "pending, never started");
  await refused("ord_pend_0000000j", { payments: [{ status: "PENDING", providerReference: "te-open" }] }, "pending, open at Epoint");
  await refused("ord_clm_00000000k", { payments: [{ status: "PENDING", providerReference: "claim:abc" }] }, "start claim");
  await refused("ord_fail_0000000l", { payments: [{ status: "FAILED", providerReference: "te-cancelled-while-open" }] }, "cancelled while open at Epoint");
});

test("failed tries only (Epoint said failed, transaction cleared) and no payment at all: deletable", async () => {
  seed("ord_fail_0000000m", {
    payments: [{ status: "FAILED" }, { status: "FAILED" }],
    audits: [
      { action: "EPOINT_SPLIT_ATTEMPT_STARTED", entityType: "Payment", entityId: "ord_fail_0000000m_pay1" },
      { action: "EPOINT_SPLIT_ATTEMPT_FAILED", entityType: "Payment", entityId: "ord_fail_0000000m_pay1" },
      { action: "ADMIN_PAYMENT_STATUS_CHECKED", entityType: "Payment", entityId: "ord_fail_0000000m_pay1" },
      { action: "ORDER_CANCELLED_BY_CUSTOMER", entityType: "Order", entityId: "ord_fail_0000000m" },
    ],
  });
  seed("ord_none_0000000n");
  assert.equal((await del("ord_fail_0000000m")).status, 200);
  assert.equal((await del("ord_none_0000000n")).status, 200);
  assert.deepEqual([left("ord_fail_0000000m"), left("ord_none_0000000n")], [NONE, NONE]);
  assert.equal(db.auditLog.filter((row) => row.entityId === "ord_fail_0000000m_pay1").length, 3, "audit rows are never deleted");
});

test("a money record refuses even when the payment itself looks failed", async () => {
  const pay = (id: string) => `${id}_pay1`;
  for (const action of ["EPOINT_SPLIT_PAID", "EPOINT_SPLIT_AMOUNT_MISMATCH", "EPOINT_SPLIT_DUPLICATE_PAID", "ADMIN_PAYMENT_MARKED_REFUNDED", "SOME_FUTURE_MONEY_ACTION"]) {
    db = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>;
    const id = `ord_m_${action.toLowerCase()}`;
    await refused(id, { payments: [{ status: "FAILED" }], audits: [{ action, entityType: "Payment", entityId: pay(id) }] }, action);
  }
  db = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>;
  await refused("ord_pac_0000000o", { payments: [{ status: "FAILED" }], audits: [{ action: "PAYMENT_PAID_AFTER_CANCELLATION", entityType: "Order", entityId: "ord_pac_0000000o" }] }, "paid after cancellation");
  db = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>;
  await refused("ord_ret_0000000p", { returns: 1 }, "return request");
  db = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>;
  await refused("ord_rev_0000000q", { reviews: 1 }, "review");
});

test("who: OWNER and CEO with the orders change tick; MANAGER, HELPER (every tick), CEO without the tick and signed-out refused before any read", async () => {
  for (const who of [null, staff("MANAGER"), staff("HELPER"), staff("CEO", ALL_TICKS.filter((tick) => tick !== "orders:edit")), staff("CEO", [])]) {
    seed("ord_who_0000000r");
    calls.length = 0;
    const answer = await del("ord_who_0000000r", who);
    assert.deepEqual([answer.status, answer.body.error], [403, "İcazə yoxdur"], JSON.stringify(who));
    assert.deepEqual(calls, [], "nothing read");
    db = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Record<Table, Row[]>;
  }
  seed("ord_ceo_0000000s");
  assert.equal((await del("ord_ceo_0000000s", staff("CEO", ["orders", "orders:edit"]))).status, 200);
  assert.equal(mod.mayDeleteOrders({ level: "MANAGER", sections: ALL_TICKS }), false);
  assert.equal(mod.mayDeleteOrders({ level: "HELPER", sections: ALL_TICKS }), false);
  assert.equal(mod.mayDeleteOrders({ level: "CEO", sections: ["orders"] }), false);
  assert.equal(mod.mayDeleteOrders({ level: "CEO", sections: ["orders", "orders:edit"] }), true);
  assert.equal(mod.mayDeleteOrders({ level: "OWNER", sections: [] }), true);
  assert.equal(mod.mayDeleteOrders(null), false);
});

test("request checks: cross-site, bad id, too many requests, bad body: nothing read or deleted", async () => {
  seed("ord_req_0000000t");
  const before = structuredClone(db);
  const csrf = await mod.handleAdminOrderDelete("ord_req_0000000t", deps(OWNER, { csrf: () => new Response(null, { status: 403 }) }));
  assert.equal(csrf.status, 403);
  assert.equal((await del("../ord", OWNER)).status, 404);
  assert.equal((await del("ord_req_0000000t", OWNER, { allow: () => false })).status, 429);
  assert.equal((await del("ord_req_0000000t", OWNER, { readBody: async () => [] })).status, 400);
  assert.equal((await del("ord_req_0000000t", OWNER, { readBody: async () => { throw new Error("BODY_TOO_LARGE"); } })).status, 413);
  assert.equal((await del("ord_missing_0001")).status, 404);
  assert.deepEqual(db, before);
});

test("double click: two requests at once delete once; the second finds nothing (404); one audit row", async () => {
  seed("ord_dbl_0000000u", { payments: [{ status: "FAILED" }] });
  const both = await Promise.all([del("ord_dbl_0000000u"), del("ord_dbl_0000000u")]);
  assert.deepEqual(both.map((item) => item.status).sort(), [200, 404]);
  assert.equal(db.auditLog.filter((row) => row.action === "ADMIN_ORDER_DELETED").length, 1);
});

test("a change between the re-check and the delete rolls everything back (409)", async () => {
  seed("ord_race_000000v", { payments: [{ status: "FAILED" }] });
  const before = structuredClone(db);
  const realDelete = models.payment.deleteMany;
  models.payment.deleteMany = async () => ({ count: 0 }); // as if the payment became PAID in between
  try {
    const answer = await del("ord_race_000000v");
    assert.deepEqual([answer.status, answer.body.error], [409, ADMIN_ORDER_DELETE_TEXT.refused]);
  } finally { models.payment.deleteMany = realDelete; }
  assert.deepEqual(db, before, "rolled back");
});

test("stock unchanged: quantity, reserved and stock history are identical, and no stock table is touched", async () => {
  seedStock();
  seed("ord_stk_0000000w", { payments: [{ status: "FAILED" }] });
  const stockBefore = structuredClone({ inventory: db.inventory, history: db.inventoryAdjustment });
  assert.equal((await del("ord_stk_0000000w")).status, 200);
  assert.deepEqual({ inventory: db.inventory, history: db.inventoryAdjustment }, stockBefore);
  assert.deepEqual(calls.filter((name) => /^inventory/.test(name)), []);
  assert.deepEqual(read("lib/admin-order-delete.ts").match(/\binventory\w*\./gi) ?? [], [], "the code never names a stock table");
});

test("audit: one row with who, level, order number, stores, status and total; no name, phone, e-mail or address", async () => {
  seed("ord_aud_0000000x", { payments: [{ status: "FAILED" }] });
  assert.equal((await del("ord_aud_0000000x", staff("CEO"))).status, 200);
  const rows = db.auditLog.filter((row) => row.action === "ADMIN_ORDER_DELETED");
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.deepEqual([row.actorId, row.entityType, row.entityId], ["ceo1", "Order", "ord_aud_0000000x"]);
  assert.ok(row.createdAt instanceof Date, "when");
  assert.deepEqual(row.metadata, {
    orderId: "ord_aud_0000000x", orderRef: "0000000X", storeIds: ["store1", "store2"], storeOrderIds: ["ord_aud_0000000x-so1", "ord_aud_0000000x-so2"],
    status: "CANCELLED", total: "40.00", currency: "AZN", adminId: "ceo1", adminLevel: "CEO",
    deleted: { notifications: 2, cancellationRequests: 1, orderItems: 2, payments: 1, deliveries: 1, storeOrders: 2, orders: 1 },
  });
  const text = JSON.stringify(row);
  for (const value of [...Object.values(CUSTOMER), "cust1", "Nizami", "+994", "@"]) assert.ok(!text.includes(value), value);
});

test("the customer gets no message: no e-mail, no notification, nothing created except the audit row", async () => {
  seed("ord_msg_0000000y");
  assert.equal((await del("ord_msg_0000000y")).status, 200);
  assert.deepEqual(writes.filter((name) => !name.endsWith(".deleteMany")), ["auditLog.create"]);
  assert.doesNotMatch(read("lib/admin-order-delete.ts"), /enqueueEmail|emailOutbox|sendPush|queueOrderProgressEmail/);
});

test("late Epoint callback and payment checks for a deleted order: answered NOT_FOUND, nothing marked paid, nothing created", async () => {
  const PRIVATE = randomBytes(24).toString("hex");
  const EPOINT_ON: Record<string, string> = {
    EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: PRIVATE,
    EPOINT_CREATE_PAYMENT_URL: "https://payments.example.test/create", EPOINT_STATUS_URL: "https://payments.example.test/status",
    EPOINT_SPLIT_REQUEST_URL: "https://payments.example.test/split", APP_BASE_URL: "https://shopbagati.example.test",
  };
  const saved = Object.fromEntries(Object.keys(EPOINT_ON).map((key) => [key, process.env[key]]));
  Object.assign(process.env, EPOINT_ON);
  try {
    seed("ord_late_000000z", { payments: [{ status: "FAILED" }] });
    assert.equal((await del("ord_late_000000z")).status, 200);
    calls.length = 0; writes.length = 0;
    const { acceptEpointCallback, reconcileOwnedOrder } = await import("../lib/payments/epoint-checkout");
    // Epoint's get-status says "success" for the transaction (the worst case: money was taken after all).
    const transport = async (_url: string, body: URLSearchParams) => {
      const asked = JSON.parse(Buffer.from(body.get("data") ?? "", "base64").toString("utf8")) as { transaction: string };
      return { status: "success", amount: "20.00", transaction: asked.transaction, operation_code: "100", trace_id: "trace-late" };
    };
    const signed = (orderId: string) => { const data = encodeEpointData(JSON.stringify({ order_id: orderId, status: "success", transaction: "te-late-1", amount: "20.00", operation_code: "100" })); return { data, signature: epointSignature(PRIVATE, data) }; };
    const split = signed("ord_late_000000z_pay1.mz1x2y3-0a1b2c3d");
    for (let round = 0; round < 3; round++) assert.deepEqual(await acceptEpointCallback(split.data, split.signature, transport), { ok: false, status: 404, code: "NOT_FOUND" }, "split callback, repeated");
    const whole = signed("ord_late_000000z_pay1");
    assert.deepEqual(await acceptEpointCallback(whole.data, whole.signature, transport), { ok: false, status: 404, code: "NOT_FOUND" }, "older whole-order callback");
    assert.deepEqual(await reconcileOwnedOrder("cust1", "ord_late_000000z", transport), { ok: false, code: "ORDER_NOT_FOUND" }, "the customer's payment check");
    const { handleAdminPaymentCheck } = await import("../lib/admin-payments");
    const check = await handleAdminPaymentCheck("ord_late_000000z_pay1", {
      requireAdmin: async () => ({ id: "owner1" }), csrf: () => null, allow: () => true,
      loadPayment: async (id: string) => db.payment.find((row) => row.id === id) ?? null,
      epointEnabled: () => true, checkRemote: async () => { throw new Error("must not be asked"); }, audit: async () => { throw new Error("must not write"); },
    } as never);
    assert.equal(check.status, 404, "the admin's 'Epoint-də yoxla'");
    assert.deepEqual(writes, [], "nothing written: no PAID, no audit row, no payment row");
    assert.deepEqual(left("ord_late_000000z"), NONE);
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

test("the page shows the button only through the same rule and only to OWNER / CEO with the tick; texts are the approved ones", () => {
  const page = read("app/admin/_sections/order-detail.tsx");
  assert.match(page, /order\.status === "CANCELLED" && mayDeleteOrders\(admin\.access\) \? await readOrderDeleteFacts\(prisma, order\.id\) : null/);
  assert.match(page, /const mayDelete = Boolean\(deleteFacts && !orderDeleteRefusal\(deleteFacts\)\);/);
  assert.match(page, /\{mayDelete && <div className="mt-5"><AdminOrderDelete orderId=\{order\.id\} \/><\/div>\}/);
  assert.deepEqual({ ...ADMIN_ORDER_DELETE_TEXT }, {
    button: "Sifarişi sil",
    confirm: "Bu ləğv edilmiş sifarişi silmək istəyirsiniz? Bu əməliyyat geri qaytarılmır.",
    confirmButton: "Bəli, sil",
    refused: "Bu sifariş silinə bilməz.",
    deleted: "Sifariş silindi.",
  });
  const button = read("components/admin-order-delete.tsx");
  assert.match(button, /title: `Sifariş · \$\{adminOrderRef\(orderId\)\}`, message: T\.confirm, confirmLabel: T\.confirmButton, danger: true/);
  assert.match(button, /\/api\/admin\/order-delete\//);
  const facts = (over: Partial<import("../lib/admin-order-delete").OrderDeleteFacts>) => ({ id: "o", status: "CANCELLED", total: "1.00", storeOrders: [{ id: "s", storeId: "t", status: "CANCELLED" }], payments: [], moneyAuditRows: 0, returnRequests: 0, reviews: 0, ...over });
  assert.equal(mod.orderDeleteRefusal(facts({})), null);
  assert.equal(mod.orderDeleteRefusal(facts({ payments: [{ id: "p", status: "FAILED", providerReference: "" }] })), null, "an empty reference is no transaction");
  assert.equal(mod.orderDeleteRefusal(facts({ status: "NEW" })), "NOT_CANCELLED");
  assert.equal(mod.orderDeleteRefusal(facts({ payments: [{ id: "p", status: "PENDING", providerReference: null }] })), "PAYMENT_NOT_FINAL");
  assert.equal(mod.orderDeleteRefusal(facts({ moneyAuditRows: 1 })), "MONEY_RECORD");
  assert.equal(mod.orderDeleteRefusal(facts({ reviews: 1 })), "KEPT_RECORD");
});

test("scope: no change to payment/Epoint code, order creation, cancel, stock, prisma or packages", () => {
  const route = read("app/api/admin/order-delete/[orderId]/route.ts");
  assert.match(route, /requireStaff\("orders", "change"\)/);
  assert.match(route, /csrfRejection\(request\)/);
  assert.doesNotMatch(read("lib/admin-order-delete.ts"), /from "@\/lib\/payments|from "@\/lib\/order-fulfillment|from "@\/lib\/prisma"/);
});
