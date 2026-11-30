/**
 * Epoint split payments: the EXPECTED split of one store order's payment (pure functions only).
 *
 * One store order = one Epoint transaction, split between exactly one seller and the platform. This module only
 * computes the amounts we expect; nothing here talks to Epoint, the database or the clock. Epoint computes and reports
 * the real fee; those ACTUAL values are recorded separately in a later release and compared with these.
 *
 * GOODS ONLY (owner rule, 2026-11-30, EPOINT-B1): the Epoint payment of a store order is its goods subtotal. Delivery
 * is never part of the payment (the customer pays the courier directly, or the store covers it above its free-delivery
 * limit), so delivery is not an input of this module at all.
 *
 * Money is integer qəpik (1 AZN = 100 qəpik) in BigInt. Rates are integer ten-thousandths ("0.1000" = 1000) and
 * fee rates integer basis points (300 = 3%). There is no floating point anywhere in this file.
 *
 * Inputs (each a string, or an object whose toString() gives one, e.g. Prisma.Decimal):
 *   S  subtotal       goods after discounts, StoreOrder.subtotal
 *   r  commission     StoreOrder.commissionRateSnapshot, 0 <= r <= 1, at most 4 decimals
 *   M  max amount     largest allowed payment, e.g. Epoint's per-transaction limit
 * JavaScript numbers are refused (INVALID_AMOUNT / INVALID_RATE): a float may already be inexact, so it is never
 * guessed or coerced. Amounts: /^\d+(\.\d{1,2})?$/ with at most 10 integer digits (Decimal(12,2)).
 *
 * Formulas (roundHalfUp = round half up to the qəpik; one rounding function, roundHalfUpDivide, used everywhere):
 *   P            = S                                     payable, one Epoint transaction (goods only)
 *   C            = roundHalfUp(S × r)                    platform commission
 *   platformAmount = C
 *   sellerAmount = S − C                                 remainder, never rounded separately (Epoint split_amount)
 *   feeTotal     = roundHalfUp(P × feeTotalBps / 10000)
 *   feeSeller    = roundHalfUp(P × feeSellerBps / 10000)
 *   feePlatform  = feeTotal − feeSeller                  remainder
 *   sellerNet    = sellerAmount − feeSeller
 *   platformNet  = C − feePlatform
 * So sellerAmount + platformAmount = P, feeSeller + feePlatform = feeTotal and sellerNet + platformNet + feeTotal = P,
 * exactly, for every accepted input.
 *
 * ASSUMPTION (not yet confirmed by Epoint in writing): the fee base is the payable total P, and the fee is 3% split
 * 1.5% seller / 1.5% platform. Both rates are options (feeTotalBps, feeSellerBps) so they can change without code
 * changes to the formulas. The fee values are an ESTIMATE only; nothing is charged or stored from them.
 *
 * Refusals are returned, never thrown, in this order:
 *   INVALID_AMOUNT            S or M malformed
 *   NO_COMMISSION_RATE        r is null or undefined (no store rule and no default setting)
 *   INVALID_RATE              r malformed or above 1
 *   INVALID_FEE_RATE          fee options not integers with 0 <= feeSellerBps <= feeTotalBps <= 10000
 *   ZERO_PAYABLE              P = 0
 *   OVER_LIMIT                P > M (P = M is allowed)
 *   PLATFORM_SHARE_TOO_SMALL  C = 0 (nothing to split to the platform) or platformNet < 0 (owner decision 2026-11-17)
 *   SELLER_SHARE_NON_POSITIVE sellerAmount <= 0 or sellerNet < 0
 */

export type MoneyInput = string | { toString(): string };

export type SplitRefusalCode =
  | "INVALID_AMOUNT"
  | "NO_COMMISSION_RATE"
  | "INVALID_RATE"
  | "INVALID_FEE_RATE"
  | "ZERO_PAYABLE"
  | "OVER_LIMIT"
  | "PLATFORM_SHARE_TOO_SMALL"
  | "SELLER_SHARE_NON_POSITIVE";

export type SplitCents = {
  subtotal: bigint;
  payable: bigint;
  maxAmount: bigint;
  platformAmount: bigint;
  sellerAmount: bigint;
  feeTotal: bigint;
  feeSeller: bigint;
  feePlatform: bigint;
  sellerNet: bigint;
  platformNet: bigint;
};

export type SplitSuccess = {
  ok: true;
  /** Every money field: non-negative, exactly two decimals, e.g. "97.59". */
  subtotal: string;
  payable: string;
  platformAmount: string;
  sellerAmount: string;
  feeTotal: string;
  feeSeller: string;
  feePlatform: string;
  sellerNet: string;
  platformNet: string;
  /** The commission rate as integer ten-thousandths ("0.1000" -> 1000n), for snapshots. */
  commissionRateE4: bigint;
  feeTotalBps: bigint;
  feeSellerBps: bigint;
  cents: SplitCents;
};

export type SplitRefusal = {
  ok: false;
  code: SplitRefusalCode;
  /** Present once P is known (from ZERO_PAYABLE on), so the UI can show the store total. */
  payable?: string;
};

export type SplitResult = SplitSuccess | SplitRefusal;

export type SplitInput = {
  subtotal: MoneyInput;
  commissionRate: MoneyInput | null | undefined;
  maxAmount: MoneyInput;
};

export type FeeOptions = {
  /** Total Epoint fee in basis points (default 300 = 3%). Integer number or bigint. */
  feeTotalBps?: number | bigint;
  /** Seller's part of the fee in basis points (default 150 = 1.5%). The platform's part is the remainder. */
  feeSellerBps?: number | bigint;
};

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const HUNDRED = BigInt(100);
const TEN_THOUSAND = BigInt(10000);
const DEFAULT_FEE_TOTAL_BPS = BigInt(300);
const DEFAULT_FEE_SELLER_BPS = BigInt(150);

const AMOUNT_PATTERN = /^(\d{1,10})(?:\.(\d{1,2}))?$/;
const RATE_PATTERN = /^([01])(?:\.(\d{1,4}))?$/;

/** The text of a string, or of an object's own toString() (e.g. Prisma.Decimal). Anything else (numbers too) -> null. */
function inputText(value: unknown): string | null {
  if (typeof value === "string") return value;
  // Arrays are refused: ["5"].toString() is "5" and would otherwise pass as an amount.
  if (typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as { toString?: unknown }).toString === "function") {
    const text = (value as { toString(): unknown }).toString();
    return typeof text === "string" ? text : null;
  }
  return null;
}

/**
 * Round half up of numerator / denominator, both non-negative, denominator positive. Integer division only:
 * floor((2n + d) / 2d) rounds exact halves up. The single rounding function of this module.
 */
export function roundHalfUpDivide(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= ZERO || numerator < ZERO) throw new RangeError("roundHalfUpDivide needs numerator >= 0 and denominator > 0");
  return (numerator * TWO + denominator) / (denominator * TWO);
}

/** Strict: "12", "12.5", "12.50" -> 1250n. Anything else (sign, exponent, comma, spaces, 3 decimals, numbers) -> null. */
export function parseAmountToQepik(value: unknown): bigint | null {
  const text = inputText(value);
  if (text === null) return null;
  const match = AMOUNT_PATTERN.exec(text);
  if (!match) return null;
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return BigInt(match[1]) * HUNDRED + BigInt(fraction);
}

/** Strict rate: "0.1000", "0.1", "1", "1.0" -> ten-thousandths (1000n, 1000n, 10000n, 10000n). Above 1 or malformed -> null. */
export function parseRateToE4(value: unknown): bigint | null {
  const text = inputText(value);
  if (text === null) return null;
  const match = RATE_PATTERN.exec(text);
  if (!match) return null;
  const rate = BigInt(match[1]) * TEN_THOUSAND + BigInt((match[2] ?? "").padEnd(4, "0"));
  return rate > TEN_THOUSAND ? null : rate;
}

/** 9759n -> "97.59", 5n -> "0.05", -5n -> "-0.05". Exactly two decimals. */
export function formatQepik(cents: bigint): string {
  const negative = cents < ZERO;
  const absolute = negative ? -cents : cents;
  const whole = absolute / HUNDRED;
  const fraction = (absolute % HUNDRED).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}

function basisPoints(value: number | bigint | undefined, fallback: bigint): bigint | null {
  if (value === undefined) return fallback;
  if (typeof value === "bigint") return value;
  if (typeof value !== "number") return null;
  // BigInt() of a non-integer number (1.5, NaN, Infinity) throws; an integer number converts exactly.
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

export type PayableLimitResult =
  | { ok: true; payable: string; cents: bigint }
  | { ok: false; code: "INVALID_AMOUNT" | "ZERO_PAYABLE" | "OVER_LIMIT"; payable?: string };

/** Cart and checkout check for one store group: P = S (goods only) must be positive and at most M (P = M is allowed). */
export function checkStorePayableLimit(subtotal: MoneyInput, maxAmount: MoneyInput): PayableLimitResult {
  const s = parseAmountToQepik(subtotal);
  const max = parseAmountToQepik(maxAmount);
  if (s === null || max === null) return { ok: false, code: "INVALID_AMOUNT" };
  const payable = s;
  if (payable === ZERO) return { ok: false, code: "ZERO_PAYABLE", payable: formatQepik(payable) };
  if (payable > max) return { ok: false, code: "OVER_LIMIT", payable: formatQepik(payable) };
  return { ok: true, payable: formatQepik(payable), cents: payable };
}

/** The expected split of one store order's payment. See the header for every formula and refusal. */
export function computeStoreSplit(input: SplitInput, options: FeeOptions = {}): SplitResult {
  const s = parseAmountToQepik(input.subtotal);
  const max = parseAmountToQepik(input.maxAmount);
  if (s === null || max === null) return { ok: false, code: "INVALID_AMOUNT" };
  if (input.commissionRate === null || input.commissionRate === undefined) return { ok: false, code: "NO_COMMISSION_RATE" };
  const rate = parseRateToE4(input.commissionRate);
  if (rate === null) return { ok: false, code: "INVALID_RATE" };
  const feeTotalBps = basisPoints(options.feeTotalBps, DEFAULT_FEE_TOTAL_BPS);
  const feeSellerBps = basisPoints(options.feeSellerBps, DEFAULT_FEE_SELLER_BPS);
  if (feeTotalBps === null || feeSellerBps === null || feeSellerBps < ZERO || feeSellerBps > feeTotalBps || feeTotalBps > TEN_THOUSAND) {
    return { ok: false, code: "INVALID_FEE_RATE" };
  }

  const payable = s;
  if (payable === ZERO) return { ok: false, code: "ZERO_PAYABLE", payable: formatQepik(payable) };
  if (payable > max) return { ok: false, code: "OVER_LIMIT", payable: formatQepik(payable) };

  const platformAmount = roundHalfUpDivide(s * rate, TEN_THOUSAND);
  const sellerAmount = payable - platformAmount;
  const feeTotal = roundHalfUpDivide(payable * feeTotalBps, TEN_THOUSAND);
  const feeSeller = roundHalfUpDivide(payable * feeSellerBps, TEN_THOUSAND);
  const feePlatform = feeTotal - feeSeller;
  const sellerNet = sellerAmount - feeSeller;
  const platformNet = platformAmount - feePlatform;

  if (platformAmount === ZERO || platformNet < ZERO) return { ok: false, code: "PLATFORM_SHARE_TOO_SMALL", payable: formatQepik(payable) };
  if (sellerAmount < ONE || sellerNet < ZERO) return { ok: false, code: "SELLER_SHARE_NON_POSITIVE", payable: formatQepik(payable) };

  const cents: SplitCents = { subtotal: s, payable, maxAmount: max, platformAmount, sellerAmount, feeTotal, feeSeller, feePlatform, sellerNet, platformNet };
  return {
    ok: true,
    subtotal: formatQepik(s),
    payable: formatQepik(payable),
    platformAmount: formatQepik(platformAmount),
    sellerAmount: formatQepik(sellerAmount),
    feeTotal: formatQepik(feeTotal),
    feeSeller: formatQepik(feeSeller),
    feePlatform: formatQepik(feePlatform),
    sellerNet: formatQepik(sellerNet),
    platformNet: formatQepik(platformNet),
    commissionRateE4: rate,
    feeTotalBps,
    feeSellerBps,
    cents,
  };
}
