/**
 * DELIVERY-OUT-OF-PAYMENT-1: every visible word about delivery money, in one place (owner-approved, 2026-12-15).
 *
 * OWNER RULE: the customer pays the platform ONLY the price of the goods. There is no fixed delivery fee: the courier
 * charges his own tariff and the customer pays the courier at delivery. Neither the site nor the store knows an amount,
 * so no delivery amount is ever shown, added or stored. Store.deliveryFee is an unused column (kept, no schema change).
 * Store.freeDeliveryThreshold is INFORMATION: "free delivery from this amount of goods"; 0 = no free delivery.
 * Pure and browser-safe. scripts/delivery-out-1.test.ts pins the texts and the rules.
 */
import { priceAmount } from "@/lib/price";

export const DELIVERY_TEXT = {
  /** T1: store page, product page, cart, checkout, order page and the customer's "order received" e-mail. */
  notice: "Çatdırılma ödənişə daxil deyil. Mağaza sizinlə əlaqə saxlayacaq. Çatdırılma haqqı varsa, onu çatdırılma zamanı kuryerə ödəyirsiniz.",
  /** T2: the store's free-delivery limit. */
  rule: (limit: string) => `${limit} ₼ və yuxarı sifarişdə çatdırılma pulsuzdur`,
  /** T4: checkout step 3. */
  stepKicker: "3-cü addım · Çatdırılma",
  stepHeading: "Mağaza ilə razılaşdırılır",
  /** T6: the delivery row of the cart and checkout summary. */
  summaryLabel: "Çatdırılma",
  summaryValue: "Daxil deyil",
  /** C1: checkout, the highlighted line of a store whose goods are below its free-delivery limit. */
  confirmLine: (goods: string, limit: string) => `Məhsullarınız: ${goods} ₼. Pulsuz çatdırılma: ${limit} ₼ və yuxarı. Çatdırılma haqqı onlayn ödənişə daxil deyil, onu çatdırılma zamanı kuryerə ödəyəcəksiniz.`,
  /** C2: its required tick box. */
  confirmLabel: "Başa düşdüm, çatdırılma haqqını kuryerə ödəyəcəyəm",
  /** C3: under the disabled order button, and the server's answer when a needed confirmation is missing. */
  confirmRequired: "Çatdırılma şərtini oxuyub təsdiqləyin.",
  /** C4 / C5: the stored confirmation on the customer's and on the seller's / admin's order page. */
  confirmedCustomer: "Çatdırılma haqqını kuryerə ödəyəcəyinizi təsdiqləmisiniz.",
  confirmedSeller: "Müştəri çatdırılma haqqını kuryerə ödəyəcəyini təsdiqləyib.",
  /** C6: admin audit log label. */
  auditLabel: "Çatdırılma şərti təsdiqləndi",
  /** S1-S3: seller and admin store form. */
  fieldsHeading: "ÇATDIRILMA ŞƏRTLƏRİ",
  fieldsHint: "Alıcılar bu həddi yalnız məlumat kimi görür, sifarişin məbləği dəyişmir. Həddən aşağı sifarişdə müştəri çatdırılma haqqını kuryerə ödəyir.",
  fieldsZeroHint: "Pulsuz çatdırılma yoxdursa, 0 yazın.",
  /** S4: seller order page and the seller's "new order" e-mail. */
  sellerNotice: "Çatdırılma bu məbləğə daxil deyil. Çatdırılma üçün müştəri ilə əlaqə saxlayın.",
} as const;

/** Owner decision: a new store promises no free delivery until it writes a limit itself (the column default is 30.00). */
export const NEW_STORE_FREE_DELIVERY_LIMIT = 0;

/** "50.00" for a limit above 0, else null (0, missing, negative or unreadable = the store promises nothing). */
export function freeDeliveryLimit(freeDeliveryThreshold: unknown): string | null {
  const limit = priceAmount(freeDeliveryThreshold);
  return limit !== null && Number(limit) > 0 ? limit : null;
}

/** The store's free-delivery rule as one line of text (T2), or null when it has none. */
export function deliveryRuleLine(freeDeliveryThreshold: unknown): string | null {
  const limit = freeDeliveryLimit(freeDeliveryThreshold);
  return limit === null ? null : DELIVERY_TEXT.rule(limit);
}

/** True when the customer must confirm: the store has a limit above 0 and its goods are BELOW it (equal = free). */
export function needsDeliveryConfirmation(goods: unknown, freeDeliveryThreshold: unknown): boolean {
  const limit = freeDeliveryLimit(freeDeliveryThreshold), total = priceAmount(goods);
  return limit !== null && total !== null && Math.round(Number(total) * 100) < Math.round(Number(limit) * 100);
}

/** True only for an order written before DELIVERY-OUT-OF-PAYMENT-1 that carries a fee; its stored amounts stay as they are. */
export function hasStoredDeliveryFee(deliveryFee: unknown): boolean {
  const fee = Number(deliveryFee ?? 0);
  return Number.isFinite(fee) && fee > 0;
}
