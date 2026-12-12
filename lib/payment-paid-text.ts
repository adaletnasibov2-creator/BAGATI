/**
 * EPOINT-FIX-1 (G7, G4): every new visible text of the "payment received" notices, in one place.
 * Owner-approved wording (2026-12-10), used exactly as written; nothing else is added.
 * Used by lib/email-templates.ts (the two e-mails) and lib/payment-paid-notices.ts (seller notification and push).
 */
import { VENDOR_NOTIFICATION_TITLES } from "@/lib/vendor-notifications";

/** EPOINT-HARDEN-1 (G7): the two proof lines, shared by the customer e-mail and the order page (next to "Ödənilib"). */
export const paidDateLine = (date: string) => `Ödəniş tarixi: ${date}`;
export const paidTransactionLine = (transaction: string) => `Epoint əməliyyat nömrəsi: ${transaction}`;

export const PAYMENT_PAID_TEXT = {
  /** Customer e-mail (template CUSTOMER_PAYMENT_RECEIVED). */
  customerSubject: "Ödənişiniz qəbul edildi",
  customerLines: (input: { orderRef: string; storeName: string; amount: string; date: string; transaction: string }) => [
    `Sifariş #${input.orderRef} — ${input.storeName}.`,
    `Ödənilən məbləğ: ${input.amount}`,
    paidDateLine(input.date),
    paidTransactionLine(input.transaction),
    "Çatdırılma haqqı bu ödənişə daxil deyil.",
  ],
  /** Seller e-mail subject (template SELLER_ORDER_PAID), in-app notification title and push title. */
  sellerTitle: VENDOR_NOTIFICATION_TITLES.orderPaid,
  /** Seller e-mail line, in-app notification body and push body. */
  sellerBody: (storeName: string, orderRef: string) => `${storeName}: sifariş №${orderRef} üçün ödəniş daxil oldu. Sifarişi hazırlaya bilərsiniz.`,
} as const;
