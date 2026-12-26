/**
 * EPOINT-C2: the customer's "Ödəniş et" button of ONE store order (shared by the order page and the checkout).
 *
 * The customer pays each store separately; the payment is that store's GOODS only (delivery is never part of it).
 * The server decides everything: which store orders may show a button (only while Epoint is enabled, only the
 * owner's order, only a PENDING payment of a store order that is not cancelled or returned) and, on every click,
 * whether the payment may start (POST /api/payments/epoint/initiate {storeOrderId}, EPOINT-B3). This file only maps
 * the answer to what the customer sees. While Epoint is off nothing here is rendered or called.
 *
 * Pure and browser-safe: no server imports, no environment, no key. The texts are the owner-approved ones (2026-12-01).
 */
import { storeGoodsLimitMessage } from "@/lib/payments/store-goods-limit";

/** Owner-approved texts. Nothing else is added by the pay button. */
export const STORE_ORDER_PAY_TEXT = {
  button: "Ödəniş et",
  /** APPLE-GOOGLE-PAY-1 (owner-approved 2026-12-26): the second button, only where the server allows wallets. */
  walletButton: "Apple Pay / Google Pay ilə ödə",
  /** Under each button: the payment covers the goods of this store only. */
  note: "Çatdırılma haqqı bu ödənişə daxil deyil.",
  /** The existing sentence of the checkout for a start that did not work. */
  notStarted: "Ödəniş başladılmadı",
  storeNotReady: "Bu mağaza üçün onlayn ödəniş hələ mümkün deyil. Mağaza ilə əlaqə saxlayın.",
  inProgress: "Ödəniş artıq başladılıb. Bir neçə saniyə sonra yenidən cəhd edin.",
} as const;

/**
 * EPOINT-D: checkout texts shown ONLY while Epoint is enabled (the server-provided boolean the order page uses too).
 * Owner-approved (2026-12-01). With Epoint off the checkout keeps its existing texts byte for byte.
 */
export const CHECKOUT_EPOINT_TEXT = {
  confirm: "Sifarişi təsdiqlə",
  busy: "Sifariş göndərilir",
  step4: "Ödəniş hər mağaza üçün ayrıca edilir.",
  /** EPOINT-F (owner-approved): the step-4 heading and the small state pill, also only while Epoint is enabled. */
  heading: "Ödəniş",
  selected: "Ödəniş seçilib",
} as const;

/** The store (not the customer) has to fix something first: no Epoint ID, no commission rate, a split that cannot be made. */
export const PAY_STORE_NOT_READY_CODES = [
  "NO_SPLIT_USER", "INVALID_SPLIT_USER", "NO_COMMISSION_RATE", "SPLIT_NOT_READY", "SPLIT_ERROR", "SPLIT_MISMATCH",
  "CURRENCY_INVALID", "AMOUNT_INVALID", "AMOUNT_MISMATCH",
  // refusal codes of the split math, stored on the payment when the order was created (lib/payments/split-math.ts)
  "INVALID_AMOUNT", "INVALID_RATE", "INVALID_FEE_RATE", "ZERO_PAYABLE", "PLATFORM_SHARE_TOO_SMALL", "SELLER_SHARE_NON_POSITIVE",
] as const;

/** The page data is stale (paid meanwhile, cancelled, returned): no text, the page is refreshed and shows the status. */
export const PAY_REFRESH_CODES = ["ALREADY_PAID", "ORDER_CANCELLED", "STORE_ORDER_CANCELLED", "STORE_ORDER_RETURNED", "PAYMENT_NOT_PENDING"] as const;

export type PayRefusalView = { kind: "refresh" } | { kind: "text"; text: string };

/**
 * What to show for a refusal code of the start. Total: every code that is not listed (EPOINT_REQUEST_FAILED,
 * STORE_ORDER_REQUIRED (EPOINT-D: the removed {orderId} start),
 * ATTEMPT_SUPERSEDED, ATTEMPT_INVALID, EPOINT_NOT_CONFIGURED, *_NOT_FOUND, RATE_LIMITED, a network error, anything
 * unknown) gets the existing "Ödəniş başladılmadı".
 */
export function payRefusalView(code: string | null | undefined): PayRefusalView {
  if ((PAY_REFRESH_CODES as readonly string[]).includes(code ?? "")) return { kind: "refresh" };
  if (code === "OVER_LIMIT") return { kind: "text", text: storeGoodsLimitMessage() };
  if (code === "ATTEMPT_IN_PROGRESS") return { kind: "text", text: STORE_ORDER_PAY_TEXT.inProgress };
  if ((PAY_STORE_NOT_READY_CODES as readonly string[]).includes(code ?? "")) return { kind: "text", text: STORE_ORDER_PAY_TEXT.storeNotReady };
  return { kind: "text", text: STORE_ORDER_PAY_TEXT.notStarted };
}

/**
 * The server-side rule for showing a button (the page passes only the resulting ids to the browser):
 * Epoint enabled, the order is not cancelled, the store order is not cancelled or returned, and its OWN payment is
 * PENDING. A paid store order has no button; a failed or abandoned earlier try keeps the same button (a new try is
 * allowed). An older order (one order-level payment, no store order on it) never gets a button.
 */
export function payableStoreOrderIds(
  epointEnabled: boolean,
  order: { status: string; storeOrders: ReadonlyArray<{ id: string; status: string }>; payments: ReadonlyArray<{ status: string; storeOrderId?: string | null }> },
): string[] {
  if (!epointEnabled || order.status === "CANCELLED") return [];
  return order.storeOrders
    .filter((storeOrder) => storeOrder.status !== "CANCELLED" && storeOrder.status !== "RETURNED")
    .filter((storeOrder) => {
      const own = order.payments.filter((payment) => payment.storeOrderId === storeOrder.id);
      return own.some((payment) => payment.status === "PENDING") && !own.some((payment) => payment.status === "PAID");
    })
    .map((storeOrder) => storeOrder.id);
}

export type PayStartResult = { ok: true; redirectUrl: string } | { ok: false; code: string };

type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/** Only an http(s) address is ever followed (the server already checked that it is the bank's HTTPS page). */
function bankUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Asks the server to start the payment of one store order. Never throws: a network error, a broken answer or a
 * success without a usable bank address is the code "NETWORK" / "BAD_RESPONSE" (shown as "Ödəniş başladılmadı").
 * Sends the store order id only (APPLE-GOOGLE-PAY-1: and "wallet" for the second button); the amount, the seller and
 * every check are the server's.
 */
export async function startStoreOrderPayment(storeOrderId: string, fetchImpl: FetchLike = (input, init) => fetch(input, init), method?: "wallet"): Promise<PayStartResult> {
  try {
    const response = await fetchImpl("/api/payments/epoint/initiate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(method ? { storeOrderId, method } : { storeOrderId }) });
    let data: { redirectUrl?: unknown; code?: unknown } = {};
    try { data = (await response.json()) as { redirectUrl?: unknown; code?: unknown } ?? {}; } catch { return { ok: false, code: "BAD_RESPONSE" }; }
    if (response.ok) {
      const redirectUrl = bankUrl(data?.redirectUrl);
      return redirectUrl ? { ok: true, redirectUrl } : { ok: false, code: "BAD_RESPONSE" };
    }
    return { ok: false, code: typeof data?.code === "string" && data.code ? data.code : "BAD_RESPONSE" };
  } catch {
    return { ok: false, code: "NETWORK" };
  }
}
