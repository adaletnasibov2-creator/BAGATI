/**
 * REVIEWS-1: the ONE place that writes a review. Owner rules:
 * - only the buyer of that exact order line; any other order, line or account reads as NOT_FOUND (nothing revealed);
 * - only after the store order is DELIVERED ("Çatdırıldı") or the buyer confirmed the receipt (customerConfirmedAt);
 * - while Epoint is ON, also only when THIS store order's payment is PAID (lib/payments/store-order-paid.ts);
 * - never for a store the buyer owns;
 * - one review per order line (unique in the database), never edited. Only the admin deletes (REVIEW_REMOVE audit row).
 * Nothing here sends an e-mail, a push or a notification, and nothing changes the order.
 * scripts/reviews-1.test.ts fails when any other file writes to Review or when a seller route can reach this file.
 */
import type { PrismaClient } from "@prisma/client";
import { PAID_PAYMENT_SELECT, isStoreOrderPaid, type PaidPayment } from "@/lib/payments/store-order-paid";
import { REVIEW_COMMENT_MAX, REVIEW_TEXT } from "@/lib/review-text";

export type ReviewInput = { rating: number; comment: string | null };
export type ReviewInputResult = { ok: true; value: ReviewInput } | { ok: false; message: string };

// Line breaks and tabs are allowed; no other control characters and no invisible text-direction overrides.
const FORBIDDEN_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/;

/** Checks the request body: whole stars 1-5 (a real number, never converted), optional plain text. */
export function parseReviewInput(body: unknown): ReviewInputResult {
  const { rating, comment } = (body && typeof body === "object" ? body : {}) as { rating?: unknown; comment?: unknown };
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) return { ok: false, message: REVIEW_TEXT.ratingRequired };
  if (comment === undefined || comment === null) return { ok: true, value: { rating, comment: null } };
  if (typeof comment !== "string" || FORBIDDEN_CHARACTERS.test(comment)) return { ok: false, message: REVIEW_TEXT.commentInvalid };
  const text = comment.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > REVIEW_COMMENT_MAX) return { ok: false, message: REVIEW_TEXT.commentTooLong };
  return { ok: true, value: { rating, comment: text || null } };
}

/** Delivered or confirmed as received; with Epoint on also paid. Used by the order page (form shown) and by the write. */
export function reviewAllowed(storeOrder: { id: string; status: string; customerConfirmedAt?: Date | null }, payments: ReadonlyArray<PaidPayment>, epointEnabled: boolean): boolean {
  if (storeOrder.status !== "DELIVERED" && !storeOrder.customerConfirmedAt) return false;
  return !epointEnabled || isStoreOrderPaid(payments, storeOrder.id);
}

export type ReviewErrorCode = "NOT_FOUND" | "NOT_ALLOWED" | "OWN_STORE" | "ALREADY_REVIEWED";
export class ReviewError extends Error {
  constructor(readonly code: ReviewErrorCode) { super(code); this.name = "ReviewError"; }
}

export type CreatedReview = { id: string; rating: number; comment: string | null };

export async function createOrderItemReview(
  db: Pick<PrismaClient, "$transaction">,
  input: ReviewInput & { customerId: string; orderId: string; orderItemId: string; epointEnabled: boolean },
): Promise<CreatedReview> {
  try {
    return await db.$transaction(async (tx) => {
      const order = await tx.order.findFirst({ where: { id: input.orderId, userId: input.customerId }, select: { id: true } });
      if (!order) throw new ReviewError("NOT_FOUND");
      // The same parent-row lock every status change takes: the rules below are checked on a state that cannot change.
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${order.id} FOR UPDATE`;
      const item = await tx.orderItem.findFirst({
        where: { id: input.orderItemId, storeOrder: { orderId: order.id } },
        select: {
          id: true, productId: true, review: { select: { id: true } },
          storeOrder: { select: { id: true, status: true, customerConfirmedAt: true, store: { select: { vendor: { select: { userId: true } } } }, order: { select: { payments: { select: PAID_PAYMENT_SELECT } } } } },
        },
      });
      if (!item) throw new ReviewError("NOT_FOUND");
      const { storeOrder } = item;
      if (storeOrder.store.vendor.userId === input.customerId) throw new ReviewError("OWN_STORE");
      if (item.review) throw new ReviewError("ALREADY_REVIEWED");
      if (!reviewAllowed(storeOrder, storeOrder.order.payments, input.epointEnabled)) throw new ReviewError("NOT_ALLOWED");
      return tx.review.create({
        data: { userId: input.customerId, productId: item.productId, orderItemId: item.id, rating: input.rating, comment: input.comment },
        select: { id: true, rating: true, comment: true },
      });
    });
  } catch (error) {
    // The database's own rule (orderItemId unique), should two requests ever pass the check together.
    if (error instanceof Error && "code" in error && error.code === "P2002") throw new ReviewError("ALREADY_REVIEWED");
    throw error;
  }
}
