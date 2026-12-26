/**
 * EPOINT-B3: the database side of lib/payments/epoint-split.ts (Prisma). Only Payment rows that belong to a store order
 * (Payment.storeOrderId set) are ever read or written here; older whole-order payments are invisible to it.
 *
 * Every write of the start is a compare-and-set on providerReference of a PENDING row, so two simultaneous starts
 * cannot both win and a failed start can always put the previous value back. The settlement locks the one payment
 * row (FOR UPDATE) and works in one transaction, so a repeated or racing callback applies its effect once.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { queuePaymentPaidNotices, type PaidPush } from "@/lib/payment-paid-notices";
import { schedulePaymentPaidPush } from "@/lib/seller-push-runtime";
import { SPLIT_AUDIT, type SplitAttemptRecord, type SplitSettlementOps, type SplitSettlementPayment, type SplitSettlementStore, type SplitStartStore, type SplitStartView } from "@/lib/payments/epoint-split";

type Db = PrismaClient | Prisma.TransactionClient;
const text = (value: { toFixed(digits: number): string } | null, digits: number) => (value === null ? null : value.toFixed(digits));

export function prismaSplitStartStore(db: PrismaClient): SplitStartStore {
  return {
    async loadForStart(storeOrderId): Promise<SplitStartView | null> {
      const row = await db.storeOrder.findUnique({
        where: { id: storeOrderId },
        select: {
          id: true, status: true, subtotal: true,
          order: { select: { id: true, userId: true, status: true } },
          payments: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, status: true, amount: true, currency: true, providerReference: true, sellerAmount: true, platformAmount: true, commissionRateSnapshot: true, splitRefusal: true, splitUser: true } },
        },
      });
      if (!row) return null;
      return {
        order: row.order,
        storeOrder: { id: row.id, status: row.status, subtotal: row.subtotal.toFixed(2) },
        payments: row.payments.map((payment) => ({
          id: payment.id, status: payment.status, amount: payment.amount.toFixed(2), currency: payment.currency, providerReference: payment.providerReference,
          sellerAmount: text(payment.sellerAmount, 2), platformAmount: text(payment.platformAmount, 2), commissionRateSnapshot: text(payment.commissionRateSnapshot, 4),
          splitRefusal: payment.splitRefusal, splitUser: payment.splitUser,
        })),
      };
    },
    async claim(paymentId, expectedReference, claimReference) {
      const claimed = await db.payment.updateMany({ where: { id: paymentId, storeOrderId: { not: null }, status: "PENDING", providerReference: expectedReference }, data: { provider: "epoint", providerReference: claimReference } });
      return claimed.count === 1;
    },
    async finalize(claimReference, attempt: SplitAttemptRecord) {
      return db.$transaction(async (tx) => {
        const saved = await tx.payment.updateMany({ where: { id: attempt.paymentId, storeOrderId: { not: null }, status: "PENDING", providerReference: claimReference }, data: { provider: "epoint", providerReference: attempt.transaction } });
        if (saved.count !== 1) return false;
        // The attempt record: which order_id and transaction this try used, and Epoint's trace_id for their support.
        await tx.auditLog.create({ data: {
          actorId: null, action: SPLIT_AUDIT.attemptStarted, entityType: "Payment", entityId: attempt.paymentId,
          metadata: { orderId: attempt.orderId, storeOrderId: attempt.storeOrderId, attemptOrderId: attempt.attemptOrderId, transaction: attempt.transaction.slice(0, 120), amountMode: attempt.amountMode, sentAmount: attempt.sentAmount, sentSplitAmount: attempt.sentSplitAmount, ...(attempt.method ? { method: attempt.method } : {}), ...(attempt.traceId ? { traceId: attempt.traceId.slice(0, 80) } : {}) },
        } });
        return true;
      });
    },
    async release(paymentId, claimReference, restoreReference) {
      const released = await db.payment.updateMany({ where: { id: paymentId, storeOrderId: { not: null }, status: "PENDING", providerReference: claimReference }, data: { providerReference: restoreReference } });
      return released.count === 1;
    },
  };
}

/** EPOINT-SPLIT-AMOUNT-FIX-1: how the try with this Epoint transaction was sent, from its "started" row; null = not on record.
 *  APPLE-GOOGLE-PAY-1: + whether it was a wallet try. */
async function attemptRecord(tx: Db, paymentId: string, transaction: string): Promise<Pick<SplitSettlementPayment, "attemptMode" | "attemptMethod">> {
  const row = await tx.auditLog.findFirst({ where: { action: SPLIT_AUDIT.attemptStarted, entityType: "Payment", entityId: paymentId, metadata: { path: ["transaction"], equals: transaction.slice(0, 120) } }, select: { metadata: true } });
  const metadata = row?.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? row.metadata as Record<string, unknown> : {};
  const mode = metadata.amountMode;
  return { attemptMode: mode === "sum" || mode === "total" ? mode : null, attemptMethod: metadata.method === "wallet" ? "wallet" : null };
}

async function lockedPayment(tx: Db, paymentId: string, transaction: string): Promise<SplitSettlementPayment | null> {
  await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${paymentId} FOR UPDATE`;
  const row = await tx.payment.findUnique({
    where: { id: paymentId },
    select: { id: true, orderId: true, storeOrderId: true, status: true, amount: true, currency: true, providerReference: true, sellerAmount: true, storeOrder: { select: { status: true } }, order: { select: { status: true } } },
  });
  if (!row || !row.storeOrderId || !row.storeOrder) return null;
  // + the seller share and the mode of this try: what the amount rule compares with (splitCallbackAmountMatches).
  return { id: row.id, orderId: row.orderId, storeOrderId: row.storeOrderId, status: row.status, amount: row.amount.toFixed(2), currency: row.currency, providerReference: row.providerReference, storeOrderStatus: row.storeOrder.status, orderStatus: row.order.status, sellerAmount: row.sellerAmount === null ? null : row.sellerAmount.toFixed(2), ...(await attemptRecord(tx, paymentId, transaction)) };
}

/** EPOINT-FIX-1 (G7, G4): the "payment received" notices; replaceable in tests. */
export type PaidNoticeDeps = { queue: typeof queuePaymentPaidNotices; schedulePush: (push: PaidPush) => void };
const defaultPaidNotices: PaidNoticeDeps = { queue: queuePaymentPaidNotices, schedulePush: schedulePaymentPaidPush };

export function prismaSplitSettlementStore(db: PrismaClient, paidNotices: PaidNoticeDeps = defaultPaidNotices): SplitSettlementStore {
  return {
    async withLockedPayment(paymentId, resultTransaction, work) {
      // EPOINT-FIX-1: the seller's push goes out only after the PAID transaction has committed.
      const after: { push: PaidPush | null } = { push: null };
      // EPOINT-HARDEN-1 (G7): the moment this payment became PAID. The customer e-mail's "Ödəniş tarixi" and the
      // EPOINT_SPLIT_PAID audit row (read by the order page, lib/payment-paid-details.ts) use this same instant.
      let paidAt: Date | null = null;
      const result = await db.$transaction(async (tx) => {
        const payment = await lockedPayment(tx, paymentId, resultTransaction);
        const ops: SplitSettlementOps = {
          async setStatus(to, transaction) {
            await tx.payment.update({ where: { id: paymentId }, data: { status: to, provider: "epoint", providerReference: transaction } });
            // EPOINT-FIX-1 (G7, G4): this is the one write that makes a split payment PAID (the row is locked and a
            // repeated result never gets here), so the customer and the seller are told exactly once. Never throws.
            if (to === "PAID") {
              // EPOINT-HARDEN-1 addendum: from now on the seller may see this store order. Touching its row (the existing
              // trigger sets "updatedAt") makes it "changed now" for the seller API's incremental sync (updatedSince).
              if (payment?.storeOrderId) await tx.$executeRaw`UPDATE "StoreOrder" SET "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC') WHERE "id" = ${payment.storeOrderId}`;
              paidAt = new Date();
              after.push = (await paidNotices.queue(tx, { paymentId, storeOrderId: payment?.storeOrderId ?? null, transaction, paidAt })).push;
            }
          },
          async clearReference() { await tx.payment.update({ where: { id: paymentId }, data: { providerReference: null } }); },
          async audit(action, entity, metadata) {
            const createdAt = action === SPLIT_AUDIT.paid && paidAt ? { createdAt: paidAt } : {};
            await tx.auditLog.create({ data: { actorId: null, action, entityType: entity.type, entityId: entity.id, metadata, ...createdAt } });
          },
          // EPOINT-HARDEN-1: read under the same row lock, so two racing callbacks cannot both miss the row.
          async hasAudit(action, id, transaction) {
            return Boolean(await tx.auditLog.findFirst({ where: { action, entityType: "Payment", entityId: id, metadata: { path: ["transaction"], equals: transaction } }, select: { id: true } }));
          },
        };
        return work(payment, ops);
      });
      if (after.push) paidNotices.schedulePush(after.push);
      return result;
    },
  };
}
