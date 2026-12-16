/**
 * SPEED-AND-HARDEN-1: how many checkouts of one buyer may wait at the same time. Every order takes its pieces off sale until a
 * store acts or the order is cancelled, so one account must not hold a shop's stock without end. Owner decisions 2026-12-16:
 *  - one checkout counts once, however many stores are inside it (Order rows are counted, never StoreOrder rows);
 *  - it counts only while it really waits: nothing paid, no store has accepted any part, and at least one part is not cancelled.
 *    A cancelled order is out of the count at once, also when the automatic cancel of unpaid orders did it
 *    (lib/order-expiry.ts writes the same CANCELLED status as every other cancel);
 *  - the limit is 10, so a normal buyer who is waiting for a payment never meets it.
 * The text is the owner's, word for word. Pure: no database here.
 */
export const WAITING_ORDERS_LIMIT = 10;
export const WAITING_ORDERS_CODE = "WAITING_ORDERS_LIMIT";
export const WAITING_ORDERS_TEXT = "Sifarişlərinizdən 10-u hələ gözləyir. Mağaza qəbul etdikdən və ya ödəniş olduqdan sonra yenidən sifariş verə bilərsiniz.";

/** The Order rows that count for this buyer. */
export function waitingOrdersWhere(userId: string) {
  return {
    userId,
    status: { in: ["PENDING", "NEW"] },
    payments: { none: { status: { in: ["PAID", "AUTHORIZED", "REFUNDED"] } } },
    storeOrders: {
      some: { status: { in: ["NEW", "PENDING"] } },
      none: { status: { notIn: ["NEW", "PENDING", "CANCELLED", "RETURNED"] } },
    },
  } as const;
}
