/**
 * SELLER-API-1: GET /api/seller/v1/orders — this store's store orders, read-only.
 *
 * Order of the list: by change time ascending (COALESCE("updatedAt", "createdAt"), then id), so a seller's system can
 * sync incrementally with `updatedSince` (StoreOrder.updatedAt is kept by a database trigger; older rows use createdAt).
 * Index: "StoreOrder_storeId_changedAt_idx" (migration 20261211120000_seller_api). Raw time bounds go through
 * utcTimestamp (lib/sql-timestamp.ts) so the server's TimeZone never shifts them.
 *
 * Fields: what identifies and prices the order and its lines. NEVER the buyer's name, phone, address, map pin, e-mail or
 * note (owner decision D5), nor anything of another store's part of the order, nor payment amounts or split data.
 */
import { Prisma } from "@prisma/client";
import { utcTimestamp } from "@/lib/sql-timestamp";
import { orderNumber, storeOrderTotal } from "@/lib/vendor-order-view";
import { summarizePaymentStatus } from "@/lib/vendor-order-search";
import { storeOrderPaymentStatuses } from "@/lib/payments/store-order-paid";
import { sellerOrderVisibilityOn, sellerStoreOrderWhere, sellerVisibleStoreOrderSqlCondition } from "@/lib/payments/seller-order-visibility";

export const SELLER_API_ORDERS_DEFAULT_LIMIT = 50;
export const SELLER_API_ORDERS_MAX_LIMIT = 100;
export const SELLER_API_ORDER_STATUSES = ["PENDING", "NEW", "CONFIRMED", "PREPARING", "READY", "HANDED_TO_COURIER", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"] as const;

export type OrdersFilter = { status?: string; createdFrom?: Date; createdTo?: Date; updatedSince?: Date; after?: { at: Date; id: string }; limit: number };

/** The ids of one page (store-scoped, change-time order, one extra row to detect the next page). */
export function orderPageQuery(storeId: string, filter: OrdersFilter, epointEnabled: boolean = sellerOrderVisibilityOn()): Prisma.Sql {
  const changedAt = Prisma.sql`COALESCE(storeOrder."updatedAt", storeOrder."createdAt")`;
  const conditions: Prisma.Sql[] = [Prisma.sql`storeOrder."storeId" = ${storeId}`];
  // EPOINT-HARDEN-1 addendum: while Epoint is on, only store orders whose own payment is confirmed. The settlement
  // touches the store order's "updatedAt" when it becomes PAID, so an `updatedSince` sync picks it up then.
  const visible = sellerVisibleStoreOrderSqlCondition(Prisma.raw("storeOrder"), epointEnabled);
  if (visible) conditions.push(visible);
  if (filter.status) conditions.push(Prisma.sql`storeOrder."status"::text = ${filter.status}`);
  if (filter.createdFrom) conditions.push(Prisma.sql`storeOrder."createdAt" >= ${utcTimestamp(filter.createdFrom)}`);
  if (filter.createdTo) conditions.push(Prisma.sql`storeOrder."createdAt" < ${utcTimestamp(filter.createdTo)}`);
  if (filter.updatedSince) conditions.push(Prisma.sql`${changedAt} >= ${utcTimestamp(filter.updatedSince)}`);
  if (filter.after) conditions.push(Prisma.sql`(${changedAt}, storeOrder."id") > (${utcTimestamp(filter.after.at)}, ${filter.after.id})`);
  return Prisma.sql`
    SELECT storeOrder."id", ${changedAt} AS "changedAt"
    FROM "StoreOrder" AS storeOrder
    WHERE ${Prisma.join(conditions, " AND ")}
    ORDER BY ${changedAt} ASC, storeOrder."id" ASC
    LIMIT ${filter.limit + 1}`;
}

/** The detail read of the page's ids (still store-scoped). */
export function orderDetailArgs(storeId: string, ids: readonly string[], epointEnabled: boolean = sellerOrderVisibilityOn()) {
  return {
    where: sellerStoreOrderWhere({ storeId, id: { in: [...ids] } }, epointEnabled),
    select: {
      id: true, orderId: true, status: true, createdAt: true, updatedAt: true, subtotal: true, deliveryFee: true, deliveryMethod: true,
      deliveryCarrier: true, deliveryTrackingCode: true, shipmentStatus: true, shippedAt: true, outForDeliveryAt: true, deliveredAt: true,
      items: { orderBy: { id: "asc" as const }, select: { id: true, productId: true, variantId: true, sku: true, productName: true, variantName: true, variantOptions: true, quantity: true, unitPrice: true, lineTotal: true } },
      order: { select: { payments: { select: { status: true, storeOrderId: true } } } },
    },
  };
}

type Money = { toFixed(digits: number): string; toString(): string };
export type OrderDetailRow = {
  id: string; orderId: string; status: string; createdAt: Date; updatedAt: Date | null; subtotal: Money; deliveryFee: Money; deliveryMethod: string | null;
  deliveryCarrier: string | null; deliveryTrackingCode: string | null; shipmentStatus: string | null; shippedAt: Date | null; outForDeliveryAt: Date | null; deliveredAt: Date | null;
  items: Array<{ id: string; productId: string; variantId: string | null; sku: string | null; productName: string; variantName: string | null; variantOptions: unknown; quantity: number; unitPrice: Money; lineTotal: Money }>;
  order: { payments: Array<{ status: string; storeOrderId: string | null }> };
};

const iso = (value: Date | null) => (value ? value.toISOString() : null);

/** One order of the answer (pure). */
export function orderView(row: OrderDetailRow) {
  return {
    storeOrderId: row.id,
    orderNumber: orderNumber(row.orderId),
    status: row.status,
    paymentStatus: summarizePaymentStatus(storeOrderPaymentStatuses(row.order.payments, row.id)).status,
    createdAt: row.createdAt.toISOString(),
    changedAt: (row.updatedAt ?? row.createdAt).toISOString(),
    currency: "AZN",
    subtotal: row.subtotal.toFixed(2),
    deliveryFee: row.deliveryFee.toFixed(2),
    total: storeOrderTotal(row).toFixed(2),
    deliveryMethod: row.deliveryMethod,
    deliveryCarrier: row.deliveryCarrier,
    deliveryTrackingCode: row.deliveryTrackingCode,
    shipmentStatus: row.shipmentStatus,
    shippedAt: iso(row.shippedAt),
    outForDeliveryAt: iso(row.outForDeliveryAt),
    deliveredAt: iso(row.deliveredAt),
    items: row.items.map((item) => ({
      lineId: item.id,
      productId: item.productId,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      variantName: item.variantName,
      variantOptions: item.variantOptions ?? null,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toFixed(2),
      lineTotal: item.lineTotal.toFixed(2),
    })),
  };
}
