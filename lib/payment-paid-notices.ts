/**
 * EPOINT-FIX-1 (G7, G4): what the customer and the seller are told when ONE store order's Epoint payment becomes PAID.
 *
 * Called from the split settlement's database layer (lib/payments/epoint-split-store.ts), inside the transaction that
 * writes PAID, right after that write. A payment becomes PAID only once (the row is locked; a repeated or racing
 * callback finds PAID and changes nothing), so this runs once per payment. The e-mails also have their own outbox
 * dedupe keys (payment-paid:<paymentId>:...), so even a second call could never queue them twice.
 *
 * - Customer: e-mail CUSTOMER_PAYMENT_RECEIVED (order number, store, amount = the payment's goods amount, the time it
 *   became PAID in Baku time, Epoint's transaction id, "delivery not included").
 * - Seller (only while neither the store order nor the order is cancelled): e-mail SELLER_ORDER_PAID to the same
 *   addresses as the new-order e-mail, an in-app notification, and a push after the commit (lib/seller-push-runtime.ts).
 *
 * Never blocks a payment: every query here runs after a SAVEPOINT; a failure is rolled back to it and logged with codes
 * only. The Epoint request/answer handling is not touched. Texts: owner-approved (2026-12-10), nothing else is added.
 */
import type { Prisma } from "@prisma/client";
import { enqueueEmail } from "@/lib/email-outbox";
import type { EmailPayload } from "@/lib/email-templates";
import { usableCustomerEmail } from "@/lib/order-progress-emails";
import { sellerOrderDedupeEventKey, sellerOrderEmailPayload, sellerOrderNumber, sellerOrderRecipients } from "@/lib/seller-order-emails";
import { stableEmailDedupeKey } from "@/lib/email-outbox-core";
import { formatOrderDateTime } from "@/lib/vendor-order-view";
import { PAYMENT_PAID_TEXT } from "@/lib/payment-paid-text";

export const CUSTOMER_PAYMENT_TEMPLATE = "CUSTOMER_PAYMENT_RECEIVED" as const;
export const SELLER_PAID_TEMPLATE = "SELLER_ORDER_PAID" as const;

export const paymentPaidCustomerEventKey = (paymentId: string) => `payment-paid:${paymentId}:customer`;
export const paymentPaidSellerEventKey = (paymentId: string, recipient: string) => `payment-paid:${paymentId}:seller:${recipient}`;

const clean = (value: string, max: number) => value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** The customer e-mail's payload: short order number, store name, goods amount ("103.99"), Baku time, transaction. */
export function customerPaymentPayload(input: { orderId: string; storeName: string; amount: string; paidAt: Date; transaction: string }): EmailPayload {
  return {
    orderRef: sellerOrderNumber(input.orderId),
    storeName: clean(input.storeName, 120) || "Mağaza",
    amount: input.amount,
    paidAt: formatOrderDateTime(input.paidAt),
    transaction: clean(input.transaction, 120),
  };
}

/** The seller e-mail's payload (seller-side facts only, no customer data). */
export function sellerPaidPayload(input: { orderId: string; storeName: string }): EmailPayload {
  return { orderRef: sellerOrderNumber(input.orderId), storeName: clean(input.storeName, 120) || "Mağaza" };
}

type NoticeClient = Pick<Prisma.TransactionClient, "payment" | "notification" | "emailOutbox" | "$executeRawUnsafe">;

type PaidRow = {
  id: string; orderId: string; amount: { toFixed(digits: number): string }; storeOrderId: string | null;
  order: { status: string; user: { email: string } | null } | null;
  storeOrder: {
    id: string; status: string; storeId: string;
    /** EPOINT-HARDEN-1 addendum: for the moved "new order" e-mail (optional for older test fakes). */
    subtotal?: { toFixed(digits: number): string }; deliveryFee?: { toFixed(digits: number): string };
    items?: { productName: string; variantName: string | null; variantOptions?: unknown; quantity: number }[];
    store: { id?: string; name: string; notificationEmail: string | null; notificationEmailVerifiedAt: Date | null; vendor: { user: { id: string; email: string } | null } | null } | null;
  } | null;
};

/** What the caller schedules after the commit: the seller's push (null when the seller gets no notice). */
/** newOrderStoreOrderId (EPOINT-HARDEN-1 addendum): also send the moved "Yeni sifariş" push for this store order. */
export type PaidPush = { storeId: string; paymentId: string; body: string; newOrderStoreOrderId?: string };
export type PaymentPaidNoticeResult = { state: "QUEUED" | "SKIPPED" | "FAILED"; customerEmails: number; sellerEmails: number; notifications: number; push: PaidPush | null };

export async function queuePaymentPaidNotices(
  tx: NoticeClient,
  input: { paymentId: string; storeOrderId: string | null; transaction: string; paidAt: Date },
  deps: { enqueue?: typeof enqueueEmail; log?: (line: string) => void } = {},
): Promise<PaymentPaidNoticeResult> {
  const enqueue = deps.enqueue ?? enqueueEmail;
  const log = deps.log ?? ((line: string) => console.error(line));
  const none: PaymentPaidNoticeResult = { state: "SKIPPED", customerEmails: 0, sellerEmails: 0, notifications: 0, push: null };
  let savepoint = false;
  try {
    await tx.$executeRawUnsafe("SAVEPOINT payment_paid_notices");
    savepoint = true;
    const row = await tx.payment.findUnique({
      where: { id: input.paymentId },
      select: {
        id: true, orderId: true, amount: true, storeOrderId: true,
        order: { select: { status: true, user: { select: { email: true } } } },
        storeOrder: { select: {
          id: true, status: true, storeId: true, subtotal: true, deliveryFee: true,
          items: { select: { productName: true, variantName: true, variantOptions: true, quantity: true } },
          store: { select: { id: true, name: true, notificationEmail: true, notificationEmailVerifiedAt: true, vendor: { select: { user: { select: { id: true, email: true } } } } } },
        } },
      },
    }) as PaidRow | null;
    if (!row || !row.storeOrder || !row.storeOrder.store) {
      await tx.$executeRawUnsafe("RELEASE SAVEPOINT payment_paid_notices");
      return none;
    }
    const storeName = row.storeOrder.store.name;
    const result: PaymentPaidNoticeResult = { state: "QUEUED", customerEmails: 0, sellerEmails: 0, notifications: 0, push: null };
    const customer = usableCustomerEmail(row.order?.user?.email);
    if (customer) {
      await enqueue(tx as never, { eventKey: paymentPaidCustomerEventKey(row.id), recipient: customer, template: CUSTOMER_PAYMENT_TEMPLATE, payload: customerPaymentPayload({ orderId: row.orderId, storeName, amount: row.amount.toFixed(2), paidAt: input.paidAt, transaction: input.transaction }) });
      result.customerEmails = 1;
    }
    // "Sifarişi hazırlaya bilərsiniz" is wrong for a cancelled order: the seller is then not told (the admin sees the
    // PAYMENT_PAID_AFTER_CANCELLATION audit row and refunds by hand).
    const cancelled = row.storeOrder.status === "CANCELLED" || row.order?.status === "CANCELLED";
    const seller = row.storeOrder.store.vendor?.user ?? null;
    if (!cancelled && seller) {
      const payload = sellerPaidPayload({ orderId: row.orderId, storeName });
      for (const recipient of sellerOrderRecipients(seller.email, row.storeOrder.store)) {
        await enqueue(tx as never, { eventKey: paymentPaidSellerEventKey(row.id, recipient), recipient, template: SELLER_PAID_TEMPLATE, payload });
        result.sellerEmails += 1;
      }
      const body = PAYMENT_PAID_TEXT.sellerBody(String(payload.storeName), String(payload.orderRef));
      await tx.notification.create({ data: { userId: seller.id, storeId: row.storeOrder.storeId, title: PAYMENT_PAID_TEXT.sellerTitle, body } });
      result.notifications = 1;
      result.push = { storeId: row.storeOrder.storeId, paymentId: row.id, body };
      // EPOINT-HARDEN-1 addendum: the "new order" e-mail and push moved here from order creation (Epoint on), AFTER the
      // "Sifariş ödənildi" notice above. Same dedupe key as at creation: when it was already queued then (the order was
      // placed while Epoint was off), neither the e-mail nor the push is sent again. Exactly once either way.
      const storeOrder = row.storeOrder;
      if (storeOrder.items && storeOrder.subtotal && storeOrder.deliveryFee) {
        const emailStoreOrder = { id: storeOrder.id, storeId: storeOrder.storeId, subtotal: storeOrder.subtotal.toFixed(2), deliveryFee: storeOrder.deliveryFee.toFixed(2), store: { id: storeOrder.store!.id ?? storeOrder.storeId, name: storeName, vendor: { user: { email: seller.email } } }, items: storeOrder.items };
        let firstTime = false;
        for (const recipient of sellerOrderRecipients(seller.email, storeOrder.store)) {
          const eventKey = sellerOrderDedupeEventKey(storeOrder.id, recipient);
          const already = await tx.emailOutbox.findUnique({ where: { dedupeKey: stableEmailDedupeKey(eventKey) }, select: { id: true } });
          if (already) continue;
          await enqueue(tx as never, { eventKey, recipient, template: "SELLER_NEW_ORDER", payload: sellerOrderEmailPayload({ id: row.orderId }, emailStoreOrder) });
          result.sellerEmails += 1;
          firstTime = true;
        }
        if (firstTime) result.push = { ...result.push, newOrderStoreOrderId: storeOrder.id };
      }
    }
    await tx.$executeRawUnsafe("RELEASE SAVEPOINT payment_paid_notices");
    return result;
  } catch (error) {
    if (savepoint) await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT payment_paid_notices").catch(() => undefined);
    // The payment log format (lib/payments/epoint-checkout.ts): an "epoint." event and codes / ids only.
    log(JSON.stringify({ event: "epoint.split.paid_notices_failed", code: error instanceof Error ? error.name.slice(0, 40) : "unknown", ...(input.storeOrderId ? { storeOrderId: input.storeOrderId } : {}) }));
    return { ...none, state: "FAILED" };
  }
}
