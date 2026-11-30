/**
 * Customer order cancellation rules (owner decisions 2026-11-16). Pure functions, used by the API routes (which re-check
 * them inside the locking transaction) and by the order page (which decides what to show).
 *
 * 1. Direct cancel (whole order): no payment is PAID, no store order has been dispatched, and every store order that is
 *    still open is NEW/PENDING (no store has CONFIRMED or started PREPARING). Stock is restored; open PENDING payments
 *    become FAILED.
 * 2. Otherwise, per store order that is not dispatched and still open: the customer sends a cancellation request and the
 *    store decides. Refunds are not automated: an approved request on a paid order shows "refund pending (manual)".
 * 3. Dispatched (by the store order status OR by the separate shipment status): no cancel; returns after delivery.
 *
 * EPOINT-B2 (owner decisions 2026-12-01): payments are judged per STORE ORDER through lib/payments/store-order-paid.ts.
 * Rule 1 is unchanged in effect: when ANY store order of the order is paid there is no direct cancel, and the customer
 * sends a request per store (no new text). "Refund pending (manual)" is shown only for a cancelled store order that is
 * itself paid; an unpaid store order of a partly paid order never shows it.
 */
import { anyStoreOrderPaid, storeOrderRefundNeeded, isStoreOrderPaid, type PaidPayment } from "@/lib/payments/store-order-paid";

export const DISPATCHED_ORDER_STATUSES = ["HANDED_TO_COURIER", "SHIPPED", "DELIVERED", "RETURNED"] as const;
export const DISPATCHED_SHIPMENT_STATUSES = ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERY_FAILED", "RETURNED"] as const;
const NOT_YET_CONFIRMED = ["NEW", "PENDING"];
const CLOSED_STATUSES = ["CANCELLED", "RETURNED"];

export type CancellationStoreOrder = {
  id: string;
  status: string;
  shipmentStatus: string | null;
  /** Status of the newest cancellation request for this store order, if any. */
  latestRequestStatus?: string | null;
};
/** `payments`: every Payment row of the order, each with its storeOrderId (NULL on an older whole-order payment). */
export type CancellationOrder = { status: string; payments: PaidPayment[]; storeOrders: CancellationStoreOrder[] };

/** Dispatched by either signal: the store order status or the (independent) shipment status. */
export function isStoreOrderDispatched(storeOrder: Pick<CancellationStoreOrder, "status" | "shipmentStatus">): boolean {
  return (DISPATCHED_ORDER_STATUSES as readonly string[]).includes(storeOrder.status)
    || (storeOrder.shipmentStatus !== null && (DISPATCHED_SHIPMENT_STATUSES as readonly string[]).includes(storeOrder.shipmentStatus));
}

/** Any part of the order is paid: one of its store orders, or (older order) its order-level payment. */
export function isOrderPaid(order: Pick<CancellationOrder, "payments"> & { storeOrders?: ReadonlyArray<{ id: string }> }): boolean {
  return anyStoreOrderPaid(order.payments, order.storeOrders ?? []);
}

/** THIS store order is paid (its own payment; the order-level payment for an older order). */
export function isCancellationStoreOrderPaid(order: Pick<CancellationOrder, "payments">, storeOrderId: string): boolean {
  return isStoreOrderPaid(order.payments, storeOrderId);
}

export type StoreOrderCancellationState =
  | "REQUEST" // the customer may send a cancellation request
  | "REQUESTED" // a request is open; the store decides
  | "IN_TRANSIT" // dispatched, not delivered: no cancel, returns after delivery
  | "DELIVERED" // delivered: the returns flow applies
  | "CLOSED"; // cancelled or returned

export type OrderCancellationView = {
  /** Rule 1: the whole order can be cancelled at once. */
  direct: boolean;
  storeOrders: { id: string; state: StoreOrderCancellationState; lastRequestRejected: boolean }[];
};

export function storeOrderCancellationState(storeOrder: CancellationStoreOrder): StoreOrderCancellationState {
  if (CLOSED_STATUSES.includes(storeOrder.status)) return "CLOSED";
  if (storeOrder.status === "DELIVERED" || storeOrder.shipmentStatus === "DELIVERED") return "DELIVERED";
  if (isStoreOrderDispatched(storeOrder)) return "IN_TRANSIT";
  if (storeOrder.latestRequestStatus === "REQUESTED") return "REQUESTED";
  return "REQUEST";
}

export function canCancelOrderDirectly(order: CancellationOrder): boolean {
  if (isOrderPaid(order)) return false;
  const open = order.storeOrders.filter((storeOrder) => !CLOSED_STATUSES.includes(storeOrder.status));
  if (!open.length) return false;
  return open.every((storeOrder) =>
    NOT_YET_CONFIRMED.includes(storeOrder.status)
    && !isStoreOrderDispatched(storeOrder)
    && storeOrder.latestRequestStatus !== "REQUESTED");
}

export function orderCancellationView(order: CancellationOrder): OrderCancellationView {
  return {
    direct: canCancelOrderDirectly(order),
    storeOrders: order.storeOrders.map((storeOrder) => ({
      id: storeOrder.id,
      state: storeOrderCancellationState(storeOrder),
      lastRequestRejected: storeOrder.latestRequestStatus === "REJECTED",
    })),
  };
}

/** A request may be created for this store order now (rule 2), i.e. the direct cancel does not apply to the order. */
export function canRequestStoreOrderCancellation(order: CancellationOrder, storeOrderId: string): boolean {
  if (canCancelOrderDirectly(order)) return false;
  const storeOrder = order.storeOrders.find((row) => row.id === storeOrderId);
  return Boolean(storeOrder) && storeOrderCancellationState(storeOrder!) === "REQUEST";
}

/**
 * A cancelled store order that is PAID needs a manual refund: an approved request on a paid store order, or a payment
 * that was confirmed after the cancellation. Nothing is refunded automatically. EPOINT-B2: judged by the store order's
 * own payment, so a cancelled store order that was never paid shows nothing even when another store order is paid.
 */
export function refundNeeded(order: Pick<CancellationOrder, "payments">, storeOrder: Pick<CancellationStoreOrder, "id" | "status">): boolean {
  return storeOrderRefundNeeded(order.payments, storeOrder);
}

export const CANCELLATION_REASON_MAX = 500;
export const CANCELLATION_RESPONSE_MAX = 1000;

export const CANCELLATION_TEXT = {
  inTransit: "Sifariş yoldadır; çatdırıldıqdan sonra qaytarma müraciəti edə bilərsiniz.",
  delivered: "Sifariş çatdırılıb. Problem olarsa, qaytarma müraciəti göndərə bilərsiniz.",
  requested: "Ləğv müraciətiniz göndərilib. Mağazanın qərarı gözlənilir.",
  rejected: "Mağaza əvvəlki ləğv müraciətinizi rədd edib.",
  refundPending: "Geri ödəniş gözləyir (əl ilə)",
} as const;
