/**
 * EPOINT-B2: the ONE place that answers "is this STORE ORDER paid?".
 *
 * Since EPOINT-B1 every store order of a new order has its own Payment row (Payment.storeOrderId), and since
 * EPOINT-B3 one store order can be PAID while another store order of the same order is not. Older orders have ONE
 * order-level Payment (storeOrderId NULL) for the whole order.
 *
 *   per-store order  = at least one Payment of the order has a storeOrderId
 *                      -> a store order is judged ONLY by its own Payment rows (storeOrderId = that store order)
 *   older order      = no Payment of the order has a storeOrderId
 *                      -> every store order is judged by the order's Payment rows, exactly as before EPOINT-B2
 *
 * Every reader (seller, admin and customer pages, the DELIVERED rule, cancellation, expiry) goes through this file;
 * scripts/epoint-b2.test.ts fails when a listed reader checks the order's payments directly again.
 *
 * Pure functions first (no database, no clock), then Prisma `where` fragments and one small database read.
 * Nothing here starts, settles or refunds a payment. Refunds stay manual: "refund needed" is only a derived flag.
 */

export type PaidPayment = { status: string; storeOrderId?: string | null; providerReference?: string | null };

const CLAIM_PREFIX = "claim:";
/** Most decisive first: the order the seller list has always used for several rows of one order. */
const DECISIVE_ORDER = ["REFUNDED", "PAID", "AUTHORIZED", "PENDING", "FAILED"] as const;
const isClosedStoreOrder = (status: string) => status === "CANCELLED" || status === "RETURNED";

/** True for an older whole-order payment set: no row belongs to a store order. An order without rows is "older" too. */
export function isLegacyOrderPayments(payments: ReadonlyArray<PaidPayment>): boolean {
  return !payments.some((payment) => Boolean(payment.storeOrderId));
}

/** The rows that speak for one store order: its own rows, or (older order) every row of the order, in the given order. */
export function paymentsOfStoreOrder<T extends PaidPayment>(payments: ReadonlyArray<T>, storeOrderId: string): T[] {
  if (isLegacyOrderPayments(payments)) return [...payments];
  return payments.filter((payment) => payment.storeOrderId === storeOrderId);
}

/** Their statuses (for callers that already work with a list of statuses, e.g. the DELIVERED rule and finance). */
export function storeOrderPaymentStatuses(payments: ReadonlyArray<PaidPayment>, storeOrderId: string): string[] {
  return paymentsOfStoreOrder(payments, storeOrderId).map((payment) => payment.status);
}

/** (a) its own Payment is PAID, or (b) older order and an order-level Payment is PAID. */
export function isStoreOrderPaid(payments: ReadonlyArray<PaidPayment>, storeOrderId: string): boolean {
  return storeOrderPaymentStatuses(payments, storeOrderId).includes("PAID");
}

/**
 * EPOINT-HARDEN-1 addendum (owner decision 2026-12-13): may the SELLER see this store order?
 *   Epoint off                         -> yes, always (nothing changes)
 *   older order (no per-store payment) -> yes, exactly as before
 *   order paid per store               -> only when THIS store order's own payment was confirmed (PAID, or REFUNDED
 *                                         after it was paid). PENDING, FAILED or no confirmation yet: hidden.
 * The buyer and the admin always see every part. The database form of the same rule is sellerVisibleStoreOrderWhere
 * below; the Epoint switch and the helpers every seller reader calls are in lib/payments/seller-order-visibility.ts.
 */
export const SELLER_VISIBLE_PAYMENT_STATUSES = ["PAID", "REFUNDED"] as const;

export function sellerCanSeeStoreOrder(epointEnabled: boolean, payments: ReadonlyArray<PaidPayment>, storeOrderId: string): boolean {
  if (!epointEnabled || isLegacyOrderPayments(payments)) return true;
  return payments.some((payment) => payment.storeOrderId === storeOrderId && (SELLER_VISIBLE_PAYMENT_STATUSES as readonly string[]).includes(payment.status));
}

/** Prisma StoreOrder filter of sellerCanSeeStoreOrder (empty while Epoint is off, so the query is exactly as before). */
export function sellerVisibleStoreOrderWhere(epointEnabled: boolean) {
  if (!epointEnabled) return {};
  return {
    OR: [
      { payments: { some: { status: { in: [...SELLER_VISIBLE_PAYMENT_STATUSES] } } } },
      { order: { payments: { none: { storeOrderId: { not: null } } } } },
    ],
  };
}

/** The most decisive status among several (REFUNDED, PAID, AUTHORIZED, PENDING, FAILED), or null without any. */
export function mostDecisivePaymentStatus(statuses: ReadonlyArray<string>): string | null {
  return DECISIVE_ORDER.find((candidate) => statuses.includes(candidate)) ?? null;
}

/**
 * The one payment status to show for a store order (badge). Its own row normally is the only one. For an older order
 * the caller keeps what it showed before: "decisive" (seller list) or "newest" (the first row of a newest-first list).
 */
export function storeOrderPaymentStatus(payments: ReadonlyArray<PaidPayment>, storeOrderId: string, legacy: "decisive" | "newest" = "decisive"): string | null {
  const rows = paymentsOfStoreOrder(payments, storeOrderId);
  if (legacy === "newest" && isLegacyOrderPayments(payments)) return rows[0]?.status ?? null;
  return mostDecisivePaymentStatus(rows.map((payment) => payment.status));
}

/** A PENDING payment exists for the store order (started or not). */
export function hasPendingStoreOrderPayment(payments: ReadonlyArray<PaidPayment>, storeOrderId: string): boolean {
  return storeOrderPaymentStatuses(payments, storeOrderId).includes("PENDING");
}

/** A PENDING payment with a reference: a start in progress ("claim:...") or a try the bank page was opened for. */
export function hasStartedStoreOrderPayment(payments: ReadonlyArray<PaidPayment>, storeOrderId: string): boolean {
  return paymentsOfStoreOrder(payments, storeOrderId).some((payment) => payment.status === "PENDING" && Boolean(payment.providerReference));
}

/** A start in progress right now (never expired, never treated as a transaction). */
export function hasStoreOrderPaymentClaim(payments: ReadonlyArray<PaidPayment>, storeOrderId: string): boolean {
  return paymentsOfStoreOrder(payments, storeOrderId).some((payment) => payment.status === "PENDING" && Boolean(payment.providerReference?.startsWith(CLAIM_PREFIX)));
}

/**
 * Manual refund needed: the store order is CANCELLED and it is paid (its own payment, or the order-level payment of
 * an older order). A cancelled store order that was never paid needs none. RETURNED goes through the returns flow.
 */
export function storeOrderRefundNeeded(payments: ReadonlyArray<PaidPayment>, storeOrder: { id: string; status: string }): boolean {
  return storeOrder.status === "CANCELLED" && isStoreOrderPaid(payments, storeOrder.id);
}

/** Any store order of the order is paid (the customer's direct cancel of a whole order needs "nothing paid"). */
export function anyStoreOrderPaid(payments: ReadonlyArray<PaidPayment>, storeOrders: ReadonlyArray<{ id: string }>): boolean {
  if (isLegacyOrderPayments(payments)) return payments.some((payment) => payment.status === "PAID");
  return storeOrders.some((storeOrder) => isStoreOrderPaid(payments, storeOrder.id));
}

export type StoreOrderPaymentState = {
  storeOrderId: string;
  /** Status to show for this store order, or null when it has no payment row. */
  status: string | null;
  paid: boolean;
  pending: boolean;
  started: boolean;
  refundNeeded: boolean;
};

export type OrderPaymentSummary = {
  legacy: boolean;
  storeOrders: StoreOrderPaymentState[];
  /**
   * ONE status for the whole order, with existing words only (owner decision 2026-12-01):
   * PENDING while any open store order still waits for its payment; PAID only when every open store order is paid.
   * Older order: the first row of the caller's (newest-first) list, as each list showed before. null = no payment row.
   */
  overall: string | null;
};

/** Per store order list + the single overall status. `payments` in the caller's order (newest first for older orders). */
export function summarizeOrderPayments(payments: ReadonlyArray<PaidPayment>, storeOrders: ReadonlyArray<{ id: string; status: string }>): OrderPaymentSummary {
  const legacy = isLegacyOrderPayments(payments);
  const rows = storeOrders.map((storeOrder): StoreOrderPaymentState => ({
    storeOrderId: storeOrder.id,
    status: storeOrderPaymentStatus(payments, storeOrder.id, "newest"),
    paid: isStoreOrderPaid(payments, storeOrder.id),
    pending: hasPendingStoreOrderPayment(payments, storeOrder.id),
    started: hasStartedStoreOrderPayment(payments, storeOrder.id),
    refundNeeded: storeOrderRefundNeeded(payments, storeOrder),
  }));
  if (legacy) return { legacy, storeOrders: rows, overall: payments[0]?.status ?? null };
  // Open store orders decide; when every store order is closed, all of them do.
  const open = storeOrders.filter((storeOrder) => !isClosedStoreOrder(storeOrder.status));
  const deciding = (open.length ? open : storeOrders).map((storeOrder) => rows.find((row) => row.storeOrderId === storeOrder.id)!.status).filter((status): status is string => status !== null);
  const overall = deciding.includes("PENDING") ? "PENDING" : (["PAID", "AUTHORIZED", "REFUNDED", "FAILED"].find((candidate) => deciding.includes(candidate)) ?? deciding[0] ?? null);
  return { legacy, storeOrders: rows, overall };
}

/** The name of the store a payment row belongs to, or null for an older whole-order payment (no store order). */
export function storeNameOfPayment(storeOrders: ReadonlyArray<{ id: string; store: { name: string } }>, payment: { storeOrderId?: string | null }): string | null {
  if (!payment.storeOrderId) return null;
  return storeOrders.find((storeOrder) => storeOrder.id === payment.storeOrderId)?.store.name ?? null;
}

/**
 * The payment lines of an order page. Order paid per store: one line per store order, in the store orders' order,
 * each with its store's name. Older order: its payment rows exactly as given, without a store name.
 */
export function orderPaymentLines<P extends { storeOrderId?: string | null }>(payments: ReadonlyArray<P & PaidPayment>, storeOrders: ReadonlyArray<{ id: string; store: { name: string } }>): Array<{ payment: P & PaidPayment; storeName: string | null }> {
  if (isLegacyOrderPayments(payments)) return payments.map((payment) => ({ payment, storeName: null }));
  return storeOrders.flatMap((storeOrder) => payments.filter((payment) => payment.storeOrderId === storeOrder.id).map((payment) => ({ payment, storeName: storeOrder.store.name })));
}

// ----------------------------------------------------------------------------------------------- database side

/** Prisma select for the payment rows the functions above need. */
export const PAID_PAYMENT_SELECT = { status: true, storeOrderId: true, providerReference: true } as const;

/**
 * Prisma StoreOrder filter: "this store order is paid" (same rule as isStoreOrderPaid, as SQL).
 * (a) its own Payment is PAID, or (b) the order has no per-store Payment at all and an order-level Payment is PAID.
 */
export function storeOrderPaidWhere() {
  return {
    OR: [
      { payments: { some: { status: "PAID" as const } } },
      { order: { payments: { some: { status: "PAID" as const }, none: { storeOrderId: { not: null } } } } },
    ],
  };
}

/** The opposite filter: "this store order is not paid". */
export function storeOrderNotPaidWhere() {
  return { NOT: storeOrderPaidWhere() };
}

type PaidReadClient = { storeOrder: { findUnique(args: { where: { id: string }; select: { id: true; order: { select: { payments: { select: typeof PAID_PAYMENT_SELECT } } } } }): Promise<{ id: string; order: { payments: PaidPayment[] } } | null> } };

/** Database-backed variant for callers that only have a store order id. false when the store order does not exist. */
export async function loadStoreOrderPaid(db: PaidReadClient, storeOrderId: string): Promise<boolean> {
  const row = await db.storeOrder.findUnique({ where: { id: storeOrderId }, select: { id: true, order: { select: { payments: { select: PAID_PAYMENT_SELECT } } } } });
  return row ? isStoreOrderPaid(row.order.payments, row.id) : false;
}
