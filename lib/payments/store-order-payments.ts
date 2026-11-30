/**
 * EPOINT-B1: one Payment row per store order, written when an order is created (app/api/orders/route.ts).
 *
 * GOODS ONLY (owner rule 2026-11-30): amount = StoreOrder.subtotal. Delivery is never part of an Epoint payment, so
 * StoreOrder.deliveryFee and Order.total are not read here at all. The expected split (seller share = goods minus
 * commission, platform share = commission) comes from lib/payments/split-math.ts with the commission rate already
 * snapshotted on that store order. When the math refuses (no rate, zero goods, over the per-transaction limit, ...)
 * the Payment is still written, with the split fields NULL and splitRefusal = the refusal code.
 *
 * Pure: no database, no clock. It never throws, so it can never fail an order. Epoint stays off; nothing here starts
 * or settles a payment.
 */
import { computeStoreSplit, type MoneyInput } from "@/lib/payments/split-math";

/** Epoint's per-transaction limit (their written answer, 2026-11-17), applied to the goods amount of one store order. */
export const EPOINT_MAX_PAYMENT_AZN = "500.00";

/** splitRefusal when the split math itself fails unexpectedly (it should not: it returns refusals, never throws). */
export const SPLIT_ERROR_CODE = "SPLIT_ERROR";

export type StoreOrderPaymentSource<Amount extends MoneyInput> = {
  id: string;
  subtotal: Amount;
  commissionRateSnapshot: MoneyInput | null | undefined;
};

export type StoreOrderPaymentRow<Amount extends MoneyInput> = {
  orderId: string;
  storeOrderId: string;
  status: "PENDING";
  currency: "AZN";
  /** The store order's goods subtotal, passed through unchanged. */
  amount: Amount;
  sellerAmount: string | null;
  platformAmount: string | null;
  commissionRateSnapshot: string | null;
  splitRefusal: string | null;
  createdAt: Date;
};

function rateText(value: MoneyInput): string {
  return typeof value === "string" ? value : value.toString();
}

/**
 * One PENDING row per store order, in the given order. createdAt is the order time plus the row's index in
 * milliseconds: the rows of one order keep a stable sequence and never share a timestamp (the customer order page
 * keys its payment rows by status and time).
 */
export function storeOrderPaymentRows<Amount extends MoneyInput>(orderId: string, storeOrders: ReadonlyArray<StoreOrderPaymentSource<Amount>>, createdAt: Date): StoreOrderPaymentRow<Amount>[] {
  return storeOrders.map((storeOrder, index) => {
    const base = { orderId, storeOrderId: storeOrder.id, status: "PENDING" as const, currency: "AZN" as const, amount: storeOrder.subtotal, createdAt: new Date(createdAt.getTime() + index) };
    const refusal = (code: string) => ({ ...base, sellerAmount: null, platformAmount: null, commissionRateSnapshot: null, splitRefusal: code.slice(0, 40) });
    try {
      const split = computeStoreSplit({ subtotal: storeOrder.subtotal, commissionRate: storeOrder.commissionRateSnapshot, maxAmount: EPOINT_MAX_PAYMENT_AZN });
      if (!split.ok) return refusal(split.code);
      return { ...base, sellerAmount: split.sellerAmount, platformAmount: split.platformAmount, commissionRateSnapshot: rateText(storeOrder.commissionRateSnapshot as MoneyInput), splitRefusal: null };
    } catch {
      return refusal(SPLIT_ERROR_CODE);
    }
  });
}
