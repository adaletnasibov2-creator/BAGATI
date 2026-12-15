/**
 * DELIVERY-OUT-OF-PAYMENT-1: the customer's checkout confirmation "I will pay the courier", per store order.
 *
 * Needed only when a store's goods are below its free-delivery limit (needsDeliveryConfirmation). The checkout sends,
 * per ticked store, the two numbers the customer saw; POST /api/orders compares them with its own and refuses the order
 * (DELIVERY_CONFIRM_REQUIRED) when one is missing or no longer true. The fact is kept WITHOUT a schema change as one
 * AuditLog row per store order, written in the same transaction as the order. It never holds or changes an amount to pay.
 */
import { needsDeliveryConfirmation } from "@/lib/delivery-text";
import { priceAmount } from "@/lib/price";

export const DELIVERY_CONFIRM_REQUIRED = "DELIVERY_CONFIRM_REQUIRED";
export const DELIVERY_CONFIRMED_AUDIT = "CHECKOUT_DELIVERY_CONFIRMED";

/** What the browser sends for one ticked store: exactly the numbers of the line it showed ("1.80", "50.00"). */
export type DeliveryConfirmation = { storeId: string; goods: string; limit: string };
type StoreGoods = { storeId: string; subtotal: unknown; freeDeliveryThreshold: unknown };

/** The stores whose confirmation is needed and present, or null when a needed one is missing or shows other numbers. */
export function checkDeliveryConfirmations(stores: ReadonlyArray<StoreGoods>, sent: ReadonlyArray<DeliveryConfirmation>): DeliveryConfirmation[] | null {
  const confirmed: DeliveryConfirmation[] = [];
  for (const store of stores) {
    if (!needsDeliveryConfirmation(store.subtotal, store.freeDeliveryThreshold)) continue;
    const goods = priceAmount(store.subtotal)!, limit = priceAmount(store.freeDeliveryThreshold)!;
    if (!sent.some((row) => row.storeId === store.storeId && row.goods === goods && row.limit === limit)) return null;
    confirmed.push({ storeId: store.storeId, goods, limit });
  }
  return confirmed;
}

/** One audit row per confirmed store order: who, when, and the two numbers shown. No delivery amount, no address, no phone. */
export function deliveryConfirmationAuditRows(userId: string, orderId: string, storeOrders: ReadonlyArray<{ id: string; storeId: string }>, confirmed: ReadonlyArray<DeliveryConfirmation>) {
  return confirmed.flatMap((row) => storeOrders.filter((storeOrder) => storeOrder.storeId === row.storeId).map((storeOrder) => ({
    actorId: userId, action: DELIVERY_CONFIRMED_AUDIT, entityType: "StoreOrder", entityId: storeOrder.id,
    metadata: { orderId, storeId: row.storeId, goods: row.goods, freeDeliveryLimit: row.limit },
  })));
}

type AuditReader = { auditLog: { findMany(args: object): Promise<Array<{ entityId: string | null }>> } };

/** Which of these store orders the customer confirmed: one indexed read (entityType, entityId). */
export async function confirmedDeliveryStoreOrderIds(db: unknown, storeOrderIds: ReadonlyArray<string>): Promise<Set<string>> {
  if (!storeOrderIds.length) return new Set();
  const rows = await (db as AuditReader).auditLog.findMany({ where: { entityType: "StoreOrder", entityId: { in: [...storeOrderIds] }, action: DELIVERY_CONFIRMED_AUDIT }, select: { entityId: true } });
  return new Set(rows.flatMap((row) => row.entityId ? [row.entityId] : []));
}
