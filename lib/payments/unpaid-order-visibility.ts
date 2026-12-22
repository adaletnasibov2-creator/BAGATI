/**
 * ORDER-UNPAID-HIDE-1 (owner rule, 2026-12-22): an order that is not paid does not exist as an order.
 *
 * While Epoint payments are ON, every store order is paid separately (EPOINT-B1). An order of which NO part has been paid
 * is only an unpaid payment attempt (a declined card, a customer who left the Epoint page, a try never started):
 *   - ADMIN: it is not listed or counted anywhere (order list, CSV export, dashboard counts and chart, "today", system
 *     status, global search, the order counts of customers and stores, a store's recent orders). The admin order page
 *     still opens by its direct link from /admin/payments, where every payment try is listed.
 *   - CUSTOMER: it stays in "Sifarişlərim" while it can still be paid (the customer presses "Ödəniş et" there again, and
 *     pays a multi-store order store by store); once every part is cancelled (by the customer or the unpaid-order expiry)
 *     with nothing paid, it is no longer listed.
 *   - The SELLER rule is older and per store order (lib/payments/seller-order-visibility.ts); store-level admin views
 *     use the same per-store rule here (a store's list shows only the store orders whose own payment was confirmed).
 *
 * "Paid part" = a per-store payment that is PAID, AUTHORIZED or REFUNDED (money moved at some point: a refunded or late
 * paid order must stay visible to the admin). Older orders (no per-store payment row) are never hidden.
 *
 * While Epoint is OFF every helper returns its input untouched (no extra condition at all): orders stay "Ödəniş
 * gözləyir" and are shown exactly as before. Nothing here starts, settles, cancels or refunds a payment and nothing
 * changes stock; the database is never written.
 */
import { Prisma } from "@prisma/client";
import { readEpointConfig } from "@/lib/payments/epoint-config";
import { isLegacyOrderPayments, sellerVisibleStoreOrderWhere, type PaidPayment } from "@/lib/payments/store-order-paid";

/** A per-store payment with one of these statuses makes the order a real order. */
export const ORDER_PAID_PART_STATUSES = ["PAID", "AUTHORIZED", "REFUNDED"] as const;

/** True while Epoint payments are on (the same switch as everywhere else: a complete configuration). */
export function unpaidOrderHidingOn(): boolean {
  return Boolean(readEpointConfig());
}

// ------------------------------------------------------------------------------------------------ pure rules

/** At least one part of the order is paid, or it is an older order (no per-store payment). */
export function orderHasPaidPart(payments: ReadonlyArray<PaidPayment>): boolean {
  if (isLegacyOrderPayments(payments)) return true;
  return payments.some((payment) => Boolean(payment.storeOrderId) && (ORDER_PAID_PART_STATUSES as readonly string[]).includes(payment.status));
}

/** May the ADMIN see this order in lists and counts? Epoint off: always. */
export function adminMaySeeOrder(payments: ReadonlyArray<PaidPayment>, epointEnabled: boolean = unpaidOrderHidingOn()): boolean {
  return !epointEnabled || orderHasPaidPart(payments);
}

/** May the CUSTOMER see this order in "Sifarişlərim"? Hidden only when nothing is paid AND every part is cancelled. */
export function customerMaySeeOrder(order: { payments: ReadonlyArray<PaidPayment>; storeOrders: ReadonlyArray<{ status: string }> }, epointEnabled: boolean = unpaidOrderHidingOn()): boolean {
  if (!epointEnabled || orderHasPaidPart(order.payments)) return true;
  return !order.storeOrders.every((storeOrder) => storeOrder.status === "CANCELLED");
}

// ------------------------------------------------------------------------------------------------ Prisma / SQL

/** Prisma Order filter of orderHasPaidPart. */
export function orderHasPaidPartWhere(): Prisma.OrderWhereInput {
  return {
    OR: [
      { payments: { some: { storeOrderId: { not: null }, status: { in: [...ORDER_PAID_PART_STATUSES] } } } },
      { payments: { none: { storeOrderId: { not: null } } } },
    ],
  };
}

/** `where` of an admin Order query: unchanged while Epoint is off, else AND the rule. */
export function adminOrderWhere(where: Prisma.OrderWhereInput, epointEnabled: boolean = unpaidOrderHidingOn()): Prisma.OrderWhereInput {
  return epointEnabled ? { AND: [where, orderHasPaidPartWhere()] } : where;
}

/** For `_count: { select: { orders: adminOrderCount() } }` on User: `true` (count all) while Epoint is off. */
export function adminOrderCount(epointEnabled: boolean = unpaidOrderHidingOn()): true | { where: Prisma.OrderWhereInput } {
  return epointEnabled ? { where: orderHasPaidPartWhere() } : true;
}

/** `where` of an admin StoreOrder query (a store's orders): the per-store rule of the seller panel, unchanged while off. */
export function adminStoreOrderWhere(where: Prisma.StoreOrderWhereInput, epointEnabled: boolean = unpaidOrderHidingOn()): Prisma.StoreOrderWhereInput {
  return epointEnabled ? { AND: [where, sellerVisibleStoreOrderWhere(true) as Prisma.StoreOrderWhereInput] } : where;
}

/** For `_count: { select: { storeOrders: adminStoreOrderCount() } }` on Store: `true` (count all) while Epoint is off. */
export function adminStoreOrderCount(epointEnabled: boolean = unpaidOrderHidingOn()): true | { where: Prisma.StoreOrderWhereInput } {
  return epointEnabled ? { where: sellerVisibleStoreOrderWhere(true) as Prisma.StoreOrderWhereInput } : true;
}

/**
 * Raw SQL: " AND (rule)" for an Order row named `alias` (for example Prisma.raw('"Order"')), or nothing at all while
 * Epoint is off. Same rule as orderHasPaidPartWhere.
 */
export function adminVisibleOrderSqlAnd(alias: Prisma.Sql, epointEnabled: boolean = unpaidOrderHidingOn()): Prisma.Sql {
  if (!epointEnabled) return Prisma.empty;
  const statuses = Prisma.join([...ORDER_PAID_PART_STATUSES].map((status) => Prisma.sql`${status}`));
  return Prisma.sql` AND (EXISTS (SELECT 1 FROM "Payment" paid_part WHERE paid_part."orderId" = ${alias}."id" AND paid_part."storeOrderId" IS NOT NULL AND paid_part."status"::text IN (${statuses}))
    OR NOT EXISTS (SELECT 1 FROM "Payment" store_part WHERE store_part."orderId" = ${alias}."id" AND store_part."storeOrderId" IS NOT NULL))`;
}

/** Prisma Order filter for the customer's own list: everything while Epoint is off, else not (unpaid AND all cancelled). */
export function customerVisibleOrderWhere(epointEnabled: boolean = unpaidOrderHidingOn()): Prisma.OrderWhereInput {
  if (!epointEnabled) return {};
  return { NOT: { AND: [
    { payments: { some: { storeOrderId: { not: null } } } },
    { payments: { none: { storeOrderId: { not: null }, status: { in: [...ORDER_PAID_PART_STATUSES] } } } },
    { storeOrders: { every: { status: "CANCELLED" } } },
  ] } };
}
