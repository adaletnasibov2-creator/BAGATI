/**
 * Epoint split math (release P1): worked examples, half-up boundaries, the 500 AZN limit, strict input refusals,
 * invariants over a seeded PRNG, an independent digit-string reference implementation and a source scan.
 * Pure and deterministic: no database, no clock, no randomness beyond the fixed-seed LCG below.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  checkStorePayableLimit,
  computeStoreSplit,
  formatQepik,
  parseAmountToQepik,
  parseRateToE4,
  roundHalfUpDivide,
  type SplitResult,
  type SplitSuccess,
} from "../lib/payments/split-math";

const MAX = "500.00";
const MONEY = /^\d+\.\d{2}$/;
const q = (value: number) => BigInt(value);

function split(subtotal: string, deliveryFee: string, commissionRate: string | null, extra: { maxAmount?: string; feeTotalBps?: number; feeSellerBps?: number } = {}): SplitResult {
  return computeStoreSplit({ subtotal, deliveryFee, commissionRate, maxAmount: extra.maxAmount ?? MAX }, { feeTotalBps: extra.feeTotalBps, feeSellerBps: extra.feeSellerBps });
}

function ok(result: SplitResult): SplitSuccess {
  if (!result.ok) assert.fail(`expected ok, got refusal ${result.code}`);
  return result;
}

function refused(result: SplitResult, code: string) {
  assert.equal(result.ok, false, `expected refusal ${code}, got ok`);
  assert.equal((result as { code: string }).code, code);
}

const parts = (r: SplitSuccess) => ({
  payable: r.payable, platformAmount: r.platformAmount, sellerAmount: r.sellerAmount, feeTotal: r.feeTotal,
  feeSeller: r.feeSeller, feePlatform: r.feePlatform, sellerNet: r.sellerNet, platformNet: r.platformNet,
});

// ---- Worked examples (audit section 3) ---------------------------------------------------------------------------

test("worked example 1: S 103.99, D 4.00, rate 10%", () => {
  const r = ok(split("103.99", "4.00", "0.1000"));
  assert.deepEqual(parts(r), {
    payable: "107.99", platformAmount: "10.40", sellerAmount: "97.59", feeTotal: "3.24",
    feeSeller: "1.62", feePlatform: "1.62", sellerNet: "95.97", platformNet: "8.78",
  });
  assert.equal(r.cents.payable, q(10799));
  assert.equal(r.commissionRateE4, q(1000));
  assert.equal(r.feeTotalBps, q(300));
  assert.equal(r.feeSellerBps, q(150));
});

test("worked example 2 (rounding): S 30.00, D 3.33, rate 10%", () => {
  const r = ok(split("30.00", "3.33", "0.1000"));
  assert.deepEqual(parts(r), {
    payable: "33.33", platformAmount: "3.00", sellerAmount: "30.33", feeTotal: "1.00",
    feeSeller: "0.50", feePlatform: "0.50", sellerNet: "29.83", platformNet: "2.50",
  });
});

// ---- Rounding ----------------------------------------------------------------------------------------------------

test("roundHalfUpDivide: exact halves go up, everything else to the nearest; refuses negatives and zero divisors", () => {
  assert.equal(roundHalfUpDivide(q(5), q(10)), q(1)); // 0.5 -> 1
  assert.equal(roundHalfUpDivide(q(4), q(10)), q(0)); // 0.4 -> 0
  assert.equal(roundHalfUpDivide(q(6), q(10)), q(1));
  assert.equal(roundHalfUpDivide(q(15), q(10)), q(2)); // 1.5 -> 2
  assert.equal(roundHalfUpDivide(q(25), q(10)), q(3)); // 2.5 -> 3 (half up, not banker's)
  assert.equal(roundHalfUpDivide(q(0), q(7)), q(0));
  assert.equal(roundHalfUpDivide(q(20), q(10)), q(2));
  assert.throws(() => roundHalfUpDivide(q(-1), q(10)), RangeError);
  assert.throws(() => roundHalfUpDivide(q(1), q(0)), RangeError);
});

test("commission half-up boundary: S 0.05 at 10% = 0.005 -> 0.01; 0.04 -> 0.00 (refused); 0.06 -> 0.01", () => {
  const exact = ok(split("0.05", "0", "0.1000"));
  assert.equal(exact.platformAmount, "0.01");
  assert.equal(exact.sellerAmount, "0.04");
  refused(split("0.04", "0", "0.1000"), "PLATFORM_SHARE_TOO_SMALL"); // C rounds to 0.00
  assert.equal(ok(split("0.06", "0", "0.1000")).platformAmount, "0.01");
  // Same boundary through the 4th rate decimal: 10.00 × 0.0005 = 0.005 -> 0.01; × 0.0004 = 0.004 -> 0.00.
  assert.equal(computeStoreSplit({ subtotal: "10.00", deliveryFee: "0", commissionRate: "0.0005", maxAmount: MAX }, { feeTotalBps: 0, feeSellerBps: 0 }).ok, true);
  const half = ok(computeStoreSplit({ subtotal: "10.00", deliveryFee: "0", commissionRate: "0.0005", maxAmount: MAX }, { feeTotalBps: 0, feeSellerBps: 0 }));
  assert.equal(half.platformAmount, "0.01");
  refused(computeStoreSplit({ subtotal: "10.00", deliveryFee: "0", commissionRate: "0.0004", maxAmount: MAX }, { feeTotalBps: 0, feeSellerBps: 0 }), "PLATFORM_SHARE_TOO_SMALL");
  // 1.25 × 10% = 0.125 -> 0.13; 1.24 -> 0.124 -> 0.12; 1.26 -> 0.126 -> 0.13.
  assert.equal(ok(split("1.25", "0", "0.1000")).platformAmount, "0.13");
  assert.equal(ok(split("1.24", "0", "0.1000")).platformAmount, "0.12");
  assert.equal(ok(split("1.26", "0", "0.1000")).platformAmount, "0.13");
});

test("fee half-up boundary: P 1.00 × 1.5% = 0.015 -> 0.02 seller, 0.01 platform; 0.99 -> 0.01; 1.01 -> 0.02", () => {
  const exact = ok(split("1.00", "0", "0.5000"));
  assert.equal(exact.feeTotal, "0.03");
  assert.equal(exact.feeSeller, "0.02");
  assert.equal(exact.feePlatform, "0.01");
  const below = ok(split("0.99", "0", "0.5000"));
  assert.equal(below.feeSeller, "0.01"); // 0.01485
  assert.equal(below.feeTotal, "0.03"); // 0.0297
  assert.equal(below.feePlatform, "0.02");
  const above = ok(split("1.01", "0", "0.5000"));
  assert.equal(above.feeSeller, "0.02"); // 0.01515
  assert.equal(above.feeTotal, "0.03"); // 0.0303
  // feeTotal boundary: P 0.50 × 3% = 0.015 -> 0.02.
  assert.equal(ok(split("0.50", "0", "0.5000")).feeTotal, "0.02");
});

// ---- Limit -------------------------------------------------------------------------------------------------------

test("limit on P: 499.99 and 500.00 allowed, 500.01 OVER_LIMIT; 497.00 + 4.00 delivery OVER_LIMIT", () => {
  assert.equal(ok(split("499.99", "0", "0.1000")).payable, "499.99");
  assert.equal(ok(split("500.00", "0", "0.1000")).payable, "500.00");
  assert.equal(ok(split("496.00", "4.00", "0.1000")).payable, "500.00");
  refused(split("500.01", "0", "0.1000"), "OVER_LIMIT");
  const over = split("497.00", "4.00", "0.1000");
  refused(over, "OVER_LIMIT");
  assert.equal((over as { payable?: string }).payable, "501.00", "the refusal carries P for the UI");
});

test("checkStorePayableLimit: same boundaries, zero and malformed input", () => {
  assert.deepEqual(checkStorePayableLimit("499.99", "0", MAX), { ok: true, payable: "499.99", cents: q(49999) });
  assert.deepEqual(checkStorePayableLimit("496.00", "4.00", MAX), { ok: true, payable: "500.00", cents: q(50000) });
  assert.deepEqual(checkStorePayableLimit("497.00", "4.00", MAX), { ok: false, code: "OVER_LIMIT", payable: "501.00" });
  assert.deepEqual(checkStorePayableLimit("500.01", "0", MAX), { ok: false, code: "OVER_LIMIT", payable: "500.01" });
  assert.deepEqual(checkStorePayableLimit("0", "0.00", MAX), { ok: false, code: "ZERO_PAYABLE", payable: "0.00" });
  assert.deepEqual(checkStorePayableLimit("1e3", "0", MAX), { ok: false, code: "INVALID_AMOUNT" });
  assert.deepEqual(checkStorePayableLimit("10", "0", "abc"), { ok: false, code: "INVALID_AMOUNT" });
  assert.deepEqual(checkStorePayableLimit(new Prisma.Decimal("250.5"), new Prisma.Decimal("4.00"), new Prisma.Decimal("500.00")), { ok: true, payable: "254.50", cents: q(25450) });
});

// ---- Refusals ----------------------------------------------------------------------------------------------------

test("refusals: no rate, zero rate, tiny rate, rate above 1, zero payable, seller share", () => {
  refused(split("10.00", "0", null), "NO_COMMISSION_RATE");
  refused(computeStoreSplit({ subtotal: "10.00", deliveryFee: "0", commissionRate: undefined, maxAmount: MAX }), "NO_COMMISSION_RATE");
  refused(split("10.00", "0", "0"), "PLATFORM_SHARE_TOO_SMALL"); // C = 0: nothing for the platform
  refused(split("10.00", "0", "0.0000"), "PLATFORM_SHARE_TOO_SMALL");
  refused(split("50.00", "0", "0.0001"), "PLATFORM_SHARE_TOO_SMALL"); // C 0.01, feePlatform 0.75 -> platformNet −0.74
  refused(split("1.00", "0", "0.0001"), "PLATFORM_SHARE_TOO_SMALL"); // C rounds to 0.00
  refused(split("10.00", "0", "1.0001"), "INVALID_RATE");
  refused(split("10.00", "0", "1.5"), "INVALID_RATE");
  refused(split("10.00", "0", "2"), "INVALID_RATE");
  refused(split("0", "0", "0.1000"), "ZERO_PAYABLE");
  refused(split("0.00", "0.00", "0.1000"), "ZERO_PAYABLE");
  refused(split("10.00", "0", "1"), "SELLER_SHARE_NON_POSITIVE"); // rate 100%, no delivery: sellerAmount 0.00
  refused(split("10.00", "0.10", "1.0000"), "SELLER_SHARE_NON_POSITIVE"); // sellerAmount 0.10, feeSeller 0.15
  const full = ok(split("10.00", "1.00", "1")); // rate 100% is valid input; the seller keeps the delivery fee
  assert.deepEqual([full.sellerAmount, full.feeSeller, full.sellerNet], ["1.00", "0.17", "0.83"]);
  // Smallest payable: 0.01 at 100% gives sellerAmount 0.00; at 0.01% gives C 0.00.
  refused(split("0.01", "0", "1"), "SELLER_SHARE_NON_POSITIVE");
  refused(split("0.01", "0", "0.0001"), "PLATFORM_SHARE_TOO_SMALL");
});

test("malformed amounts are refused, never coerced", () => {
  for (const bad of ["1e3", "-1", "1,5", " 5", "5 ", "", "abc", "10.999", "+5", ".5", "5.", "0x10", "NaN", "Infinity", "1_000", "١٢", "12345678901.00"]) {
    refused(split(bad, "0", "0.1000"), "INVALID_AMOUNT");
    refused(split("10.00", bad, "0.1000"), "INVALID_AMOUNT");
    refused(split("10.00", "0", "0.1000", { maxAmount: bad }), "INVALID_AMOUNT");
    assert.equal(parseAmountToQepik(bad), null, bad);
  }
  for (const bad of ["-0.1", "0.10000", "1e-1", "0,1", " 0.1", "", ".1", "abc", "01.0", "10"]) {
    refused(split("10.00", "0", bad), "INVALID_RATE");
    assert.equal(parseRateToE4(bad), null, bad);
  }
});

test("numbers are refused (a float may already be inexact); Decimal-like objects are read through toString()", () => {
  const asAny = (value: unknown) => value as string;
  refused(computeStoreSplit({ subtotal: asAny(10.5), deliveryFee: "0", commissionRate: "0.1000", maxAmount: MAX }), "INVALID_AMOUNT");
  refused(computeStoreSplit({ subtotal: asAny(10), deliveryFee: "0", commissionRate: "0.1000", maxAmount: MAX }), "INVALID_AMOUNT");
  refused(computeStoreSplit({ subtotal: "10.00", deliveryFee: asAny(0), commissionRate: "0.1000", maxAmount: MAX }), "INVALID_AMOUNT");
  refused(computeStoreSplit({ subtotal: "10.00", deliveryFee: "0", commissionRate: asAny(0.1), maxAmount: MAX }), "INVALID_RATE");
  refused(computeStoreSplit({ subtotal: asAny(q(1000)), deliveryFee: "0", commissionRate: "0.1000", maxAmount: MAX }), "INVALID_AMOUNT");
  refused(computeStoreSplit({ subtotal: asAny(["10.00"]), deliveryFee: "0", commissionRate: "0.1000", maxAmount: MAX }), "INVALID_AMOUNT");
  refused(computeStoreSplit({ subtotal: asAny({}), deliveryFee: "0", commissionRate: "0.1000", maxAmount: MAX }), "INVALID_AMOUNT");
  for (const value of [10.5, 0.1, Number.NaN, true, q(5), ["5"], {}, null, undefined]) assert.equal(parseAmountToQepik(value), null, String(value));
  // Prisma.Decimal drops trailing zeros ("4.00" -> "4", "0.1000" -> "0.1"); both forms are accepted.
  const viaDecimal = ok(computeStoreSplit({
    subtotal: new Prisma.Decimal("103.99"), deliveryFee: new Prisma.Decimal("4.00"),
    commissionRate: new Prisma.Decimal("0.1000"), maxAmount: new Prisma.Decimal("500.00"),
  }));
  assert.deepEqual(parts(viaDecimal), parts(ok(split("103.99", "4.00", "0.1000"))));
  // A Decimal whose text is not a plain 2-decimal amount is refused, not rounded.
  refused(computeStoreSplit({ subtotal: new Prisma.Decimal("10.005"), deliveryFee: "0", commissionRate: "0.1", maxAmount: MAX }), "INVALID_AMOUNT");
  refused(computeStoreSplit({ subtotal: new Prisma.Decimal("1e-7"), deliveryFee: "0", commissionRate: "0.1", maxAmount: MAX }), "INVALID_AMOUNT");
  refused(computeStoreSplit({ subtotal: "10.00", deliveryFee: "0", commissionRate: new Prisma.Decimal("0.00001"), maxAmount: MAX }), "INVALID_RATE");
});

test("parse and format helpers", () => {
  assert.equal(parseAmountToQepik("12"), q(1200));
  assert.equal(parseAmountToQepik("12.5"), q(1250));
  assert.equal(parseAmountToQepik("12.05"), q(1205));
  assert.equal(parseAmountToQepik("0.01"), q(1));
  assert.equal(parseAmountToQepik("007.50"), q(750), "leading zeros are harmless digits");
  assert.equal(parseAmountToQepik("9999999999.99"), BigInt("999999999999"), "Decimal(12,2) maximum");
  assert.equal(parseRateToE4("0.1000"), q(1000));
  assert.equal(parseRateToE4("0.1"), q(1000));
  assert.equal(parseRateToE4("1"), q(10000));
  assert.equal(parseRateToE4("1.0000"), q(10000));
  assert.equal(parseRateToE4("0"), q(0));
  assert.equal(parseRateToE4("0.0001"), q(1));
  assert.equal(formatQepik(q(9759)), "97.59");
  assert.equal(formatQepik(q(5)), "0.05");
  assert.equal(formatQepik(q(0)), "0.00");
  assert.equal(formatQepik(q(100)), "1.00");
  assert.equal(formatQepik(q(-5)), "-0.05");
  assert.equal(formatQepik(q(-12345)), "-123.45");
  assert.equal(formatQepik(BigInt("999999999999")), "9999999999.99");
});

test("fee options: custom basis points keep every invariant; invalid options are refused", () => {
  const r = ok(split("103.99", "4.00", "0.1000", { feeTotalBps: 250, feeSellerBps: 125 }));
  assert.deepEqual([r.feeTotal, r.feeSeller, r.feePlatform], ["2.70", "1.35", "1.35"]); // 2.69975, 1.349875
  assert.equal(r.feeTotalBps, q(250));
  const noFee = ok(split("103.99", "4.00", "0.1000", { feeTotalBps: 0, feeSellerBps: 0 }));
  assert.deepEqual([noFee.feeTotal, noFee.sellerNet, noFee.platformNet], ["0.00", "97.59", "10.40"]);
  const allSeller = ok(split("103.99", "4.00", "0.1000", { feeTotalBps: 300, feeSellerBps: 300 }));
  assert.deepEqual([allSeller.feeSeller, allSeller.feePlatform], ["3.24", "0.00"]);
  assert.equal(ok(computeStoreSplit({ subtotal: "103.99", deliveryFee: "4.00", commissionRate: "0.1000", maxAmount: MAX }, { feeTotalBps: q(300), feeSellerBps: q(150) })).feeSeller, "1.62", "bigint options");
  for (const bad of [{ feeTotalBps: 1.5 }, { feeSellerBps: 301 }, { feeTotalBps: 100, feeSellerBps: 150 }, { feeTotalBps: 10001, feeSellerBps: 1 }, { feeSellerBps: -1 }, { feeTotalBps: Number.NaN }, { feeTotalBps: "300" as unknown as number }]) {
    refused(computeStoreSplit({ subtotal: "10.00", deliveryFee: "0", commissionRate: "0.1000", maxAmount: MAX }, bad), "INVALID_FEE_RATE");
  }
  // Seeded check of the invariants with the custom 250/125 split.
  const rand = lcg(0xC0FFEE);
  for (let i = 0; i < 3000; i++) {
    const c = randomCase(rand);
    const result = computeStoreSplit({ subtotal: c.s, deliveryFee: c.d, commissionRate: c.rate, maxAmount: MAX }, { feeTotalBps: 250, feeSellerBps: 125 });
    if (result.ok) checkInvariants(result);
  }
});

// ---- Seeded invariants and an independent reference ------------------------------------------------------------

/** Numerical Recipes LCG, 32-bit, fixed seed: deterministic across runs and machines. */
function lcg(seed: number) {
  let state = seed >>> 0;
  return (bound: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % bound;
  };
}

const qepikText = (value: number) => `${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}`;
const rateText = (e4: number) => `0.${String(e4).padStart(4, "0")}`;

function randomCase(rand: (bound: number) => number) {
  // S 0.01..499.99, D 0.00..50.00, rate 0.0000..0.5000. Some cases deliberately land above 500 (P = S + D).
  const s = 1 + rand(49999);
  const d = rand(5001);
  const e4 = rand(5001);
  return { s: qepikText(s), d: qepikText(d), rate: rateText(e4) };
}

function checkInvariants(r: SplitSuccess) {
  const c = r.cents;
  const zero = q(0);
  assert.equal(c.sellerAmount + c.platformAmount, c.payable, "seller + platform = P");
  assert.equal(c.feeSeller + c.feePlatform, c.feeTotal, "fee halves = fee total");
  assert.equal(c.sellerNet + c.platformNet + c.feeTotal, c.payable, "nets + fee = P");
  assert.equal(c.subtotal + c.deliveryFee, c.payable);
  for (const [name, value] of Object.entries(c)) assert.ok(value >= zero, `${name} >= 0`);
  assert.ok(c.platformAmount > zero, "the platform always gets a share");
  assert.ok(c.sellerAmount > zero);
  assert.ok(c.payable <= c.maxAmount, "never above the limit");
  for (const key of ["subtotal", "deliveryFee", "payable", "platformAmount", "sellerAmount", "feeTotal", "feeSeller", "feePlatform", "sellerNet", "platformNet"] as const) {
    assert.match(r[key], MONEY, key);
    assert.equal(r[key], formatQepik(c[key]), `${key} string matches its cents`);
  }
}

// Independent reference: decimal digit-string arithmetic (schoolbook), no BigInt, rounding by inspecting the first
// dropped digit. Only non-negative values are needed except for the two nets, which are compared by sign separately.
const strip = (digits: string) => digits.replace(/^0+(?=\d)/, "");
function cmpStr(a: string, b: string) {
  a = strip(a); b = strip(b);
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}
function addStr(a: string, b: string) {
  let out = ""; let carry = 0;
  for (let i = a.length - 1, j = b.length - 1; i >= 0 || j >= 0 || carry; i--, j--) {
    const sum = (i >= 0 ? a.charCodeAt(i) - 48 : 0) + (j >= 0 ? b.charCodeAt(j) - 48 : 0) + carry;
    out = String(sum % 10) + out; carry = sum >= 10 ? 1 : 0;
  }
  return strip(out || "0");
}
function subStr(a: string, b: string) { // a >= b
  let out = ""; let borrow = 0;
  for (let i = a.length - 1, j = b.length - 1; i >= 0; i--, j--) {
    let diff = a.charCodeAt(i) - 48 - (j >= 0 ? b.charCodeAt(j) - 48 : 0) - borrow;
    borrow = diff < 0 ? 1 : 0; if (diff < 0) diff += 10;
    out = String(diff) + out;
  }
  return strip(out);
}
function mulStr(a: string, b: string) {
  const result = new Array(a.length + b.length).fill(0);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    const sum = (a.charCodeAt(i) - 48) * (b.charCodeAt(j) - 48) + result[i + j + 1];
    result[i + j + 1] = sum % 10; result[i + j] += Math.floor(sum / 10);
  }
  return strip(result.join(""));
}
/** Divide by 10^k with half-up rounding, by looking at the first dropped digit. */
function roundDropDigits(digits: string, k: number) {
  const padded = digits.padStart(k + 1, "0");
  const kept = padded.slice(0, padded.length - k);
  return padded.charCodeAt(padded.length - k) - 48 >= 5 ? addStr(kept, "1") : strip(kept);
}
const amountDigits = (text: string) => { const [whole, frac = ""] = text.split("."); return strip(whole + frac.padEnd(2, "0")); };
const rateDigits = (text: string) => { const [whole, frac = ""] = text.split("."); return strip(whole + frac.padEnd(4, "0")); };
const digitsText = (digits: string) => { const p = digits.padStart(3, "0"); return `${strip(p.slice(0, -2))}.${p.slice(-2)}`; };

function reference(s: string, d: string, rate: string, max: string, totalBps = "300", sellerBps = "150") {
  const P = addStr(amountDigits(s), amountDigits(d));
  if (cmpStr(P, "0") === 0) return { code: "ZERO_PAYABLE" };
  if (cmpStr(P, amountDigits(max)) > 0) return { code: "OVER_LIMIT" };
  const C = roundDropDigits(mulStr(amountDigits(s), rateDigits(rate)), 4);
  const seller = subStr(P, C);
  const feeTotal = roundDropDigits(mulStr(P, totalBps), 4);
  const feeSeller = roundDropDigits(mulStr(P, sellerBps), 4);
  const feePlatform = subStr(feeTotal, feeSeller);
  if (cmpStr(C, "0") === 0 || cmpStr(C, feePlatform) < 0) return { code: "PLATFORM_SHARE_TOO_SMALL" };
  if (cmpStr(seller, "0") === 0 || cmpStr(seller, feeSeller) < 0) return { code: "SELLER_SHARE_NON_POSITIVE" };
  return {
    code: "OK", payable: digitsText(P), platformAmount: digitsText(C), sellerAmount: digitsText(seller),
    feeTotal: digitsText(feeTotal), feeSeller: digitsText(feeSeller), feePlatform: digitsText(feePlatform),
    sellerNet: digitsText(subStr(seller, feeSeller)), platformNet: digitsText(subStr(C, feePlatform)),
  };
}

test("reference implementation agrees with the worked examples", () => {
  assert.deepEqual(reference("103.99", "4.00", "0.1000", MAX), { code: "OK", ...parts(ok(split("103.99", "4.00", "0.1000"))) });
  assert.deepEqual(reference("30.00", "3.33", "0.1000", MAX), { code: "OK", ...parts(ok(split("30.00", "3.33", "0.1000"))) });
});

test("20 000 seeded cases: invariants hold and every result (ok or refusal) equals the digit-string reference", () => {
  const rand = lcg(20261117);
  const counts: Record<string, number> = {};
  for (let i = 0; i < 20000; i++) {
    const c = randomCase(rand);
    const result = computeStoreSplit({ subtotal: c.s, deliveryFee: c.d, commissionRate: c.rate, maxAmount: MAX });
    const expected = reference(c.s, c.d, c.rate, MAX);
    const code = result.ok ? "OK" : result.code;
    counts[code] = (counts[code] ?? 0) + 1;
    assert.equal(code, expected.code, `case ${i}: ${JSON.stringify(c)}`);
    if (result.ok) {
      checkInvariants(result);
      assert.deepEqual({ code: "OK", ...parts(result) }, expected, `case ${i}: ${JSON.stringify(c)}`);
    }
  }
  // The generator must actually exercise the main branches.
  assert.ok((counts.OK ?? 0) > 10000, JSON.stringify(counts));
  assert.ok((counts.OVER_LIMIT ?? 0) > 100, JSON.stringify(counts));
  assert.ok((counts.PLATFORM_SHARE_TOO_SMALL ?? 0) > 100, JSON.stringify(counts));
});

test("small totals and low rates (dense around the refusal edges) match the reference", () => {
  const rand = lcg(7);
  for (let i = 0; i < 5000; i++) {
    const s = qepikText(1 + rand(2000)); // 0.01 .. 20.00
    const d = qepikText(rand(300));
    const rate = rateText(rand(300)); // 0.0000 .. 0.0299
    const result = computeStoreSplit({ subtotal: s, deliveryFee: d, commissionRate: rate, maxAmount: MAX });
    const expected = reference(s, d, rate, MAX);
    assert.equal(result.ok ? "OK" : result.code, expected.code, JSON.stringify({ s, d, rate }));
    if (result.ok) { checkInvariants(result); assert.deepEqual({ code: "OK", ...parts(result) }, expected); }
  }
});

// ---- Source scan -------------------------------------------------------------------------------------------------

test("source scan: no floating point, no I/O, no clock, no randomness, no Prisma in split-math.ts", () => {
  const source = readFileSync(resolve(__dirname, "../lib/payments/split-math.ts"), "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  for (const forbidden of ["Number(", "Number.", "parseFloat", "parseInt", "Math.", "toFixed", "toPrecision", "Date", "random", "@prisma", "prisma", "import ", "require(", "process."]) {
    assert.ok(!code.includes(forbidden), `split-math.ts must not contain ${forbidden}`);
  }
  assert.doesNotMatch(code, /(?<![\w$.])\d+\.\d+/, "no decimal-point numeric literal");
  assert.doesNotMatch(code, /\d+n\b/, "no BigInt literals (target ES2017); BigInt(...) only");
});
