/**
 * Money in integer cents, for the browser (CART-DELIVERY): amounts are parsed into whole cents, no floating point.
 * DELIVERY-OUT-OF-PAYMENT-1: the delivery arithmetic of this file is gone; delivery is never part of an amount.
 */
/**
 * "12.5", "12.50", 12.5, "0" -> 1250 / 1250 / 1250 / 0. Amounts are stored as Decimal(12,2), so they have at most
 * two decimals; anything else (empty, negative, 3+ decimals, not a number) returns null.
 */
export function toCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === "number" ? (Number.isFinite(value) ? value.toFixed(2) : "") : value.trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** "AZN"-free 2-decimal text for cents: 1250 -> "12.50". */
export function centsToFixed(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Line total in cents: unit price (2-decimal string from /api/cart) × quantity. Invalid prices count as 0, as before. */
export function lineTotalCents(unitPrice: string | number, quantity: number): number {
  const cents = toCents(unitPrice);
  return cents === null || !Number.isInteger(quantity) || quantity < 0 ? 0 : cents * quantity;
}
