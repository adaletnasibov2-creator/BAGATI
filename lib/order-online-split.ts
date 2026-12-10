/**
 * EPOINT-FIX-1 (G8): one line per store section of the customer order page that says what is paid online (Epoint, the
 * store's goods) and what is paid to the courier (the delivery fee). Owner-approved wording (2026-12-10):
 *     "Onlayn ödənilən: {goods} · Kuryerə: {deliveryFee}"
 * Shown only while Epoint is enabled and only for a store order that has its OWN payment (an order paid per store,
 * EPOINT-B1). With Epoint off nothing is paid online, so the line would not be true: the page is then as before.
 * The goods amount is that payment's amount (= the store order's goods, checked again before every start).
 * Pure and browser-safe.
 */
import { formatPrice } from "@/lib/price";

export function onlineSplitText(goods: unknown, deliveryFee: unknown): string {
  return `Onlayn ödənilən: ${formatPrice(goods)} · Kuryerə: ${formatPrice(deliveryFee)}`;
}

type SplitPayment = { amount: unknown; storeOrderId?: string | null };

/** The line for one store section, or null (Epoint off, or no payment of this store order). */
export function onlineSplitLine(epointEnabled: boolean, payments: ReadonlyArray<SplitPayment>, storeOrder: { id: string; deliveryFee?: unknown }): string | null {
  if (!epointEnabled) return null;
  const own = payments.find((payment) => payment.storeOrderId === storeOrder.id);
  return own ? onlineSplitText(own.amount, storeOrder.deliveryFee ?? 0) : null;
}
