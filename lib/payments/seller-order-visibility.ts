/**
 * EPOINT-HARDEN-1 addendum (owner decision 2026-12-13): the ONE gate every SELLER reader of store orders goes through.
 *
 * While Epoint payments are ON, a seller sees a store order only after its own payment is confirmed (the rule itself is
 * sellerCanSeeStoreOrder / sellerVisibleStoreOrderWhere in lib/payments/store-order-paid.ts). Unpaid parts are hidden
 * from the order list, the detail page (same 404 as a missing order), dashboard counters, the store chooser count,
 * the new-order alert, analytics, the CSV export, the seller API and the seller's notifications. Older orders (no
 * per-store payment) are unchanged. While Epoint is OFF every helper here returns its input untouched (no extra
 * condition at all), so every query is exactly what it was before.
 *
 * The buyer and the admin never call this file. scripts/epoint-harden-1.test.ts lists every seller reader and fails
 * when one of them reads store orders without it.
 *
 * Not filtered on purpose (reported to the owner): aggregate finance amounts such as "Ödənişi gözlənilən açıq
 * sifarişlər" on the dashboard and in the finance card (sums, not individual orders).
 */
import { Prisma } from "@prisma/client";
import { readEpointConfig } from "@/lib/payments/epoint-config";
import { sellerCanSeeStoreOrder, sellerVisibleStoreOrderWhere, SELLER_VISIBLE_PAYMENT_STATUSES, type PaidPayment } from "@/lib/payments/store-order-paid";

/** True while Epoint payments are on (the same switch as everywhere else: a complete configuration). */
export function sellerOrderVisibilityOn(): boolean {
  return Boolean(readEpointConfig());
}

/** `where` for a seller's store-order query: unchanged while Epoint is off, else AND the visibility rule. */
export function sellerStoreOrderWhere<W extends object>(where: W, epointEnabled: boolean = sellerOrderVisibilityOn()): W | { AND: object[] } {
  return epointEnabled ? { AND: [where, sellerVisibleStoreOrderWhere(true)] } : where;
}

/** The same rule as a relation filter, for queries that reach store orders through another model (order items). */
export function sellerVisibleStoreOrderRelation(epointEnabled: boolean = sellerOrderVisibilityOn()): object {
  return epointEnabled ? sellerVisibleStoreOrderWhere(true) : {};
}

/**
 * Raw SQL: " AND (rule)" for a StoreOrder row named `alias` (for example Prisma.raw('"StoreOrder"') or Prisma.raw("so")),
 * or nothing at all while Epoint is off.
 */
export function sellerVisibleStoreOrderSqlAnd(alias: Prisma.Sql, epointEnabled: boolean = sellerOrderVisibilityOn()): Prisma.Sql {
  const condition = sellerVisibleStoreOrderSqlCondition(alias, epointEnabled);
  return condition ? Prisma.sql` AND ${condition}` : Prisma.empty;
}

/** The same rule as one SQL condition (for a list of conditions joined with AND), or null while Epoint is off. */
export function sellerVisibleStoreOrderSqlCondition(alias: Prisma.Sql, epointEnabled: boolean = sellerOrderVisibilityOn()): Prisma.Sql | null {
  if (!epointEnabled) return null;
  const statuses = Prisma.join([...SELLER_VISIBLE_PAYMENT_STATUSES].map((status) => Prisma.sql`${status}`));
  return Prisma.sql`(EXISTS (SELECT 1 FROM "Payment" visible_payment WHERE visible_payment."storeOrderId" = ${alias}."id" AND visible_payment."status"::text IN (${statuses}))
    OR NOT EXISTS (SELECT 1 FROM "Payment" order_payment WHERE order_payment."orderId" = ${alias}."orderId" AND order_payment."storeOrderId" IS NOT NULL))`;
}

/** For a store order already loaded with its order's payments (notices, single-row checks). */
export function sellerMaySeeStoreOrder(payments: ReadonlyArray<PaidPayment>, storeOrderId: string, epointEnabled: boolean = sellerOrderVisibilityOn()): boolean {
  return sellerCanSeeStoreOrder(epointEnabled, payments, storeOrderId);
}
