/**
 * EPOINT-LIMIT-1500 (owner, 2026-12-24): Epoint raised its per-payment limit from 500 AZN to 1500 AZN.
 *
 * The number lives in ONE constant (EPOINT_MAX_PAYMENT_AZN, lib/payments/store-order-payments.ts). This test fails when
 * the limit and a text disagree:
 * - the customer sentence (cart, checkout, POST /api/orders, the "Ödəniş et" refusal) must name exactly that number;
 * - no other source file in app/, components/ or lib/ may write a limit amount of its own (a second "500.00" or
 *   "1500.00", or a sentence such as "N ₼-dən çox ola bilməz" / "hazırda N AZN" with a fixed number);
 * - the legal pages name no amount at all (owner decision 2026-12-24), so a later change is still one line.
 * While Epoint is off there is no limit at all, exactly as before.
 * Pure: no database, no environment, no server imports.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { checkStorePayableLimit, computeStoreSplit } from "../lib/payments/split-math";
import { activeStoreGoodsLimit, isOverStoreGoodsLimit, isOverStoreGoodsLimitCents, storeGoodsLimitMessage, storeGoodsLimitNumber } from "../lib/payments/store-goods-limit";
import { EPOINT_MAX_PAYMENT_AZN } from "../lib/payments/store-order-payments";
import { PRICE_SYMBOL } from "../lib/price";

const ROOT = join(__dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const HOME = "lib/payments/store-order-payments.ts";

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const path = join(dir, name);
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(relative(ROOT, join(ROOT, path)).split(sep).join("/"));
  }
  return out;
}
const SOURCES = ["app", "components", "lib"].flatMap(sourceFiles);

test("the limit is 1500.00 AZN, in one constant; with Epoint off there is still no limit", () => {
  assert.equal(EPOINT_MAX_PAYMENT_AZN, "1500.00");
  assert.equal(activeStoreGoodsLimit(true), EPOINT_MAX_PAYMENT_AZN);
  assert.equal(activeStoreGoodsLimit(false), null);
  assert.equal(isOverStoreGoodsLimit("999999.00", activeStoreGoodsLimit(false)), false, "Epoint off: nothing is over");
  assert.equal(isOverStoreGoodsLimitCents(99_999_900, activeStoreGoodsLimit(false)), false, "Epoint off: nothing is over (cart)");
});

test("the customer sentence names exactly the constant's number", () => {
  const number = storeGoodsLimitNumber(EPOINT_MAX_PAYMENT_AZN);
  assert.equal(number, "1500");
  assert.equal(storeGoodsLimitMessage(), `Bir mağazadan sifarişin məbləği ${number} ${PRICE_SYMBOL}-dən çox ola bilməz. Məhsulların sayını azaldın.`);
  assert.equal(storeGoodsLimitMessage(), storeGoodsLimitMessage(activeStoreGoodsLimit(true) as string), "the cart's copy = the server's copy");
  assert.equal(storeGoodsLimitMessage().match(/\d+/g)?.join(","), number, "no other number in the sentence");
});

test("every check uses the same boundary: the limit itself is allowed, one qəpik more is refused", () => {
  const limit = EPOINT_MAX_PAYMENT_AZN;
  const cents = Math.round(Number(limit) * 100);
  const above = (cents + 1) / 100;
  assert.equal([isOverStoreGoodsLimit(limit, limit), isOverStoreGoodsLimit(above.toFixed(2), limit)].join(), "false,true", "orders API and checkout");
  assert.equal([isOverStoreGoodsLimitCents(cents, limit), isOverStoreGoodsLimitCents(cents + 1, limit)].join(), "false,true", "cart page");
  assert.equal(checkStorePayableLimit(limit, limit).ok, true);
  const atLimit = computeStoreSplit({ subtotal: limit, commissionRate: "0.1000", maxAmount: limit });
  assert.ok(atLimit.ok, "the split at the limit");
  assert.deepEqual([atLimit.payable, atLimit.platformAmount, atLimit.sellerAmount], ["1500.00", "150.00", "1350.00"]);
  const over = computeStoreSplit({ subtotal: above.toFixed(2), commissionRate: "0.1000", maxAmount: limit });
  assert.equal(over.ok ? "ok" : over.code, "OVER_LIMIT");
});

test("no source file holds a limit amount of its own (the texts take the number from the constant)", () => {
  assert.ok(SOURCES.includes(HOME) && SOURCES.length > 100, `scanned ${SOURCES.length} files`);
  const found: string[] = [];
  for (const path of SOURCES) {
    const source = read(path);
    if (path !== HOME && /"1?500\.00"/.test(source)) found.push(`${path}: a second limit constant`);
    if (/\d[\d  ]*\s?(₼|AZN|manat)-?(dən|dan) (çox|artıq)/u.test(source)) found.push(`${path}: a limit sentence with a fixed number`);
    if (/hazırda \d/u.test(source)) found.push(`${path}: "hazırda <number>"`);
  }
  assert.deepEqual(found, []);
  assert.equal(read(HOME).match(/EPOINT_MAX_PAYMENT_AZN = "1500\.00";/g)?.length, 1);
});

test("the payment refusal and the legal pages follow the constant: no amount written in them", () => {
  // "Ödəniş et" OVER_LIMIT shows the same sentence (lib/payments/store-order-pay.ts).
  assert.match(read("lib/payments/store-order-pay.ts"), /if \(code === "OVER_LIMIT"\) return \{ kind: "text", text: storeGoodsLimitMessage\(\) \};/);
  // The start and the order-time split read the constant itself.
  assert.match(read("lib/payments/epoint-split.ts"), /parseAmountToQepik\(EPOINT_MAX_PAYMENT_AZN\)/);
  assert.match(read(HOME), /maxAmount: EPOINT_MAX_PAYMENT_AZN/);
  for (const page of ["app/(customer)/terms/page.tsx", "app/(customer)/seller-terms/page.tsx"]) {
    const source = read(page);
    assert.match(source, /təyin etdiyi (məbləğ )?limit/u, `${page}: the limit bullet is still there`);
    assert.doesNotMatch(source, /\b1?500 AZN/, `${page}: no limit amount`);
  }
});
