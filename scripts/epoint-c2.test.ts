/**
 * EPOINT-C2: one "Ödəniş et" button per STORE ORDER (order page + checkout). Still off by default.
 * No network and no database: the pure helper, the components rendered to markup, an injected fetch, source pins.
 * (a) Epoint OFF = exactly as before; (b) which store orders get a button; (c) markup with Epoint ON;
 * (d) refusal code -> text, total over every code the start can return; (e) the client start call;
 * (f) checkout: one store starts at once, several go to the order page; (g) return check; (h) audit labels;
 * (i) nothing secret in client files, no text beyond the approved list; (j) scope.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { OrderPaymentLines, type OrderPaymentLine } from "../components/order-payment-lines";
import { Badge } from "../components/ui/badge";
import { PAY_REFRESH_CODES, PAY_STORE_NOT_READY_CODES, payableStoreOrderIds, payRefusalView, startStoreOrderPayment, STORE_ORDER_PAY_TEXT } from "../lib/payments/store-order-pay";
import { storeGoodsLimitMessage } from "../lib/payments/store-goods-limit";
import { orderCreateResponse } from "../lib/order-create-response";
import { AUDIT_ACTION_LABELS, auditActionLabel } from "../lib/audit-action-labels";
import { SPLIT_AUDIT } from "../lib/payments/epoint-split";
import { SPLIT_ERROR_CODE } from "../lib/payments/store-order-payments";
import { paymentStatusLabel } from "../lib/order-status";
import { paymentStatusTone } from "../lib/vendor-status-tone";

(globalThis as { React?: typeof React }).React = React;

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const decode = (value: string) => value.replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

const PAGE = "app/(customer)/orders/[orderId]/page.tsx";
const LINES = "components/order-payment-lines.tsx";
const BUTTON = "components/store-order-pay-button.tsx";
const FORM = "components/checkout-form.tsx";
const HELPER = "lib/payments/store-order-pay.ts";
const BASE_COMMIT = "9b5cee6";

const line = (id: string, status: string, amount: string, storeOrderId: string | null, storeName: string | null): OrderPaymentLine => ({ payment: { id, status, amount, currency: "AZN", storeOrderId }, storeName });
// One order: store A PAID, store B PENDING. And an older order with one order-level row.
const MIXED = [line("p1", "PAID", "20.00", "soA", "Mağaza A"), line("p2", "PENDING", "80.00", "soB", "Mağaza B")];
const OLD = [line("p9", "PENDING", "108.00", null, null)];

/** The pay button needs the app router (it refreshes the page); a stand-in is enough to render its markup. */
const fakeRouter = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
const render = (lines: OrderPaymentLine[], payable: string[]) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: fakeRouter as never }, h(OrderPaymentLines, { lines, payableStoreOrderIds: payable })));

/** The markup the order page produced before EPOINT-C2 (the inline JSX of main, rebuilt element by element). */
function before(lines: OrderPaymentLine[]) {
  return renderToStaticMarkup(h(React.Fragment, null, lines.map(({ payment, storeName }) => h("div", { key: payment.id, "data-payment-line": storeName ? "store" : "order", className: "mt-3 flex flex-wrap items-center gap-2 text-sm text-fg-secondary" },
    storeName && h("span", { className: "w-full font-medium text-fg" }, storeName),
    h(Badge, { tone: paymentStatusTone(payment.status) }, paymentStatusLabel(payment.status)),
    `${Number(payment.amount).toFixed(2)} ₼`))));
}

// ------------------------------------------------------------------------------------------------ (a) Epoint OFF

test("(a) Epoint OFF: the order page's payment lines are byte-identical to before; no button, no new text", () => {
  for (const lines of [MIXED, OLD, [line("p1", "PENDING", "20.00", "soA", "Mağaza A"), line("p2", "PENDING", "80.00", "soB", "Mağaza B")], [line("p3", "FAILED", "5.50", "soC", "Mağaza C")], []]) {
    assert.equal(render(lines, []), before(lines));
  }
  const off = render(MIXED, []);
  assert.doesNotMatch(off, /<button|data-store-order-pay|Ödəniş et|daxil deyil/);
  // The server gives an empty list whenever Epoint is off, whatever the order looks like.
  const order = { status: "PENDING", storeOrders: [{ id: "soA", status: "NEW" }, { id: "soB", status: "NEW" }], payments: [{ status: "PENDING", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }] };
  assert.deepEqual(payableStoreOrderIds(false, order), []);
  // The moved JSX is the old JSX: main's inline expression, with only the C2 button expression added at the end of the line.
  const component = read(LINES);
  // EPOINT-HARDEN-1 (G7): the one added proof-lines expression (empty for every payment without a PAID Epoint row) is
  // taken out before the comparison; scripts/epoint-harden-1.test.ts proves the markup is unchanged without it.
  const hardenG7 = "{paidDetails[payment.id]?.map(line=><span key={line} data-payment-paid-detail=\"\" className=\"w-full break-all text-xs text-fg-muted\">{line}</span>)}";
  const moved = component.slice(component.indexOf("<div key={payment.id}"), component.indexOf("</div>)}</>;") + "</div>".length).replace(hardenG7, "");
  const added = "{payment.storeOrderId&&payableStoreOrderIds.includes(payment.storeOrderId)&&<StoreOrderPayButton storeOrderId={payment.storeOrderId} wallet={wallet}/>}";
  assert.equal(moved.split(added).length, 2, "the button expression appears exactly once");
  let main: string | null = null;
  try { main = execFileSync("git", ["show", `${BASE_COMMIT}:${PAGE}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n/g, "\n"); } catch { main = null; }
  if (main) {
    const old = main.slice(main.indexOf("<div key={payment.id}"), main.indexOf("</div>)}{query.payment") + "</div>".length);
    assert.ok(old.length > 300, "found the old inline JSX in main");
    assert.equal(moved.replace(added, ""), old);
  }
});

test("(a) Epoint OFF: checkout and the order answer behave exactly as before", () => {
  const form = read(FORM);
  // The OFF branch is the unchanged line, and it comes before anything of C2.
  const offLine = 'if(!epointEnabled){router.push("/orders/"+data.order.id);router.refresh();return}';
  assert.equal(form.split(offLine).length, 2);
  assert.ok(form.indexOf(offLine) < form.indexOf("payStoreOrderId"), "nothing of C2 runs while Epoint is off");
  // The answer of POST /api/orders: the order id only, byte for byte, whenever Epoint is off.
  const created = { id: "o1", storeOrders: [{ id: "so1", store: { vendor: { user: { email: "seller@example.test" } } } }] };
  const saved = process.env.EPOINT_PAYMENTS_ENABLED;
  try {
    // Without the switch (the live state), with the switch set to anything but a complete configuration, and when told "off".
    for (const value of [undefined, "0", "1"]) {
      if (value === undefined) delete process.env.EPOINT_PAYMENTS_ENABLED; else process.env.EPOINT_PAYMENTS_ENABLED = value;
      delete process.env.EPOINT_PRIVATE_KEY;
      for (const options of [undefined, {}, { epointEnabled: false }, { epointEnabled: undefined }]) assert.equal(JSON.stringify(orderCreateResponse(created, options)), '{"order":{"id":"o1"}}', `switch ${value}`);
    }
  } finally { if (saved === undefined) delete process.env.EPOINT_PAYMENTS_ENABLED; else process.env.EPOINT_PAYMENTS_ENABLED = saved; }
  // The route's answer line is the line it always was; the decision is the server configuration, inside the helper.
  const route = read("app/api/orders/route.ts");
  assert.match(route, /return NextResponse\.json\(orderCreateResponse\(order as SellerOrderEmailOrder\),\{status:201\}\);/);
  assert.match(read("lib/order-create-response.ts"), /const epointEnabled = options\.epointEnabled \?\? readEpointConfig\(\) !== null;/);
  // The page: the button list comes from the server configuration; no client flag, no key.
  const page = read(PAGE);
  assert.match(page, /const payableIds=payableStoreOrderIds\(Boolean\(readEpointConfig\(\)\),order\);/);
  // EPOINT-HARDEN-1 (G7): + paidDetails (lines only under a PAID Epoint store payment; none while nothing was paid online).
  assert.match(page, /<OrderPaymentLines lines=\{orderPaymentLines\(order\.payments,order\.storeOrders\)\} payableStoreOrderIds=\{payableIds\} paidDetails=\{paidDetails\} wallet=\{walletAllowed\}\/>/);
  // Only the owner's order is ever loaded (another customer or a guest never reaches the lines at all).
  assert.match(page, /if\(!user\|\|user\.role!=="CUSTOMER"\)redirect\(/);
  assert.match(page, /order\.findFirst\(\{where:\{id:orderId,userId:user\.id\},/);
  assert.ok(page.indexOf("if(!order)notFound();") < page.indexOf("const payableIds="));
});

// ------------------------------------------------------------------------------------------------ (b) which store orders

test("(b) a button only for a PENDING payment of a store order that is not cancelled; never for paid, closed or older orders", () => {
  const order = (storeOrders: { id: string; status: string }[], payments: { status: string; storeOrderId?: string | null; providerReference?: string | null }[], status = "PENDING") => ({ status, storeOrders, payments });
  const two = [{ id: "soA", status: "NEW" }, { id: "soB", status: "CONFIRMED" }];
  // Both waiting: both buttons. A paid: only B.
  assert.deepEqual(payableStoreOrderIds(true, order(two, [{ status: "PENDING", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }])), ["soA", "soB"]);
  assert.deepEqual(payableStoreOrderIds(true, order(two, [{ status: "PAID", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }])), ["soB"]);
  // A failed or abandoned earlier try (the row is PENDING again, with or without a reference): the same button (retry).
  assert.deepEqual(payableStoreOrderIds(true, order(two, [{ status: "PENDING", storeOrderId: "soA", providerReference: "te000000001" }, { status: "PENDING", storeOrderId: "soB", providerReference: null }])), ["soA", "soB"]);
  // Cancelled or returned store order, FAILED / REFUNDED payment, cancelled order: no button.
  assert.deepEqual(payableStoreOrderIds(true, order([{ id: "soA", status: "CANCELLED" }, { id: "soB", status: "RETURNED" }], [{ status: "PENDING", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }])), []);
  assert.deepEqual(payableStoreOrderIds(true, order(two, [{ status: "FAILED", storeOrderId: "soA" }, { status: "REFUNDED", storeOrderId: "soB" }])), []);
  assert.deepEqual(payableStoreOrderIds(true, order(two, [{ status: "PENDING", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }], "CANCELLED")), []);
  // An older order (one order-level payment), or a store order without its own payment row: no button.
  assert.deepEqual(payableStoreOrderIds(true, order(two, [{ status: "PENDING", storeOrderId: null }])), []);
  assert.deepEqual(payableStoreOrderIds(true, order(two, [{ status: "PENDING", storeOrderId: "soA" }])), ["soA"]);
  assert.deepEqual(payableStoreOrderIds(true, order(two, [])), []);
  // Epoint off: never, whatever the rows say.
  assert.deepEqual(payableStoreOrderIds(false, order(two, [{ status: "PENDING", storeOrderId: "soA" }, { status: "PENDING", storeOrderId: "soB" }])), []);
});

// ------------------------------------------------------------------------------------------------ (c) markup with Epoint ON

test("(c) Epoint ON: one button and one note under each payable store line; none under a paid line; the retry is the same button", () => {
  const markup = render(MIXED, ["soB"]);
  const [lineA, lineB] = markup.split('<div data-payment-line="store"').slice(1);
  assert.doesNotMatch(lineA, /<button|data-store-order-pay/, "store A is paid: no button");
  assert.equal(lineB.match(/<button\b/g)?.length, 1);
  assert.match(lineB, /<div data-store-order-pay="" class="mt-1 w-full"><button type="button" class="[^"]*">Ödəniş et<\/button><p class="[^"]*">Çatdırılma haqqı bu ödənişə daxil deyil\.<\/p><\/div><\/div>$/);
  // Everything before the button is the old line, unchanged.
  assert.ok(markup.startsWith(before(MIXED).slice(0, -"</div>".length)));
  // Both waiting: two buttons, identical markup (a store order after a failed try has no different label).
  const both = render([line("p1", "PENDING", "20.00", "soA", "Mağaza A"), line("p2", "PENDING", "80.00", "soB", "Mağaza B")], ["soA", "soB"]);
  const buttons = both.match(/<div data-store-order-pay="">?[\s\S]*?<\/div>|<div data-store-order-pay=""[\s\S]*?<\/p><\/div>/g) ?? [];
  assert.equal(both.match(/<button\b/g)?.length, 2);
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0], buttons[1]);
  // The visible text of a payable line: store name, status word, amount, button, note. Nothing else.
  const text = decode(lineB.replace(/^[^>]*>/, "").replace(/<[^>]+>/g, "|")).split("|").map((part) => part.trim()).filter(Boolean);
  assert.deepEqual(text, ["Mağaza B", "Ödəniş gözləyir", "80.00 ₼", "Ödəniş et", "Çatdırılma haqqı bu ödənişə daxil deyil."]);
  // No error text before a click; no aria-label / title / alt / placeholder on the button block.
  assert.doesNotMatch(markup, /role="alert"|data-store-order-pay-error/);
  assert.doesNotMatch(lineB.slice(lineB.indexOf("data-store-order-pay")), /\s(?:aria-label|alt|title|placeholder)=/);
  // An id that is not on any line, or an older order's line, never produces a button.
  assert.doesNotMatch(render(MIXED, ["ghost"]), /<button/);
  assert.doesNotMatch(render(OLD, ["soA", "soB"]), /<button/);
  // The button component gets the store order id (and, since APPLE-GOOGLE-PAY-1, the server's yes/no for the wallet button) only.
  assert.match(read(LINES), /<StoreOrderPayButton storeOrderId=\{payment\.storeOrderId\} wallet=\{wallet\}\/>/);
  assert.match(read(BUTTON), /export function StoreOrderPayButton\(\{ storeOrderId, wallet = false \}: \{ storeOrderId: string; wallet\?: boolean \}\) \{/);
  // While a request runs: the shared Button's loading state (disabled + spinner), no extra text.
  assert.match(read(BUTTON), /<Button size="sm" loading=\{busy === "card"\} disabled=\{busy === "wallet"\} onClick=\{\(\) => void pay\("card"\)\}>\{STORE_ORDER_PAY_TEXT\.button\}<\/Button>/);
  assert.doesNotMatch(read(BUTTON), /loadingLabel/);
});

// ------------------------------------------------------------------------------------------------ (d) code -> text

/** Every refusal code the start can return, read from the source of EPOINT-B3 (so a new code fails here until it is mapped). */
function startCodes(): string[] {
  // Only the START part of the file (the settlement below it has its own reject codes, which never reach the button).
  const whole = read("lib/payments/epoint-split.ts");
  const split = whole.slice(0, whole.indexOf("export type SplitResult ="));
  assert.ok(split.length > 5000 && split.includes("export async function startSplitPayment("));
  const union = /export type SplitStartRefusal =([\s\S]*?);/.exec(split)![1];
  const fromUnion = [...union.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]);
  const returned = [...split.matchAll(/code: "([A-Z_]+)"/g)].map((m) => m[1]).concat([...split.matchAll(/no\("([A-Z_]+)"\)/g)].map((m) => m[1]));
  const math = /export type SplitRefusalCode =([\s\S]*?);/.exec(read("lib/payments/split-math.ts"))![1];
  const fromMath = [...math.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]);
  return [...new Set([...fromUnion, ...returned, ...fromMath, SPLIT_ERROR_CODE])].sort();
}

test("(d) refusal code -> text: total over every code of the start, exactly the approved texts", () => {
  const T = STORE_ORDER_PAY_TEXT;
  assert.deepEqual(T, {
    button: "Ödəniş et",
    walletButton: "Apple Pay / Google Pay ilə ödə",
    note: "Çatdırılma haqqı bu ödənişə daxil deyil.",
    notStarted: "Ödəniş başladılmadı",
    storeNotReady: "Bu mağaza üçün onlayn ödəniş hələ mümkün deyil. Mağaza ilə əlaqə saxlayın.",
    inProgress: "Ödəniş artıq başladılıb. Bir neçə saniyə sonra yenidən cəhd edin.",
  });
  const LIMIT = "Bir mağazadan sifarişin məbləği 1500 ₼-dən çox ola bilməz. Məhsulların sayını azaldın.";
  assert.equal(storeGoodsLimitMessage(), LIMIT);
  const REFRESH = "(refresh, no text)";
  const expected: Record<string, string> = {
    // the existing "Ödəniş başladılmadı"
    EPOINT_REQUEST_FAILED: T.notStarted, ATTEMPT_SUPERSEDED: T.notStarted, ATTEMPT_INVALID: T.notStarted,
    EPOINT_NOT_CONFIGURED: T.notStarted, SPLIT_URL_IS_PLAIN: T.notStarted, STORE_ORDER_NOT_FOUND: T.notStarted, PAYMENT_NOT_FOUND: T.notStarted,
    // the store has to fix something
    NO_SPLIT_USER: T.storeNotReady, INVALID_SPLIT_USER: T.storeNotReady, NO_COMMISSION_RATE: T.storeNotReady, SPLIT_NOT_READY: T.storeNotReady, SPLIT_ERROR: T.storeNotReady,
    SPLIT_MISMATCH: T.storeNotReady, CURRENCY_INVALID: T.storeNotReady, AMOUNT_INVALID: T.storeNotReady, AMOUNT_MISMATCH: T.storeNotReady,
    INVALID_AMOUNT: T.storeNotReady, INVALID_RATE: T.storeNotReady, INVALID_FEE_RATE: T.storeNotReady, ZERO_PAYABLE: T.storeNotReady, PLATFORM_SHARE_TOO_SMALL: T.storeNotReady, SELLER_SHARE_NON_POSITIVE: T.storeNotReady,
    ATTEMPT_IN_PROGRESS: T.inProgress,
    OVER_LIMIT: LIMIT,
    // stale page: refresh and show the existing status words
    ALREADY_PAID: REFRESH, ORDER_CANCELLED: REFRESH, STORE_ORDER_CANCELLED: REFRESH, STORE_ORDER_RETURNED: REFRESH, PAYMENT_NOT_PENDING: REFRESH,
  };
  const codes = startCodes();
  assert.ok(codes.length >= 28, `found ${codes.length} codes`);
  assert.deepEqual(codes.filter((entry) => !(entry in expected)), [], "every code the start can return is mapped on purpose");
  assert.deepEqual(Object.keys(expected).filter((entry) => !codes.includes(entry)), [], "no mapping for a code that does not exist");
  for (const [entry, text] of Object.entries(expected)) {
    const view = payRefusalView(entry);
    assert.equal(view.kind === "refresh" ? REFRESH : view.text, text, entry);
  }
  // Anything else: the route's rate limit, a network error, a broken answer, an unknown or empty code.
  for (const other of ["RATE_LIMITED", "NETWORK", "BAD_RESPONSE", "SOMETHING_NEW", "", null, undefined, "constructor", "toString"]) assert.deepEqual(payRefusalView(other), { kind: "text", text: "Ödəniş başladılmadı" }, String(other));
  // The lists themselves hold only real codes, and no code is in two lists.
  for (const entry of [...PAY_REFRESH_CODES, ...PAY_STORE_NOT_READY_CODES]) assert.ok(codes.includes(entry), entry);
  assert.equal(new Set([...PAY_REFRESH_CODES, ...PAY_STORE_NOT_READY_CODES, "OVER_LIMIT", "ATTEMPT_IN_PROGRESS"]).size, PAY_REFRESH_CODES.length + PAY_STORE_NOT_READY_CODES.length + 2);
  // The button applies the view: a text under the button, or a page refresh without any text.
  const button = read(BUTTON);
  assert.match(button, /const view = payRefusalView\(started\.code\);\n\s*if \(view\.kind === "refresh"\) router\.refresh\(\);\n\s*else setMessage\(view\.text\);/);
  assert.match(button, /\{message && <p role="alert" data-store-order-pay-error="" className="[^"]*">\{message\}<\/p>\}/);
});

// ------------------------------------------------------------------------------------------------ (e) the client start call

test("(e) start call: only the store order id is sent; bank address followed only when it is http(s); never throws", async () => {
  type Sent = { input: string; method: string; headers: Record<string, string>; body: string };
  const sent: Sent[] = [];
  const answer = (ok: boolean, body: unknown, broken = false) => async (input: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    sent.push({ input, ...init });
    return { ok, json: async () => { if (broken) throw new Error("not json"); return body; } };
  };
  assert.deepEqual(await startStoreOrderPayment("soA", answer(true, { redirectUrl: "https://bank.example.test/pay/1" })), { ok: true, redirectUrl: "https://bank.example.test/pay/1" });
  assert.deepEqual(sent, [{ input: "/api/payments/epoint/initiate", method: "POST", headers: { "Content-Type": "application/json" }, body: '{"storeOrderId":"soA"}' }]);
  // Refusals: the server's code, as it is.
  assert.deepEqual(await startStoreOrderPayment("soA", answer(false, { code: "NO_SPLIT_USER" })), { ok: false, code: "NO_SPLIT_USER" });
  assert.deepEqual(await startStoreOrderPayment("soA", answer(false, { error: "Çox sayda cəhd", code: "RATE_LIMITED" })), { ok: false, code: "RATE_LIMITED" });
  // Broken answers and a success without a usable address are not followed.
  for (const body of [{}, null, { redirectUrl: 7 }, { redirectUrl: "" }, { redirectUrl: "javascript:alert(1)" }, { redirectUrl: "data:text/html,x" }, { redirectUrl: "/orders/x" }]) {
    assert.deepEqual(await startStoreOrderPayment("soA", answer(true, body)), { ok: false, code: "BAD_RESPONSE" }, JSON.stringify(body));
  }
  assert.deepEqual(await startStoreOrderPayment("soA", answer(false, {})), { ok: false, code: "BAD_RESPONSE" });
  assert.deepEqual(await startStoreOrderPayment("soA", answer(false, { code: 5 })), { ok: false, code: "BAD_RESPONSE" });
  assert.deepEqual(await startStoreOrderPayment("soA", answer(true, {}, true)), { ok: false, code: "BAD_RESPONSE" });
  assert.deepEqual(await startStoreOrderPayment("soA", async () => { throw new Error("offline"); }), { ok: false, code: "NETWORK" });
  // Every one of these is shown as the existing "Ödəniş başladılmadı".
  for (const failure of ["BAD_RESPONSE", "NETWORK"]) assert.deepEqual(payRefusalView(failure), { kind: "text", text: "Ödəniş başladılmadı" });
  // The button goes to the bank page with a full navigation and stays busy; a second click while busy does nothing.
  const button = read(BUTTON);
  assert.match(button, /if \(busy\) return;/);
  assert.match(button, /if \(started\.ok\) \{[^}]*window\.location\.assign\(started\.redirectUrl\);\n\s*return;\n\s*\}/);
});

// ------------------------------------------------------------------------------------------------ (f) checkout

test("(f) checkout with Epoint ON: one store starts its payment at once, several stores go to the order page", () => {
  // The server names the store order only for an order with exactly one store order, and only while Epoint is enabled.
  assert.deepEqual(orderCreateResponse({ id: "o1", storeOrders: [{ id: "so1" }] }, { epointEnabled: true }), { order: { id: "o1", payStoreOrderId: "so1" } });
  assert.deepEqual(orderCreateResponse({ id: "o1", storeOrders: [{ id: "so1" }, { id: "so2" }] }, { epointEnabled: true }), { order: { id: "o1" } });
  assert.deepEqual(orderCreateResponse({ id: "o1", storeOrders: [] }, { epointEnabled: true }), { order: { id: "o1" } });
  assert.deepEqual(orderCreateResponse({ id: "o1" }, { epointEnabled: true }), { order: { id: "o1" } });
  assert.deepEqual(orderCreateResponse({ id: "o1", storeOrders: [{ id: 7 }] }, { epointEnabled: true }), { order: { id: "o1" } });
  // Still an allow-list: nothing of the seller (e-mail, account) or the address can pass through it.
  const full = { id: "o1", total: "24.00", addressSnapshot: { phone: "+994551234567" }, storeOrders: [{ id: "so1", store: { vendor: { user: { email: "seller@example.test" } } } }] };
  assert.equal(JSON.stringify(orderCreateResponse(full, { epointEnabled: true })), '{"order":{"id":"o1","payStoreOrderId":"so1"}}');
  const form = read(FORM);
  // EPOINT-FIX-1 (G5) adds one line before the bank: the checkout's history entry becomes the order page.
  const flow = form.slice(form.indexOf("const payStoreOrderId="), form.indexOf("}catch(reason){setError(reason instanceof Error?reason.message:\"Sifariş yaradılmadı.\")}"));
  // EPOINT-HARDEN-1 (G5): the two order-page steps REPLACE the checkout entry (router.replace), after a 3-line comment.
  assert.match(flow, /^const payStoreOrderId=typeof data\.order\.payStoreOrderId==="string"\?data\.order\.payStoreOrderId:null;\n(?: \/\/ [^\n]*\n){3} if\(!payStoreOrderId\)\{router\.replace\("\/orders\/"\+data\.order\.id\);router\.refresh\(\);return\}\n window\.history\.replaceState\(null,"","\/orders\/"\+data\.order\.id\);\n setPaymentState\("Epoint səhifəsinə yönləndirilir"\);\n const started=await startStoreOrderPayment\(payStoreOrderId\);\n if\(started\.ok\)\{window\.location\.assign\(started\.redirectUrl\);return\}\n setPaymentState\(STORE_ORDER_PAY_TEXT\.notStarted\);\n router\.replace\("\/orders\/"\+data\.order\.id\);router\.refresh\(\);\n $/);
  // The old whole-order start is gone from the checkout. EPOINT-D removed it from the route too: {orderId} is refused.
  assert.doesNotMatch(form, /body:JSON\.stringify\(\{orderId:data\.order\.id\}\)|ALREADY_STARTED|payments\/epoint\/initiate/);
  assert.doesNotMatch(read("app/api/payments/epoint/initiate/route.ts"), /startEpointCheckout\(/);
  // Texts of this flow existed before: the two state lines.
  assert.equal(STORE_ORDER_PAY_TEXT.notStarted, "Ödəniş başladılmadı");
  assert.ok(execOld(FORM)?.includes('"Epoint səhifəsinə yönləndirilir"') ?? true);
  assert.ok(execOld(FORM)?.includes('"Ödəniş başladılmadı"') ?? true);
});

function execOld(path: string): string | null {
  try { return execFileSync("git", ["show", `${BASE_COMMIT}:${path}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; }
}

// ------------------------------------------------------------------------------------------------ (g) return check

test("(g) return check: a store order id from the return link is passed on only when it belongs to this order", () => {
  const page = read(PAGE);
  // EPOINT-D: the return link's parameter is "store" (?payment=return&store=<id>), sent by the split request.
  assert.match(page, /searchParams:Promise<\{payment\?:string;store\?:string\}>/);
  assert.match(page, /const returnStoreOrderId=typeof query\.store==="string"&&order\.storeOrders\.some\(group=>group\.id===query\.store\)\?query\.store:undefined;/);
  assert.match(page, /\{query\.payment==="return"&&<EpointReturnCheck orderId=\{order\.id\} storeOrderId=\{returnStoreOrderId\}\/>\}/);
  // The component itself is unchanged by C2 (whole order unless a store order id is given; the three existing texts).
  const check = read("components/epoint-return-check.tsx");
  assert.match(check, /body: JSON\.stringify\(storeOrderId \? \{ orderId, storeOrderId \} : \{ orderId \}\)/);
  const old = execOld("components/epoint-return-check.tsx");
  // EPOINT-FIX-1 (G3) later adds the re-checks to this component, so C2's "unchanged" is judged on the file as it was
  // right before EPOINT-FIX-1 (main 8e5a7ae); the current file must still send the same request body (above).
  let beforeFix1: string | null = null;
  try { beforeFix1 = execFileSync("git", ["show", "8e5a7ae:components/epoint-return-check.tsx"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { beforeFix1 = null; }
  if (old && beforeFix1) assert.equal(beforeFix1.replace(/\r\n/g, "\n"), old.replace(/\r\n/g, "\n"));
});

// ------------------------------------------------------------------------------------------------ (h) audit labels

test("(h) the three Epoint split audit actions have their approved labels", () => {
  assert.equal(AUDIT_ACTION_LABELS[SPLIT_AUDIT.attemptStarted], "Ödəniş cəhdi başladıldı");
  assert.equal(AUDIT_ACTION_LABELS[SPLIT_AUDIT.amountMismatch], "Ödəniş məbləği uyğun gəlmədi");
  assert.equal(AUDIT_ACTION_LABELS[SPLIT_AUDIT.duplicatePaid], "Eyni sifariş iki dəfə ödənildi");
  assert.deepEqual([SPLIT_AUDIT.attemptStarted, SPLIT_AUDIT.amountMismatch, SPLIT_AUDIT.duplicatePaid], ["EPOINT_SPLIT_ATTEMPT_STARTED", "EPOINT_SPLIT_AMOUNT_MISMATCH", "EPOINT_SPLIT_DUPLICATE_PAID"]);
  for (const action of Object.values(SPLIT_AUDIT)) assert.notEqual(auditActionLabel(action), action, `${action} has a label`);
});

// ------------------------------------------------------------------------------------------------ (i) client files

test("(i) nothing secret can reach the browser bundle; the new files add no text beyond the approved list", () => {
  // Client components and everything they import for this feature.
  const client = [BUTTON, LINES, HELPER, "lib/payments/store-goods-limit.ts", "lib/payments/store-order-payments.ts", "lib/payments/split-math.ts", "lib/store-epoint-id.ts", "lib/price.ts", FORM, "components/epoint-return-check.tsx"];
  const forbiddenImport = /from "@\/lib\/(?:prisma|auth|payments\/epoint-(?:config|signature|protocol|checkout|split|split-store|settlement))"|from "@prisma\/client"|from "node:/;
  for (const file of client) {
    const source = code(file);
    assert.doesNotMatch(source, forbiddenImport, `${file}: server import`);
    assert.doesNotMatch(source, /process\.env|privateKey|EPOINT_[A-Z_]*KEY|signature/i, `${file}: environment, key or signature`);
  }
  // The new files do not even name the seller's Epoint ID or the merchant key.
  for (const file of [BUTTON, LINES, HELPER]) assert.doesNotMatch(code(file), /publicKey|split_user|splitUser/, `${file}: seller id`);
  // The imports of the two new client-side files, exactly.
  const imports = (file: string) => [...read(file).matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert.deepEqual(imports(BUTTON), ["react", "next/navigation", "@/components/ui/button", "@/lib/payments/store-order-pay"]);
  assert.deepEqual(imports(HELPER), ["@/lib/payments/store-goods-limit"]);
  assert.match(read(BUTTON), /^"use client";\n/);
  // The amount is never sent or shown by the button: the server alone knows what is charged.
  assert.doesNotMatch(code(BUTTON) + code(HELPER), /amount|formatPrice|₼/);
  // Text scanner: every literal with a letter in the new files is an approved text, a code, a class name or an address.
  // EPOINT-D: + the three approved checkout texts (shown only while Epoint is enabled).
  // EPOINT-F: + the two approved ON-only checkout texts (step-4 heading "Ödəniş", state pill "Ödəniş seçilib").
  const APPROVED = new Set<string>([...Object.values(STORE_ORDER_PAY_TEXT), "Sifarişi təsdiqlə", "Sifariş göndərilir", "Ödəniş hər mağaza üçün ayrıca edilir.", "Ödəniş", "Ödəniş seçilib"]);
  for (const file of [BUTTON, LINES, HELPER]) {
    const source = code(file).replace(/^import .*$/gm, "");
    const literals = [...source.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2]);
    for (const literal of literals) {
      const technical = /^[A-Z_]+$/.test(literal) || /^[a-z0-9\s:/[\].#-]*$/.test(literal) || /^(?:use client|Content-Type|application\/json|POST|\/api\/payments\/epoint\/initiate|https:|http:|\$\{Number\(payment\.amount\)\.toFixed\(2\)\} \$\{payment\.currency\})$/.test(literal);
      assert.ok(technical || APPROVED.has(literal as never), `${file}: unexpected text "${literal}"`);
    }
    assert.doesNotMatch(source, /\s(?:aria-label|alt|title|placeholder)=/, `${file}: no attribute text`);
    // No JSX text of its own: everything visible comes from the approved constants (or existing labels).
    if (file.endsWith(".tsx")) assert.doesNotMatch(source, />\s*[A-Za-zƏəÖöÜüĞğİıŞşÇç][^<>{}]*</, `${file}: no inline JSX text`);
  }
  // The checkout and the order page hold no C2 text of their own either.
  for (const file of [FORM, PAGE]) assert.doesNotMatch(code(file), /Ödəniş et|daxil deyil|hələ mümkün deyil|Bir neçə saniyə/, file);
});

// ------------------------------------------------------------------------------------------------ (j) scope

test("(j) scope: EPOINT-C2 commits change the UI files and tests only; no payment start or settlement file, no reader, no migration", (t) => {
  let commits: string[];
  try {
    commits = execFileSync("git", ["log", "--format=%H", "--grep=^EPOINT-C2", `${BASE_COMMIT}..HEAD`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch { t.skip("no git history here"); return; }
  if (commits.length === 0) { t.skip("EPOINT-C2 not committed yet"); return; }
  const allowed = new Set([
    // (app/api/orders/route.ts: one comment above its unchanged answer line.)
    HELPER, BUTTON, LINES, PAGE, FORM, "lib/order-create-response.ts", "app/api/orders/route.ts", "lib/audit-action-labels.ts", "package.json",
  ]);
  const changed = new Set(commits.flatMap((sha) => execFileSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", sha], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean)));
  for (const file of changed) assert.ok(allowed.has(file) || /^scripts\/[\w.-]+\.test\.(?:ts|mjs)$/.test(file), `unexpected file ${file}`);
  for (const file of changed) assert.doesNotMatch(file, /^(?:prisma\/|lib\/payments\/epoint-|app\/api\/payments\/|lib\/payments\/store-order-paid|lib\/payments\/split-math|lib\/order-(?:fulfillment|cancellation|expiry)|components\/epoint-return-check|components\/order-cancel-actions|lib\/payments\/provider)/, `${file} must stay untouched`);
});
