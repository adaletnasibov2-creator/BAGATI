/**
 * SIZE-2 S7b-2: the payload of the buyer's CUSTOMER_ORDER_CONFIRMED e-mail. Besides the order number and total (as
 * before) it lists every ordered product with its size / colour from the order line's snapshot, in the seller e-mail's
 * line format ("Köynək (Rəng: Qara · Ölçü: M) × 2", lib/seller-order-emails.ts orderEmailItemLines). No line prices
 * (owner decision D7). All store orders of the checkout, in their stored order.
 */
import type { EmailPayload } from "@/lib/email-templates";
import { orderEmailItemLines } from "@/lib/seller-order-emails";

type Line = { productName: string; variantName: string | null; variantOptions?: unknown; quantity: number };

export function customerOrderConfirmedPayload(order: { id: string; total: unknown; storeOrders: readonly { items: readonly Line[] }[] }): EmailPayload {
  return {
    orderRef: order.id,
    total: Number(order.total),
    // DELIVERY-OUT-OF-PAYMENT-1: the total is the goods only (T1 line). Rows queued before have no flag and no such line.
    deliveryNotIncluded: true,
    itemLines: orderEmailItemLines(order.storeOrders.flatMap((storeOrder) => storeOrder.items)),
  };
}
