/**
 * What POST /api/orders sends back to the customer's browser (SMALL-FIXES-1 A).
 *
 * The order is created with seller data included (the seller's account email is needed server-side for the seller
 * emails queued after the commit). That data must never reach the customer, so the response is built from an
 * explicit allow-list instead of returning the created object. The checkout only reads `order.id`
 * (components/checkout-form.tsx: redirect to /orders/{id}, or the Epoint initiate call); the order page loads its
 * own data on the server.
 *
 * EPOINT-C2: ONLY while Epoint is enabled on the server (EPOINT_PAYMENTS_ENABLED=1 and a complete configuration,
 * lib/payments/epoint-config.ts) and the order has exactly ONE store order, the answer also names that store order
 * (`payStoreOrderId`), so the checkout can start its payment at once. It is an id of the customer's own order and
 * nothing else. With Epoint off, or with several stores, the answer is `{ order: { id } }` exactly as before.
 * Server-only (used by the order route); `options.epointEnabled` exists for tests.
 */
import { readEpointConfig } from "@/lib/payments/epoint-config";

export type OrderCreateResponse = { order: { id: string; payStoreOrderId?: string } };

export function orderCreateResponse(order: { id: string; storeOrders?: ReadonlyArray<object> }, options: { epointEnabled?: boolean } = {}): OrderCreateResponse {
  const epointEnabled = options.epointEnabled ?? readEpointConfig() !== null;
  const only = epointEnabled && order.storeOrders?.length === 1 ? (order.storeOrders[0] as { id?: unknown }).id : null;
  return { order: { id: order.id, ...(typeof only === "string" && only ? { payStoreOrderId: only } : {}) } };
}

/**
 * The `code` POST /api/orders may send back on an error (SEC-FIX-1 L4): one of the route's own known codes, otherwise
 * "ERROR". An unexpected error's message (for example a database error with table or column names) never reaches the
 * browser. Own keys only, so "constructor" and other prototype names are not "known".
 */
export function publicOrderErrorCode(code: string, knownMessages: Record<string, string>): string {
  return Object.prototype.hasOwnProperty.call(knownMessages, code) ? code : "ERROR";
}
