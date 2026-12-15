/**
 * EPOINT-SPLIT-AMOUNT-FIX-1, hard rules (owner, 2026-12-15). Two live Epoint windows showed amount + split_amount
 * (1.80 + 1.62 = 3.42, 2.20 + 1.98 = 4.18), so now amount = goods minus the seller share. This file holds a fake Epoint
 * that behaves like the live window: it charges the sum. Pure: no database, no network; keys are made at run time.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { epointSplitAmountMode, readEpointConfig, splitUrlIsPlain, type EpointConfig, type EpointSplitAmountMode } from "../lib/payments/epoint-config";
import { createEpointTransport } from "../lib/payments/epoint-protocol";
import { describeEpointReadiness } from "../lib/payments/epoint-readiness";
import { settleSplitResult, splitCallbackAmountMatches, splitRequestAmounts, SPLIT_AUDIT, startSplitPayment, splitStartHttpStatus, type SplitAttemptRecord, type SplitResult, type SplitSettlementPayment, type SplitStartStore, type SplitStartView } from "../lib/payments/epoint-split";
import { parseAmountToQepik } from "../lib/payments/split-math";
import { payRefusalView, STORE_ORDER_PAY_TEXT } from "../lib/payments/store-order-pay";
import { storeOrderPaymentRows } from "../lib/payments/store-order-payments";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const q = (value: string) => parseAmountToQepik(value)!;
const azn = (cents: number) => (cents / 100).toFixed(2);
/** The live settings as the owner described them; EPOINT_SPLIT_REQUEST_URL and the mode are NOT set. */
const LIVE = { NODE_ENV: "production", EPOINT_PAYMENTS_ENABLED: "1", EPOINT_ENVIRONMENT: "production", EPOINT_PUBLIC_KEY: "i000000001", EPOINT_PRIVATE_KEY: randomBytes(24).toString("hex"), EPOINT_CREATE_PAYMENT_URL: "https://epoint.az/api/1/request", EPOINT_STATUS_URL: "https://epoint.az/api/1/get-status", APP_BASE_URL: "https://shopbagati.com" } as const;
const configOf = (extra: Record<string, string> = {}): EpointConfig => readEpointConfig({ ...LIVE, ...extra } as NodeJS.ProcessEnv)!;

type Sent = { url: string; amount: string; split_amount: string; split_user: string; order_id: string };
/** One order with one Payment per store (as order creation writes them) and the start / settlement stores over it. */
function shop(stores: { goods: string; rate: string }[], config: EpointConfig) {
  const rows = storeOrderPaymentRows("order1", stores.map((store, i) => ({ id: `so${i}`, storeId: `s${i}`, subtotal: store.goods, commissionRateSnapshot: store.rate })), new Date(NOW), new Map(stores.map((_, i) => [`s${i}`, `i00000000${i + 2}`])));
  const payments = rows.map((row, i) => ({ ...row, id: `pay${i}`, status: "PENDING" as SplitSettlementPayment["status"], providerReference: null as string | null }));
  const started: SplitAttemptRecord[] = [], audits: { action: string; metadata: Record<string, unknown> }[] = [], sent: Sent[] = [];
  const paymentOf = (id: string) => payments.find((row) => row.id === id)!;
  const start: SplitStartStore = {
    async loadForStart(storeOrderId): Promise<SplitStartView | null> {
      const row = payments.find((payment) => payment.storeOrderId === storeOrderId);
      return row ? { order: { id: "order1", userId: "u1", status: "PENDING" }, storeOrder: { id: storeOrderId, status: "NEW", subtotal: row.amount }, payments: [row] } : null;
    },
    async claim(id, expected, claim) { const row = paymentOf(id); if (row.providerReference !== expected) return false; row.providerReference = claim; return true; },
    async finalize(_claim, attempt) { paymentOf(attempt.paymentId).providerReference = attempt.transaction; started.push(attempt); return true; },
    async release(id, _claim, restore) { paymentOf(id).providerReference = restore; return true; },
  };
  // The fake Epoint: like the live window, the customer is charged amount + split_amount.
  const fetchImpl = (async (url: unknown, init: { body: unknown }) => {
    const fields = JSON.parse(Buffer.from(new URLSearchParams(String(init.body)).get("data")!, "base64").toString("utf8")) as Omit<Sent, "url">;
    sent.push({ ...fields, url: String(url) });
    return new Response(JSON.stringify({ status: "success", redirect_url: "https://bank.example.test/pay", transaction: `te${sent.length}`, trace_id: `trace-${sent.length}` }));
  }) as unknown as typeof fetch;
  const pay = (index: number) => startSplitPayment({ config, store: start, transport: createEpointTransport(fetchImpl), now: () => NOW, random8: () => "0a1b2c3d", log: () => undefined }, "u1", `so${index}`);
  const settle = (index: number, transaction: string, amount: string, change: Partial<SplitResult> = {}) => settleSplitResult({
    withLockedPayment: (id, tx, work) => {
      const row = paymentOf(id);
      return work({ id, orderId: "order1", storeOrderId: row.storeOrderId, status: row.status, amount: row.amount, currency: "AZN", providerReference: row.providerReference, storeOrderStatus: "NEW", orderStatus: "PENDING", sellerAmount: row.sellerAmount, attemptMode: started.find((item) => item.paymentId === id && item.transaction === tx)?.amountMode ?? null }, {
        async setStatus(to, reference) { row.status = to; row.providerReference = reference; },
        async clearReference() { row.providerReference = null; },
        async audit(action, _entity, metadata) { audits.push({ action, metadata }); },
        async hasAudit(action, paymentId, reference) { return audits.some((item) => item.action === action && item.metadata.paymentId === paymentId && item.metadata.transaction === reference); },
      });
    },
  }, { paymentId: `pay${index}`, transaction, providerStatus: "success", amount, currency: "AZN", operationCode: "100", traceId: `cb-${transaction}`, ...change }, () => undefined);
  return { payments, started, audits, sent, pay, settle, window: (index: number) => azn(Number(q(sent[index].amount) + q(sent[index].split_amount))) };
}

// ------------------------------------------------------------------------------------------------ the address

test("URL: unset, empty or set to the split address -> always https://epoint.az/api/1/split-request, never the plain URL", async () => {
  for (const extra of [{}, { EPOINT_SPLIT_REQUEST_URL: "" }, { EPOINT_SPLIT_REQUEST_URL: "  " }, { EPOINT_SPLIT_REQUEST_URL: "https://epoint.az/api/1/split-request" }] as Record<string, string>[]) {
    const world = shop([{ goods: "2.20", rate: "0.1000" }], configOf(extra));
    assert.equal((await world.pay(0)).ok, true);
    assert.deepEqual(world.sent.map((item) => item.url), ["https://epoint.az/api/1/split-request"], JSON.stringify(extra));
  }
});

test("URL guard: the plain URL by mistake refuses the start before anything is claimed or sent; everything else of Epoint stays on", async () => {
  for (const url of ["https://epoint.az/api/1/request", "https://epoint.az/api/1/request/", "https://EPOINT.az/API/1/Request", "https://epoint.az/api/1/request?x=1", "https://other.example.test/api/1/request"]) {
    const config = configOf({ EPOINT_SPLIT_REQUEST_URL: url }), world = shop([{ goods: "2.20", rate: "0.1000" }], config);
    assert.equal(splitUrlIsPlain(config), true, url);
    assert.deepEqual(await world.pay(0), { ok: false, code: "SPLIT_URL_IS_PLAIN" }, url);
    assert.deepEqual([world.sent.length, world.payments[0].providerReference], [0, null], url);
  }
  assert.equal(splitUrlIsPlain(configOf({ EPOINT_CREATE_PAYMENT_URL: "https://pay.example.test/one", EPOINT_SPLIT_REQUEST_URL: "https://pay.example.test/one" })), true, "the same address as the plain variable");
  assert.equal(splitUrlIsPlain(configOf()), false);
  // No new text: the existing "could not start" sentence; 503 like a missing configuration.
  assert.deepEqual(payRefusalView("SPLIT_URL_IS_PLAIN"), { kind: "text", text: STORE_ORDER_PAY_TEXT.notStarted });
  assert.equal(splitStartHttpStatus("SPLIT_URL_IS_PLAIN"), 503);
  assert.deepEqual(describeEpointReadiness({ ...LIVE, EPOINT_SPLIT_REQUEST_URL: "https://epoint.az/api/1/request" } as NodeJS.ProcessEnv).issues, ["SPLIT_URL_IS_PLAIN"]);
});

// ------------------------------------------------------------------------------------------------ the switch

test("switch: unset or unknown = sum, \"total\" = the old way; the readiness answer names a typing mistake", () => {
  for (const value of [undefined, "", " ", "sum", " SUM ", "totl", "0", "1"]) assert.equal(epointSplitAmountMode(value), "sum", String(value));
  for (const value of ["total", " Total ", "TOTAL"]) assert.equal(epointSplitAmountMode(value), "total", value);
  assert.equal(configOf().splitAmountMode, "sum"); assert.equal(configOf({ EPOINT_SPLIT_AMOUNT_MODE: "total" }).splitAmountMode, "total");
  const ready = (mode?: string) => describeEpointReadiness({ ...LIVE, ...(mode === undefined ? {} : { EPOINT_SPLIT_AMOUNT_MODE: mode }) } as NodeJS.ProcessEnv);
  assert.deepEqual([ready().issues, ready("sum").issues, ready("total").issues, ready("totl").issues], [[], [], [], ["SPLIT_AMOUNT_MODE_UNKNOWN"]]);
  assert.deepEqual([ready("totl").splitAmountMode, ready("total").splitAmountMode, ready("totl").configComplete], ["sum", "total", true]);
});

// ------------------------------------------------------------------------------------------------ the amounts

test("HARD RULE: the window (amount + split_amount) is the goods price to the qəpik; the owner's table", async () => {
  for (const [goods, rate, amount, split, before] of [
    ["1.80", "0.1000", "0.18", "1.62", "3.42"], ["2.20", "0.1000", "0.22", "1.98", "4.18"], ["0.05", "0.1000", "0.01", "0.04", "0.09"], ["0.15", "0.1000", "0.02", "0.13", "0.28"],
    ["3.33", "0.1000", "0.33", "3.00", "6.33"], ["10.05", "0.1000", "1.01", "9.04", "19.09"], ["19.99", "0.1500", "3.00", "16.99", "36.98"], ["49.95", "0.0725", "3.62", "46.33", "96.28"],
    ["103.99", "0.1000", "10.40", "93.59", "197.58"], ["500.00", "0.1000", "50.00", "450.00", "950.00"],
  ]) {
    const now = shop([{ goods, rate }], configOf()), old = shop([{ goods, rate }], configOf({ EPOINT_SPLIT_AMOUNT_MODE: "total" }));
    assert.equal((await now.pay(0)).ok, true); assert.equal((await old.pay(0)).ok, true);
    assert.deepEqual([now.sent[0].amount, now.sent[0].split_amount, now.window(0)], [amount, split, goods]);
    assert.deepEqual([old.sent[0].amount, old.sent[0].split_amount, old.window(0)], [goods, split, before], "total mode = exactly what was sent until now");
    // What is stored and shown (admin payments, refunds, order pages, reports) does not depend on the mode.
    assert.deepEqual([now.payments[0].amount, now.payments[0].sellerAmount, now.payments[0].platformAmount], [goods, split, amount]);
    assert.deepEqual(old.payments[0].platformAmount, now.payments[0].platformAmount);
  }
});

test("HARD RULE: every goods price from 0.01 to 60.00 and random ones to 500.00, with 9 commissions: sum exact, parts above 0, seller unchanged", () => {
  let seed = 20261215, sent = 0, refused = 0;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const goods = [...Array.from({ length: 6000 }, (_, i) => i + 1), ...Array.from({ length: 2000 }, () => 1 + Math.floor(next() * 50_000))];
  for (const rate of ["0.1000", "0.0500", "0.0725", "0.1234", "0.1500", "0.2000", "0.3333", "0.5000", "0.9000"]) for (const cents of goods) {
    const [row] = storeOrderPaymentRows("o", [{ id: "so", subtotal: azn(cents), commissionRateSnapshot: rate }], new Date(0));
    if (row.splitRefusal) { refused += 1; continue; }
    const now = splitRequestAmounts("sum", row.amount, row.sellerAmount!);
    assert.equal(q(now.amount) + q(now.splitAmount), BigInt(cents), `${azn(cents)} at ${rate}`);
    assert.ok(q(now.amount) > BigInt(0) && q(now.splitAmount) > BigInt(0));
    assert.deepEqual([now.splitAmount, now.amount], [row.sellerAmount, row.platformAmount], "the parts are the stored split");
    assert.deepEqual(splitRequestAmounts("total", row.amount, row.sellerAmount!), { amount: row.amount, splitAmount: row.sellerAmount });
    sent += 1;
  }
  assert.ok(sent > 60_000 && refused > 0, `${sent} sent, ${refused} too small to split`);
});

test("one-qəpik orders are refused at order time as before; a part of 0 or a share outside the goods is never sent", async () => {
  const world = shop([{ goods: "0.01", rate: "0.1000" }, { goods: "0.04", rate: "0.1000" }], configOf());
  for (const index of [0, 1]) assert.deepEqual(await world.pay(index), { ok: false, code: "PLATFORM_SHARE_TOO_SMALL" });
  assert.equal(world.sent.length, 0);
  for (const mode of ["sum", "total"] as const) for (const [goods, seller] of [["1.00", "1.00"], ["1.00", "1.01"], ["1.00", "0"], ["1.00", "-0.10"], ["x", "0.10"], ["1.001", "0.90"], ["0.00", "0.00"]]) assert.throws(() => splitRequestAmounts(mode, goods, seller), /EPOINT_REQUEST_INVALID/, `${mode} ${goods} ${seller}`);
});

test("two stores: each window shows its own store's goods; paying one never touches the other", async () => {
  const world = shop([{ goods: "3.60", rate: "0.1000" }, { goods: "19.99", rate: "0.1500" }], configOf());
  await world.pay(0); await world.pay(1);
  assert.deepEqual([world.window(0), world.window(1)], ["3.60", "19.99"]);
  assert.deepEqual(world.sent.map((item) => item.split_user), ["i000000002", "i000000003"]);
  assert.deepEqual(await world.settle(1, "te2", "3.00"), { type: "set", status: "PAID", amountMatched: "primary" });
  assert.deepEqual(world.payments.map((row) => row.status), ["PENDING", "PAID"]);
  assert.deepEqual(await world.settle(0, "te1", "19.99"), { type: "reject", code: "AMOUNT" }, "the other store's amount is not this payment's");
  assert.deepEqual(await world.settle(0, "te1", "3.60"), { type: "set", status: "PAID", amountMatched: "full" });
});

// ------------------------------------------------------------------------------------------------ the answer

test("HARD RULE: PAID only for the total or BAGATI's part; the audit row says which one, with the trace id", async () => {
  for (const [reported, matched] of [["2.20", "full"], ["0.22", "primary"]] as const) {
    const world = shop([{ goods: "2.20", rate: "0.1000" }], configOf());
    await world.pay(0);
    assert.deepEqual(await world.settle(0, "te1", reported), { type: "set", status: "PAID", amountMatched: matched });
    assert.deepEqual(world.audits, [{ action: SPLIT_AUDIT.paid, metadata: { paymentId: "pay0", storeOrderId: "so0", transaction: "te1", traceId: "cb-te1", amountMatched: matched, attemptMode: "sum", reportedAmount: reported } }]);
    // A repeat changes nothing and writes nothing.
    assert.deepEqual(await world.settle(0, "te1", reported), { type: "unchanged", status: "PAID" });
    assert.equal(world.audits.length, 1);
  }
});

test("HARD RULE: every other number from 0.00 to 10.00 is refused: not PAID, one review row with our numbers", async () => {
  const payment = { amount: "2.20", sellerAmount: "1.98", attemptMode: "sum" as const };
  for (let cents = 0; cents <= 1000; cents += 1) assert.equal(splitCallbackAmountMatches(payment, azn(cents)), cents === 220 ? "full" : cents === 22 ? "primary" : null, azn(cents));
  for (const junk of ["", "abc", "2.200", " 2.20", "-2.20", "2,20", "1e1"]) assert.equal(splitCallbackAmountMatches(payment, junk), null, junk);
  const world = shop([{ goods: "2.20", rate: "0.1000" }], configOf());
  await world.pay(0);
  for (const wrong of ["1.98", "1.98", "4.18", "2.21"]) assert.deepEqual(await world.settle(0, "te1", wrong), { type: "reject", code: "AMOUNT" }, wrong);
  assert.equal(world.payments[0].status, "PENDING");
  assert.deepEqual(world.audits, [{ action: SPLIT_AUDIT.amountMismatch, metadata: { paymentId: "pay0", storeOrderId: "so0", transaction: "te1", traceId: "cb-te1", expectedAmount: "2.20", expectedSellerAmount: "1.98", expectedPrimaryAmount: "0.22", attemptMode: "sum", reportedAmount: "1.98", review: "manual" } }]);
});

test("\"total\" mode: only the total is accepted, and a try keeps the mode it was started with after the switch is changed", async () => {
  const match = (mode: EpointSplitAmountMode, value: string) => splitCallbackAmountMatches({ amount: "2.20", sellerAmount: "1.98", attemptMode: mode }, value);
  assert.deepEqual([match("total", "2.20"), match("total", "0.22"), match("total", "1.98")], ["full", null, null]);
  const world = shop([{ goods: "2.20", rate: "0.1000" }], configOf({ EPOINT_SPLIT_AMOUNT_MODE: "total" }));
  await world.pay(0);
  assert.deepEqual([world.started[0].amountMode, world.started[0].sentAmount, world.started[0].sentSplitAmount], ["total", "2.20", "1.98"]);
  assert.deepEqual(await world.settle(0, "te1", "0.22"), { type: "reject", code: "AMOUNT" });
  assert.deepEqual(await world.settle(0, "te1", "2.20"), { type: "set", status: "PAID", amountMatched: "full" });
});

test("old windows: a try without a mode on record is never PAID by itself, whatever Epoint reports; a new try works", async () => {
  const world = shop([{ goods: "2.20", rate: "0.1000" }], configOf());
  world.payments[0].providerReference = "teOLD"; // opened before this fix: no mode on record
  for (const reported of ["2.20", "0.22", "1.98", "4.18"]) assert.deepEqual(await world.settle(0, "teOLD", reported), { type: "reject", code: "AMOUNT" }, reported);
  assert.deepEqual([world.payments[0].status, world.audits.length, world.audits[0].metadata.attemptMode], ["PENDING", 1, "unknown"]);
  assert.equal((await world.pay(0)).ok, true);
  assert.deepEqual(await world.settle(0, "te1", "2.20"), { type: "set", status: "PAID", amountMatched: "full" });
  // A declined old window still only fails its try.
  const other = shop([{ goods: "2.20", rate: "0.1000" }], configOf());
  other.payments[0].providerReference = "teOLD";
  assert.deepEqual(await other.settle(0, "teOLD", "2.20", { providerStatus: "failed" }), { type: "attempt_failed" });
});

test("refund: \"returned\" follows the same two amounts; stored amounts, pages and reports do not know the mode", async () => {
  for (const [reported, matched] of [["2.20", "full"], ["0.22", "primary"]] as const) {
    const world = shop([{ goods: "2.20", rate: "0.1000" }], configOf());
    await world.pay(0); await world.settle(0, "te1", "2.20");
    assert.deepEqual(await world.settle(0, "te1", "1.98", { providerStatus: "returned" }), { type: "reject", code: "AMOUNT" });
    assert.deepEqual(await world.settle(0, "te1", reported, { providerStatus: "returned" }), { type: "set", status: "REFUNDED", amountMatched: matched });
    assert.equal(world.payments[0].amount, "2.20");
  }
  for (const path of ["lib/admin-payments.ts", "app/admin/_sections/payments.tsx", "app/admin/_sections/refunds.tsx", "components/order-payment-lines.tsx", "lib/vendor-finance.ts", "lib/seller-orders-export.ts", "lib/seller-api-orders.ts", "lib/payment-paid-notices.ts", "lib/payments/store-order-payments.ts", "lib/payments/split-math.ts"]) assert.doesNotMatch(read(path), /splitAmountMode|amountMode|SPLIT_AMOUNT_MODE|sentAmount/, path);
  // The two numbers for Epoint are decided in ONE function, and only the config reads the variable.
  const split = read("lib/payments/epoint-split.ts");
  assert.equal(split.match(/goods - seller/g)?.length, 1);
  assert.match(split, /amount: sent\.amount,\n\s*split_user: input\.splitUser,\n\s*split_amount: sent\.splitAmount,/);
  // The database side stores the mode with the try and reads it back by the result's transaction, under the row lock.
  const store = read("lib/payments/epoint-split-store.ts");
  assert.match(store, /amountMode: attempt\.amountMode, sentAmount: attempt\.sentAmount, sentSplitAmount: attempt\.sentSplitAmount/);
  assert.ok(store.indexOf("FOR UPDATE`") < store.indexOf("attemptMode: await attemptMode(tx, paymentId, transaction)"));
});
