/**
 * EPOINT-HARDEN-1 (G7): the proof lines of a paid store payment on the customer order page, next to "Ödənilib":
 *     "Ödəniş tarixi: {date}"            the moment the payment became PAID, Baku time (as in the customer e-mail)
 *     "Epoint əməliyyat nömrəsi: {id}"   Epoint's transaction of that payment (as in the customer e-mail)
 * There is no paidAt column (no migration in this task): the date is the createdAt of the payment's EPOINT_SPLIT_PAID
 * audit row, which the settlement writes in the same transaction as PAID and with the same instant as the e-mail
 * (lib/payments/epoint-split-store.ts). Only Epoint store-order payments that are PAID get lines; every other payment
 * (and every order while nothing was paid online) shows exactly what it showed before, and no query is made.
 */
import type { PrismaClient } from "@prisma/client";
import { paidDateLine, paidTransactionLine } from "@/lib/payment-paid-text";
import { SPLIT_AUDIT } from "@/lib/payments/epoint-split";
import { formatOrderDateTime } from "@/lib/vendor-order-view";

export type PaidDetailPayment = { id: string; status: string; provider?: string | null; providerReference?: string | null; storeOrderId?: string | null };
export type PaidAuditRow = { entityId: string | null; createdAt: Date };

/** The payments that may show proof lines: PAID, one store order's Epoint payment, holding a real transaction. */
export function paidDetailPaymentIds(payments: ReadonlyArray<PaidDetailPayment>): string[] {
  return payments.filter((payment) => payment.status === "PAID" && Boolean(payment.storeOrderId) && payment.provider === "epoint"
    && typeof payment.providerReference === "string" && payment.providerReference.length > 0 && !payment.providerReference.startsWith("claim:"))
    .map((payment) => payment.id);
}

/** Pure. payment id -> its lines (date first when known, then the transaction). Payments without lines are absent. */
export function paidDetailLines(payments: ReadonlyArray<PaidDetailPayment>, rows: ReadonlyArray<PaidAuditRow>): Record<string, string[]> {
  const lines: Record<string, string[]> = {};
  for (const id of paidDetailPaymentIds(payments)) {
    const payment = payments.find((row) => row.id === id)!;
    // The first PAID row of this payment (there is one; a later one could only come from a manual change).
    const paidAt = rows.filter((row) => row.entityId === id).map((row) => row.createdAt).sort((a, b) => a.getTime() - b.getTime())[0];
    const date = paidAt ? formatOrderDateTime(paidAt) : "";
    lines[id] = [...(date ? [paidDateLine(date)] : []), paidTransactionLine((payment.providerReference as string).slice(0, 120))];
  }
  return lines;
}

type AuditReader = { auditLog: Pick<PrismaClient["auditLog"], "findMany"> };

/** The order page's read: one indexed query (entityType, entityId), and none at all when no payment qualifies. */
export async function loadPaidDetailLines(db: AuditReader, payments: ReadonlyArray<PaidDetailPayment>): Promise<Record<string, string[]>> {
  const ids = paidDetailPaymentIds(payments);
  if (!ids.length) return {};
  const rows = await db.auditLog.findMany({ where: { action: SPLIT_AUDIT.paid, entityType: "Payment", entityId: { in: ids } }, select: { entityId: true, createdAt: true } });
  return paidDetailLines(payments, rows);
}
