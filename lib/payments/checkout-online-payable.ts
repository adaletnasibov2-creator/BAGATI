/**
 * EPOINT-HARDEN-1 (G8): which store cards of the checkout may say "Onlayn ödənilən: … · Çatdırılmada ödənilən: …".
 *
 * The SAME rule the order uses when it is created (lib/payments/store-order-payments.ts storeOrderPaymentRows): the
 * store's commission rate as it would be snapshotted now, the per-payment limit, and the seller's Epoint ID. A store
 * whose payment would be written with a split refusal or without an Epoint ID cannot be paid online, so its card gets
 * no line. Read-only (two small reads). The checkout page calls it ONLY while Epoint is enabled; with Epoint off it is
 * never called and the checkout is exactly as before.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { commissionRatesForNewOrder } from "@/lib/order-commission";
import { storeOrderPaymentRows } from "@/lib/payments/store-order-payments";

export type CheckoutStoreGoods = { id: string; subtotal: Prisma.Decimal.Value };

/** Pure: the store ids whose goods would be payable online, from the facts read below. */
export function onlinePayableStoreIds(stores: ReadonlyArray<CheckoutStoreGoods>, rates: ReadonlyMap<string, Prisma.Decimal.Value | null>, splitUsers: ReadonlyMap<string, unknown>, at: Date): Set<string> {
  const rows = storeOrderPaymentRows("checkout", stores.map((store) => ({ id: store.id, storeId: store.id, subtotal: String(store.subtotal), commissionRateSnapshot: rates.get(store.id) ?? null })), at, splitUsers);
  return new Set(rows.filter((row) => row.splitRefusal === null && row.splitUser !== null).map((row) => row.storeOrderId));
}

export async function checkoutOnlinePayable(db: PrismaClient, stores: ReadonlyArray<CheckoutStoreGoods>, at: Date): Promise<Set<string>> {
  if (!stores.length) return new Set();
  const ids = stores.map((store) => store.id);
  const [rows, rates] = await Promise.all([
    db.store.findMany({ where: { id: { in: ids } }, select: { id: true, epointSplitUser: true } }),
    commissionRatesForNewOrder(db, ids, at),
  ]);
  return onlinePayableStoreIds(stores, rates, new Map(rows.map((row) => [row.id, row.epointSplitUser])), at);
}
