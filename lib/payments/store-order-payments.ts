/**
 * EPOINT-B1: one Payment row per store order, written when an order is created (app/api/orders/route.ts).
 *
 * GOODS ONLY (owner rule 2026-11-30): amount = StoreOrder.subtotal. Delivery is never part of an Epoint payment, so
 * StoreOrder.deliveryFee and Order.total are not read here at all. The expected split (seller share = goods minus
 * commission, platform share = commission) comes from lib/payments/split-math.ts with the commission rate already
 * snapshotted on that store order. When the math refuses (no rate, zero goods, over the per-transaction limit, ...)
 * the Payment is still written, with the split fields NULL and splitRefusal = the refusal code.
 *
 * EPOINT-B3: each row also keeps the seller's Epoint ID as it is on the store right now (splitUser, the future
 * `split_user`), so a later admin change never redirects this payment. NULL when the store has none or the stored
 * value is not well formed; that never refuses the order (only starting the online payment is refused later).
 *
 * Pure: no database, no clock. It never throws, so it can never fail an order. Epoint stays off; nothing here starts
 * or settles a payment.
 */
import { computeStoreSplit, type MoneyInput } from "@/lib/payments/split-math";
import { parseEpointSplitUser } from "@/lib/store-epoint-id";

/**
 * Epoint's per-transaction limit, applied to the goods amount of one store order. THE ONE PLACE of this number: the
 * cart, the checkout, POST /api/orders, the payment start and the customer sentence all read it from here.
 * EPOINT-LIMIT-1500 (owner, 2026-12-24): Epoint raised it from 500.00 (their written answer, 2026-11-17) to 1500.00.
 */
export const EPOINT_MAX_PAYMENT_AZN = "1500.00";

/** splitRefusal when the split math itself fails unexpectedly (it should not: it returns refusals, never throws). */
export const SPLIT_ERROR_CODE = "SPLIT_ERROR";

export type StoreOrderPaymentSource<Amount extends MoneyInput> = {
  id: string;
  /** EPOINT-B3: looks the seller's Epoint ID up in the map given to storeOrderPaymentRows. */
  storeId?: string;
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
  /** EPOINT-B3: Store.epointSplitUser at order time, only when well formed; otherwise NULL. */
  splitUser: string | null;
  createdAt: Date;
};

function rateText(value: MoneyInput): string {
  return typeof value === "string" ? value : value.toString();
}

/** The store's Epoint ID when it is a well-formed value, else null. Never throws. */
export function splitUserSnapshot(value: unknown): string | null {
  try {
    const parsed = parseEpointSplitUser(value ?? null);
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

/**
 * One PENDING row per store order, in the given order. createdAt is the order time plus the row's index in
 * milliseconds: the rows of one order keep a stable sequence and never share a timestamp (the customer order page
 * keys its payment rows by status and time). splitUsers: store id -> Store.epointSplitUser (EPOINT-B3), optional.
 */
export function storeOrderPaymentRows<Amount extends MoneyInput>(orderId: string, storeOrders: ReadonlyArray<StoreOrderPaymentSource<Amount>>, createdAt: Date, splitUsers: ReadonlyMap<string, unknown> = new Map()): StoreOrderPaymentRow<Amount>[] {
  return storeOrders.map((storeOrder, index) => {
    const base = { orderId, storeOrderId: storeOrder.id, status: "PENDING" as const, currency: "AZN" as const, amount: storeOrder.subtotal, splitUser: splitUserSnapshot(storeOrder.storeId ? splitUsers.get(storeOrder.storeId) : null), createdAt: new Date(createdAt.getTime() + index) };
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
