/**
 * EPOINT-FIX-1 / EPOINT-HARDEN-1 (G8): one line per store section, on the checkout and on the customer order page, that
 * says what is paid online (Epoint, the store's goods) and what is paid on delivery (the delivery fee).
 * Owner-approved wording (2026-12-13):
 *     "Onlayn ödənilən: {goods} · Çatdırılmada ödənilən: {deliveryFee}"
 * Shown only while Epoint is enabled, only when the delivery fee is above 0, and only for a store whose goods really can
 * be paid online: on the order page the store order's OWN payment has no split refusal and a seller Epoint ID (the same
 * facts the start checks); at checkout the same order-time rule is computed on the server (checkoutOnlinePayable).
 * With Epoint off nothing is paid online, so the line would not be true: the pages are then as before.
 * Pure and browser-safe.
 */
import { formatPrice } from "@/lib/price";

export function onlineSplitText(goods: unknown, deliveryFee: unknown): string {
  return `Onlayn ödənilən: ${formatPrice(goods)} · Çatdırılmada ödənilən: ${formatPrice(deliveryFee)}`;
}

const positive = (value: unknown) => { const number = Number(value ?? 0); return Number.isFinite(number) && number > 0; };

type SplitPayment = { amount: unknown; storeOrderId?: string | null; status?: string; splitRefusal?: string | null; splitUser?: string | null };

/** The line for one store section of the order page, or null. */
export function onlineSplitLine(epointEnabled: boolean, payments: ReadonlyArray<SplitPayment>, storeOrder: { id: string; deliveryFee?: unknown }): string | null {
  if (!epointEnabled || !positive(storeOrder.deliveryFee)) return null;
  const own = payments.find((payment) => payment.storeOrderId === storeOrder.id);
  if (!own) return null;
  // Paid online already, or payable online (no refusal stored at order time, a seller Epoint ID snapshotted).
  const payable = own.status === "PAID" || (!own.splitRefusal && Boolean(own.splitUser) && own.status !== "FAILED" && own.status !== "REFUNDED");
  return payable ? onlineSplitText(own.amount, storeOrder.deliveryFee) : null;
}

/** The line for one store card of the checkout, or null. `onlinePayable` is decided on the server (Epoint on only). */
export function checkoutOnlineSplitLine(epointEnabled: boolean, store: { subtotal: unknown; deliveryFee: unknown; freeDelivery?: boolean; onlinePayable?: boolean }): string | null {
  if (!epointEnabled || store.onlinePayable !== true || store.freeDelivery || !positive(store.deliveryFee)) return null;
  return onlineSplitText(store.subtotal, store.deliveryFee);
}
