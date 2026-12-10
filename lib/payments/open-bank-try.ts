/**
 * EPOINT-FIX-1 (G3): "is a bank try of this order still open?", read right after "check my payment" answered PENDING.
 *
 * Open = a store-order payment that is still PENDING and holds a transaction Epoint accepted (not a "claim:" start in
 * progress, not empty). A declined or failed try has its reference cleared by the settlement, so it is not open and the
 * customer keeps the existing "Ödəniş tamamlanmayıb" answer. Only an open try makes the return page ask again
 * (lib/payment-return-check.ts). Read-only: nothing is asked at Epoint, nothing is written. While Epoint is off: false.
 */
import { prisma } from "@/lib/prisma";
import { readEpointConfig } from "@/lib/payments/epoint-config";

export type OpenTryPayment = { status: string; storeOrderId: string | null; providerReference: string | null };

/** Pure. `storeOrderId` narrows it to that store order's payments, as the return check does. */
export function hasOpenBankTry(payments: ReadonlyArray<OpenTryPayment>, storeOrderId?: string): boolean {
  return payments.some((payment) => Boolean(payment.storeOrderId)
    && (!storeOrderId || payment.storeOrderId === storeOrderId)
    && payment.status === "PENDING"
    && Boolean(payment.providerReference)
    && !(payment.providerReference as string).startsWith("claim:"));
}

/** The customer's own order only (another customer's order reads as "no open try"). */
export async function orderHasOpenBankTry(userId: string, orderId: string, storeOrderId?: string): Promise<boolean> {
  if (!readEpointConfig()) return false;
  const rows = await prisma.payment.findMany({
    where: { orderId, order: { userId }, storeOrderId: storeOrderId ?? { not: null }, status: "PENDING" },
    select: { status: true, storeOrderId: true, providerReference: true },
  });
  return hasOpenBankTry(rows, storeOrderId);
}
