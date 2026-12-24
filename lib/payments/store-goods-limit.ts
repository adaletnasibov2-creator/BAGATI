/**
 * EPOINT-B3 (E): the per-store goods limit of the cart and the checkout.
 *
 * Epoint takes at most EPOINT_MAX_PAYMENT_AZN (1500.00 AZN since EPOINT-LIMIT-1500; 500.00 before) per payment, and one store order is one payment of that store's GOODS (delivery is
 * never part of it). So ONLY while Epoint is enabled (EPOINT_PAYMENTS_ENABLED=1 and a complete configuration), a store
 * group whose goods are above the limit is refused by POST /api/orders with the code below, and the cart and the
 * checkout page show the one owner-approved message at that store group. While Epoint is off nothing here is active:
 * no limit, no code, no text.
 *
 * Pure and browser-safe: no database, no environment, no server imports. The caller says whether Epoint is enabled.
 * Money is compared in whole qəpik (lib/payments/split-math.ts); exactly the limit is allowed.
 */
import { checkStorePayableLimit, parseAmountToQepik, type MoneyInput } from "@/lib/payments/split-math";
import { EPOINT_MAX_PAYMENT_AZN } from "@/lib/payments/store-order-payments";
import { PRICE_SYMBOL } from "@/lib/price";

/** The stable refusal code of POST /api/orders. */
export const STORE_GOODS_LIMIT_CODE = "STORE_ORDER_OVER_LIMIT";

/** The limit to apply right now: EPOINT_MAX_PAYMENT_AZN (1500.00 today) while Epoint is enabled, null (no limit at all) while it is off. */
export function activeStoreGoodsLimit(epointEnabled: boolean): string | null {
  return epointEnabled ? EPOINT_MAX_PAYMENT_AZN : null;
}

/** True only when a limit is active and the goods of one store group are above it. Unreadable amounts are not "over". */
export function isOverStoreGoodsLimit(goods: MoneyInput, limit: string | null | undefined): boolean {
  if (!limit) return false;
  const result = checkStorePayableLimit(goods, limit);
  return !result.ok && result.code === "OVER_LIMIT";
}

/** Same, for the cart page, which keeps money in whole cents. */
export function isOverStoreGoodsLimitCents(goodsCents: number, limit: string | null | undefined): boolean {
  if (!limit) return false;
  const max = parseAmountToQepik(limit);
  return max !== null && Number.isSafeInteger(goodsCents) && BigInt(goodsCents) > max;
}

/** 1500.00 -> 1500, 499.50 -> 499.50: the number as the approved sentence writes it. */
export function storeGoodsLimitNumber(limit: string): string {
  return limit.endsWith(".00") ? limit.slice(0, -3) : limit;
}

/** The owner-approved sentence (2026-12-01); the number comes from the limit, nothing else may be added. */
export function storeGoodsLimitMessage(limit: string = EPOINT_MAX_PAYMENT_AZN): string {
  return `Bir mağazadan sifarişin məbləği ${storeGoodsLimitNumber(limit)} ${PRICE_SYMBOL}-dən çox ola bilməz. Məhsulların sayını azaldın.`;
}
