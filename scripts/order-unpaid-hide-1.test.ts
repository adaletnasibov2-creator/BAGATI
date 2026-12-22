/**
 * ORDER-UNPAID-HIDE-1 (owner rule, 2026-12-22): an order of which nothing was paid is an unpaid payment attempt, not an
 * order. While Epoint is on it is not listed or counted for the admin, the seller's "awaiting payment" sum is not shown,
 * the customer sees it only while it can still be paid, and no "qeydə alındı" / "avtomatik ləğv edildi" e-mail is sent.
 * While Epoint is off nothing changes. No database: pure rules, `where` builders, an in-memory expiry transaction running
 * the real cancel path, and source checks (a registry of every admin reader of orders).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
process.env.SESSION_SECRET ??= "unit-test-session-secret-0123456789abcdef";
import {
  adminMaySeeOrder, adminOrderCount, adminOrderWhere, adminStoreOrderCount, adminStoreOrderWhere, adminVisibleOrderSqlAnd,
  customerMaySeeOrder, customerVisibleOrderWhere, ORDER_PAID_PART_STATUSES, orderHasPaidPart, orderHasPaidPartWhere, unpaidOrderHidingOn,
} from "../lib/payments/unpaid-order-visibility";
import { sellerVisibleStoreOrderWhere } from "../lib/payments/store-order-paid";
import { ordersListWhere } from "../lib/admin-list-where";
import { dailyOrdersQuery } from "../lib/admin-dashboard-activity";
import { listCustomerOrderPage } from "../lib/customer-order-pagination";
import { expireUnpaidOrder } from "../lib/order-expiry";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

const EPOINT_ENV = ["EPOINT_PAYMENTS_ENABLED", "EPOINT_ENVIRONMENT", "EPOINT_PUBLIC_KEY", "EPOINT_PRIVATE_KEY", "EPOINT_CREATE_PAYMENT_URL", "EPOINT_STATUS_URL", "EPOINT_SPLIT_REQUEST_URL", "APP_BASE_URL"] as const;
function epointOn() {
  Object.assign(process.env, { EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: randomBytes(24).toString("hex"), EPOINT_CREATE_PAYMENT_URL: "https://epoint.test/api/1/request", EPOINT_STATUS_URL: "https://epoint.test/api/1/get-status", EPOINT_SPLIT_REQUEST_URL: "https://epoint.test/api/1/split-request", APP_BASE_URL: "https://bagati.test" });
}
function epointOff() { for (const key of EPOINT_ENV) delete process.env[key]; }

// ------------------------------------------------------------------------------------------------ (R) pure rules

const pay = (status: string, storeOrderId: string | null = "soA") => ({ status, storeOrderId });

test("(R1) a paid part = a per-store payment PAID, AUTHORIZED or REFUNDED; an older order always counts as an order", () => {
  assert.deepEqual([...ORDER_PAID_PART_STATUSES], ["PAID", "AUTHORIZED", "REFUNDED"]);
  assert.equal(orderHasPaidPart([]), true, "no payment row = older order");
  assert.equal(orderHasPaidPart([pay("PENDING", null)]), true, "older whole-order payment, unpaid: unchanged");
  assert.equal(orderHasPaidPart([pay("PENDING")]), false);
  assert.equal(orderHasPaidPart([pay("FAILED")]), false, "a cancelled attempt");
  assert.equal(orderHasPaidPart([pay("PENDING"), pay("FAILED", "soB")]), false);
  for (const status of ORDER_PAID_PART_STATUSES) assert.equal(orderHasPaidPart([pay("PENDING"), pay(status, "soB")]), true, status);
});

test("(R2) admin: hidden only while Epoint is on and nothing is paid", () => {
  assert.equal(adminMaySeeOrder([pay("PENDING")], false), true, "Epoint off: everything as before");
  assert.equal(adminMaySeeOrder([pay("PENDING")], true), false);
  assert.equal(adminMaySeeOrder([pay("FAILED")], true), false);
  assert.equal(adminMaySeeOrder([pay("PAID"), pay("PENDING", "soB")], true), true, "partly paid: a real order");
  assert.equal(adminMaySeeOrder([pay("REFUNDED")], true), true, "refunded after payment: stays for the admin");
  assert.equal(adminMaySeeOrder([pay("PENDING", null)], true), true, "older order");
});

test("(R3) customer: an open attempt stays (pay again, multi-store, cancel); gone once every part is cancelled with nothing paid", () => {
  const open = { payments: [pay("PENDING")], storeOrders: [{ status: "NEW" }] };
  const cancelled = { payments: [pay("FAILED")], storeOrders: [{ status: "CANCELLED" }] };
  const halfCancelled = { payments: [pay("FAILED"), pay("PENDING", "soB")], storeOrders: [{ status: "CANCELLED" }, { status: "NEW" }] };
  const paidThenCancelled = { payments: [pay("PAID")], storeOrders: [{ status: "CANCELLED" }] };
  const olderCancelled = { payments: [pay("FAILED", null)], storeOrders: [{ status: "CANCELLED" }] };
  assert.equal(customerMaySeeOrder(open, true), true);
  assert.equal(customerMaySeeOrder(halfCancelled, true), true);
  assert.equal(customerMaySeeOrder(cancelled, true), false);
  assert.equal(customerMaySeeOrder(paidThenCancelled, true), true, "paid and cancelled: refund case, the customer keeps it");
  assert.equal(customerMaySeeOrder(olderCancelled, true), true, "older order: unchanged");
  for (const order of [open, cancelled, halfCancelled, paidThenCancelled, olderCancelled]) assert.equal(customerMaySeeOrder(order, false), true, "Epoint off");
});

// ------------------------------------------------------------------------------------------------ (W) where builders

test("(W1) Epoint off: every builder returns its input or the plain count; no SQL at all", () => {
  const where = { status: "CANCELLED" as const };
  assert.equal(adminOrderWhere(where, false), where, "the same object");
  assert.equal(adminStoreOrderWhere({ storeId: "s" }, false).storeId, "s");
  assert.deepEqual(adminStoreOrderWhere({ storeId: "s" }, false), { storeId: "s" });
  assert.equal(adminOrderCount(false), true);
  assert.equal(adminStoreOrderCount(false), true);
  assert.deepEqual(customerVisibleOrderWhere(false), {});
  assert.equal(adminVisibleOrderSqlAnd(Prisma.raw('"Order"'), false), Prisma.empty);
});

test("(W2) Epoint on: AND the paid-part rule (orders), the seller's per-store rule (a store's orders)", () => {
  const rule = { OR: [{ payments: { some: { storeOrderId: { not: null }, status: { in: ["PAID", "AUTHORIZED", "REFUNDED"] } } } }, { payments: { none: { storeOrderId: { not: null } } } }] };
  assert.deepEqual(orderHasPaidPartWhere(), rule);
  assert.deepEqual(adminOrderWhere({ status: "NEW" }, true), { AND: [{ status: "NEW" }, rule] });
  assert.deepEqual(adminOrderCount(true), { where: rule });
  assert.deepEqual(adminStoreOrderWhere({ storeId: "s" }, true), { AND: [{ storeId: "s" }, sellerVisibleStoreOrderWhere(true)] });
  assert.deepEqual(adminStoreOrderCount(true), { where: sellerVisibleStoreOrderWhere(true) });
  assert.deepEqual(customerVisibleOrderWhere(true), { NOT: { AND: [
    { payments: { some: { storeOrderId: { not: null } } } },
    { payments: { none: { storeOrderId: { not: null }, status: { in: ["PAID", "AUTHORIZED", "REFUNDED"] } } } },
    { storeOrders: { every: { status: "CANCELLED" } } },
  ] } });
  const sql = adminVisibleOrderSqlAnd(Prisma.raw('"Order"'), true);
  assert.match(sql.sql, /^ AND \(EXISTS \(SELECT 1 FROM "Payment" paid_part WHERE paid_part\."orderId" = "Order"\."id" AND paid_part\."storeOrderId" IS NOT NULL AND paid_part\."status"::text IN \(\?,\?,\?\)\)\s+OR NOT EXISTS \(SELECT 1 FROM "Payment" store_part WHERE store_part\."orderId" = "Order"\."id" AND store_part\."storeOrderId" IS NOT NULL\)\)$/);
  assert.deepEqual(sql.values, ["PAID", "AUTHORIZED", "REFUNDED"]);
});

test("(W3) the default follows the real Epoint switch (EPOINT_PAYMENTS_ENABLED + a complete configuration)", () => {
  epointOff();
  try {
    assert.equal(unpaidOrderHidingOn(), false);
    const off = ordersListWhere({ status: "NEW" }, "");
    assert.equal("AND" in off, false, "admin list filter exactly as before");
    assert.deepEqual(dailyOrdersQuery(new Date("2026-12-01T00:00:00Z")).values.length, 2, "chart query as before (statuses + start)");
    assert.deepEqual(customerVisibleOrderWhere(), {});
    epointOn();
    assert.equal(unpaidOrderHidingOn(), true);
    const on = ordersListWhere({ status: "NEW" }, "") as { AND: unknown[] };
    assert.deepEqual(on.AND[1], orderHasPaidPartWhere());
    assert.deepEqual(on.AND[0], off, "the old filter is the first half");
    const chart = dailyOrdersQuery(new Date("2026-12-01T00:00:00Z"));
    assert.match(chart.sql, /"createdAt" >= \(\?::timestamptz AT TIME ZONE 'UTC'\) AND \(EXISTS \(SELECT 1 FROM "Payment" paid_part/);
    assert.match(chart.sql, /GROUP BY 1$/);
  } finally { epointOff(); }
});

test("(W4) 'Sifarişlərim': the customer's own where gets the rule only while Epoint is on; cursor and user unchanged", async () => {
  const calls: Array<{ where: Record<string, unknown> }> = [];
  const client = { order: { findMany: async (args: { where: Record<string, unknown> }) => { calls.push(args); return []; } } };
  epointOff();
  try {
    await listCustomerOrderPage(client as never, "customer-a", {});
    assert.deepEqual(calls[0].where, { userId: "customer-a" });
    epointOn();
    await listCustomerOrderPage(client as never, "customer-a", {});
    assert.deepEqual(calls[1].where, { userId: "customer-a", ...customerVisibleOrderWhere(true) });
  } finally { epointOff(); }
});

// ------------------------------------------------------------------------------------------------ (E) e-mails

test("(E1) order creation: no 'qeydə alındı' e-mail while Epoint is on; the e-mail line itself is unchanged", () => {
  const route = read("app/api/orders/route.ts");
  assert.match(route, /const sellerNoticeAtPayment=sellerOrderVisibilityOn\(\);/);
  assert.match(route, /if\(customer&&!sellerNoticeAtPayment\)await enqueueEmail\(tx,\{eventKey:`order-confirmed:\$\{created\.id\}:\$\{customer\.email\}`,recipient:customer\.email,template:"CUSTOMER_ORDER_CONFIRMED",payload:customerOrderConfirmedPayload\(created\)\}\);/);
  assert.equal(route.match(/CUSTOMER_ORDER_CONFIRMED/g)?.length, 1);
  // The payment-received e-mail still goes to the customer at every PAID (the customer's first e-mail with Epoint on).
  assert.match(read("lib/payment-paid-notices.ts"), /if \(customer\) \{\n\s+await enqueue\(tx as never, \{ eventKey: paymentPaidCustomerEventKey\(row\.id\), recipient: customer, template: CUSTOMER_PAYMENT_TEMPLATE,/);
});

/* eslint-disable @typescript-eslint/no-explicit-any -- a loose in-memory stand-in for Prisma's transaction client */
/** One order, one store order, real cancel path (lib/order-fulfillment.ts); a copy of the fake in scripts/order-expiry.test.ts. */
function makeDb(payments: Array<{ id: string; status: string; providerReference: string | null; storeOrderId: string | null }>) {
  const state = {
    orderStatus: "PENDING", storeStatus: "NEW", payments: payments.map((row) => ({ ...row })), inventory: new Map([["inv-1", 5]]),
    audits: [] as Array<{ action: string }>, outbox: new Map<string, { template: string; recipient: string }>(), notifications: [] as unknown[],
  };
  const storeOrder = () => ({ id: "so-1", orderId: "order-1", storeId: "store-1", status: state.storeStatus, shipmentStatus: null, order: { id: "order-1", payments: state.payments.map((p) => ({ status: p.status, storeOrderId: p.storeOrderId })) } });
  const tx: any = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => (strings.join("?").includes("SKIP LOCKED") ? [{ id: values[0] }] : []),
    order: {
      findUnique: async ({ select }: any) => (select?.payments ? {
        id: "order-1", userId: "customer-1", status: state.orderStatus, createdAt: new Date(Date.now() - 90 * 60_000), user: { email: "buyer@example.invalid" }, payments: state.payments,
        storeOrders: [{ id: "so-1", storeId: "store-1", status: state.storeStatus, shipmentStatus: null, store: { name: "Mağaza", vendor: { user: { id: "seller-1", email: "seller@example.invalid" } } }, cancellationRequests: [] }],
      } : { id: "order-1" }),
      update: async ({ data }: any) => { state.orderStatus = data.status; return { id: "order-1", status: state.orderStatus }; },
    },
    storeOrder: {
      findFirst: async () => storeOrder(),
      updateMany: async ({ where, data }: any) => { if (where.status !== state.storeStatus) return { count: 0 }; state.storeStatus = data.status; return { count: 1 }; },
      findMany: async () => [{ status: state.storeStatus }],
      findUnique: async () => ({ ...storeOrder(), items: [] }),
    },
    orderCancellationRequest: { count: async () => 0, updateMany: async () => ({ count: 0 }) },
    orderItem: { findMany: async () => [{ productId: "prod-1", variantId: null, quantity: 2, product: { storeId: "store-1", variants: [] } }] },
    inventory: {
      findFirst: async () => ({ id: "inv-1" }),
      findUnique: async ({ where }: any) => ({ id: where.id, quantity: state.inventory.get(where.id) }),
      update: async ({ where, data }: any) => { state.inventory.set(where.id, state.inventory.get(where.id)! + data.quantity.increment); return { id: where.id }; },
    },
    inventoryAdjustment: { create: async ({ data }: any) => data },
    payment: { updateMany: async ({ where, data }: any) => { let count = 0; for (const p of state.payments) if (p.status === where.status && (where.providerReference === undefined || p.providerReference === where.providerReference)) { p.status = data.status; count++; } return { count }; } },
    auditLog: { create: async ({ data }: any) => { state.audits.push(data); return data; } },
    emailOutbox: { upsert: async ({ where, create }: any) => { if (!state.outbox.has(where.dedupeKey)) state.outbox.set(where.dedupeKey, { template: create.template, recipient: create.recipient }); return { id: where.dedupeKey }; } },
    notification: { create: async ({ data }: any) => { state.notifications.push(data); return data; } },
  };
  const db: any = { $transaction: async (fn: (t: any) => Promise<unknown>) => fn(tx) };
  return { state, db };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const NOW = new Date();
const customerMails = (state: ReturnType<typeof makeDb>["state"]) => [...state.outbox.values()].filter((row) => row.recipient === "buyer@example.invalid");

test("(E2) expiry of a never-paid attempt (Epoint on): cancel, stock and audit as before, but no customer e-mail", async () => {
  epointOn(); // the real switch: this e-mail rule and the existing seller gate both read it
  try {
  const { state, db } = makeDb([{ id: "pay-1", status: "PENDING", providerReference: null, storeOrderId: "so-1" }]);
  const result = await expireUnpaidOrder(db, { orderId: "order-1", now: NOW, minutes: 60 });
  assert.deepEqual(result, { outcome: "EXPIRED", storeOrderIds: ["so-1"] });
  assert.equal(state.storeStatus, "CANCELLED");
  assert.equal(state.inventory.get("inv-1"), 7, "stock back, exactly once");
  assert.deepEqual(state.audits.map((row) => row.action), ["ORDER_EXPIRED_UNPAID"]);
  assert.deepEqual(customerMails(state), [], "no 'avtomatik ləğv edildi' e-mail");
  assert.deepEqual(state.notifications, [], "the seller never saw it (existing gate)");
  assert.equal([...state.outbox.values()].length, 0);
  // Idempotent as before: a second run finds it closed.
  assert.equal((await expireUnpaidOrder(db, { orderId: "order-1", now: NOW, minutes: 60 })).outcome, "CLOSED");
  } finally { epointOff(); }
});

test("(E3) expiry e-mail unchanged: Epoint off, and an older order (no per-store payment) even with Epoint on", async () => {
  for (const [hideUnpaid, storeOrderId] of [[false, "so-1"], [true, null]] as const) {
    const { state, db } = makeDb([{ id: "pay-1", status: "PENDING", providerReference: null, storeOrderId }]);
    const result = await expireUnpaidOrder(db, { orderId: "order-1", now: NOW, minutes: 60, hideUnpaid });
    assert.equal(result.outcome, "EXPIRED");
    assert.deepEqual(customerMails(state).map((row) => row.template), ["ORDER_STATUS"], `hideUnpaid=${hideUnpaid} storeOrderId=${storeOrderId}`);
  }
});

test("(E4) the expiry reads the Epoint switch by default; the customer-cancel e-mail is not changed by this task", () => {
  const expiry = read("lib/order-expiry.ts");
  assert.match(expiry, /const unpaidAttempt = \(input\.hideUnpaid \?\? unpaidOrderHidingOn\(\)\) && !orderHasPaidPart\(order\.payments\);\n\s+if \(!unpaidAttempt\) \{\n\s+if \(!stillOpen\) await enqueueEmail\(tx, \{ eventKey: `order-expired:\$\{order\.id\}:customer`/);
  assert.match(read("lib/order-cancellation-service.ts"), /await enqueueEmail\(tx, \{ eventKey: `customer-cancel:\$\{order\.id\}:customer`/);
});

// ------------------------------------------------------------------------------------------------ (S) seller sums

test("(S1) seller: the 'awaiting payment' tile and box are not shown while Epoint is on; open finance rows go through the gate", () => {
  const page = read("app/vendor/[storeId]/page.tsx");
  assert.match(page, /\.\.\.\(sellerOrderVisibilityOn\(\) \? \[\] : \[\{ label: SELLER_PANEL_3_TEXT\.pendingPayment, value: formatPrice\(pendingAmount\), href: "orders", Icon: Wallet \}\]\),/);
  const route = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.match(route, /db\.storeOrder\.findMany\(\{where:sellerStoreOrderWhere\(\{storeId,status:\{notIn:\["DELIVERED","CANCELLED","RETURNED"\]\}\}\),select:financeSelect\}\)/);
  assert.match(route, /return NextResponse\.json\(\{finance,awaitingPaymentHidden:sellerOrderVisibilityOn\(\),/);
  const report = read("components/vendor-sales-report.tsx");
  assert.match(report, /\{!data\.awaitingPaymentHidden && <div className=\{box\}><p className="text-sm text-slate-600">Ödənişi gözlənilən açıq sifarişlər<\/p>[^\n]*alıcı ödənişi hələ təsdiqlənməyib<\/p><\/div>\}/);
  assert.match(report, /grid gap-3 \$\{data\.awaitingPaymentHidden \? "lg:grid-cols-2" : "lg:grid-cols-3"\}/);
});

// ------------------------------------------------------------------------------------------------ (A) admin registry

const sourceFiles = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => {
  const path = `${dir}/${name}`;
  return statSync(join(root, path)).isDirectory() ? sourceFiles(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
});

/**
 * EVERY admin reader of orders (lists, counts, charts, exports, relation lists). Each read goes through the gate of
 * lib/payments/unpaid-order-visibility.ts (or ordersListWhere, which calls it) or is one of these named exceptions.
 * A new admin read of orders makes this test fail until it is gated or listed here.
 */
const ADMIN_EXCEPTIONS: Record<string, Array<[string, string]>> = {
  "app/admin/_sections/orders.tsx": [["order.findMany({where,include", "`where` = ordersListWhere(sp,q) (gated inside)"], ["order.count({where})", "`where` = ordersListWhere(sp,q) (gated inside)"]],
  "app/admin/_sections/refunds.tsx": [["storeOrderPaidWhere()", "paid store orders only"]],
  "app/admin/_sections/reports.tsx": [["storeOrder.findMany({where,include:{store:{select:{id:true,name:true}},items:true,returnRequests", "its `where` is status DELIVERED (A2 checks it); DELIVERED needs PAID (lib/order-fulfillment.ts)"]],
  "lib/admin-reports-export.ts": [["salesExportWhere(filters)", "DELIVERED only (same as the reports page)"]],
  "app/admin/_sections/store-detail.tsx": [["status:\"DELIVERED\"", "delivered sales sum; DELIVERED needs PAID"]],
  "app/api/admin/stores/[storeId]/route.ts": [["storeOrders: true, promotions: true", "delete safety check: every row that blocks a delete must be counted"]],
  "lib/admin-order-delete.ts": [["FOR UPDATE", "the one order being deleted (row lock), not a list"]],
};
const ADMIN_READ = /\b(order|storeOrder)\.(findMany|findFirst|count|groupBy|aggregate)\(|(FROM|JOIN) "(Order|StoreOrder)"|\b(orders|storeOrders):\s*true\b|storeOrders:\s*\{\s*(where|take)/g;
const ADMIN_GATE = /adminOrderWhere|adminOrderCount|adminStoreOrderWhere|adminStoreOrderCount|adminVisibleOrderSqlAnd|ordersListWhere\(|\$\{visible\}/;

test("(A1) registry: every admin reader of orders goes through the gate (or is a named exception)", () => {
  const adminArea = [...sourceFiles("app/admin"), ...sourceFiles("app/api/admin"), ...sourceFiles("components").filter((path) => /^components\/admin/.test(path)), ...sourceFiles("lib").filter((path) => /^lib\/admin/.test(path))];
  assert.ok(adminArea.length > 50);
  const used = new Set<string>();
  for (const path of adminArea) {
    const source = read(path);
    for (const match of source.matchAll(ADMIN_READ)) {
      const statement = source.slice(match.index!, match.index! + 300);
      if (ADMIN_GATE.test(statement)) continue;
      const exception = (ADMIN_EXCEPTIONS[path] ?? []).find(([snippet]) => statement.includes(snippet));
      assert.ok(exception, `${path}: ungated order read: ${statement.slice(0, 120)}`);
      used.add(`${path}|${exception[0]}`);
    }
  }
  // Every exception still names a real read (a stale entry fails too).
  for (const [path, entries] of Object.entries(ADMIN_EXCEPTIONS)) for (const [snippet] of entries) assert.ok(used.has(`${path}|${snippet}`), `stale exception ${path}: ${snippet}`);
});

test("(A2) the gated admin readers, by name", () => {
  const dashboard = read("app/admin/page.tsx");
  for (const where of ["{}", "{ status: { in: [...ADMIN_PENDING_ORDER_STATUSES] } }", "{ status: \"DELIVERED\" }", "{ status: \"CANCELLED\" }"]) assert.ok(dashboard.includes(`prisma.order.count({ where: adminOrderWhere(${where}) })`), where);
  assert.match(dashboard, /prisma\.order\.findMany\(\{ where: adminOrderWhere\(\{\}\), take: 6,/);
  assert.match(read("components/admin-staff-start.tsx"), /prisma\.order\.count\(\{ where: adminOrderWhere\(\{ status: \{ in: \[\.\.\.ADMIN_PENDING_ORDER_STATUSES\] \} \}\) \}\)/);
  const activity = read("lib/admin-dashboard-activity.ts");
  assert.match(activity, /export function dailyOrdersQuery\(start: Date, visible: Prisma\.Sql = adminVisibleOrderSqlAnd\(Prisma\.raw\('"Order"'\)\)\): Prisma\.Sql \{/);
  assert.match(activity, /db\.order\.count\(\{ where: adminOrderWhere\(\{ status: \{ in: ALL_ORDER_STATUSES \}, createdAt: \{ gte: todayStart \} \}\) \}\)/);
  assert.match(read("lib/admin-system-status-cards.ts"), /FROM "Order" WHERE "createdAt" >= \$\{utcTimestamp\(today\)\}\$\{adminVisibleOrderSqlAnd\(Prisma\.raw\('"Order"'\)\)\}\) AS "ordersToday"/);
  assert.match(read("lib/admin-global-search.ts"), /db\.order\.findMany\(\{ where: adminOrderWhere\(\{ id: \{ contains: term\.orderFragment \} \}\),/);
  for (const path of ["app/admin/_sections/customers.tsx", "app/admin/_sections/customer-detail.tsx"]) assert.match(read(path), /_count:\{select:\{orders:adminOrderCount\(\)\}\}/, path);
  assert.match(read("app/admin/_sections/stores.tsx"), /_count:\{select:\{products:true,storeOrders:adminStoreOrderCount\(\)\}\}/);
  assert.match(read("app/admin/_sections/vendor-detail.tsx"), /_count: \{ select: \{ products: true, storeOrders: adminStoreOrderCount\(\) \} \}/);
  assert.match(read("app/admin/_sections/store-detail.tsx"), /storeOrders:\{take:12,where:adminStoreOrderWhere\(\{\}\),orderBy:/);
  assert.match(read("app/admin/_sections/reports.tsx"), /const where:any=\{status:"DELIVERED",/);
  const exports = read("lib/admin-list-export.ts");
  assert.match(exports, /_count: \{ select: \{ products: true, storeOrders: adminStoreOrderCount\(\) \} \}/);
  assert.match(exports, /_count: \{ select: \{ orders: adminOrderCount\(\) \} \}/);
  assert.match(exports, /db\.order\.findMany\(\{ where: ordersListWhere\(sp, q\),/);
});

test("(A3) the admin order page still opens by its direct link (from /admin/payments); payment code is untouched", () => {
  const detail = read("app/admin/_sections/order-detail.tsx");
  assert.doesNotMatch(detail, /adminOrderWhere|adminMaySeeOrder|unpaid-order-visibility/);
  assert.match(read("app/admin/_sections/payments.tsx"), /href=\{`\/admin\/orders\/\$\{row\.orderId\}`\}/);
  // Nothing in the payment, settlement, callback or stock code reads the new rule.
  for (const path of [...sourceFiles("lib/payments").filter((p) => !p.endsWith("unpaid-order-visibility.ts")), ...sourceFiles("app/api/payments"), "lib/order-fulfillment.ts", "lib/payment-paid-notices.ts"]) {
    assert.doesNotMatch(read(path), /unpaid-order-visibility/, path);
  }
});
