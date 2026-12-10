/**
 * EPOINT-FIX-1: the customer's way back from the bank and the proof of payment. Code only; Epoint stays off.
 * No network and no database (fakes only).
 * (G2) the order page's login link keeps that order and its payment-return check, never an open redirect.
 * (G3) the return check asks again while a bank try is open, then shows the approved sentence.
 * (G5) a one-store checkout puts the order page in place of the checkout in history before the bank.
 * (N) customer e-mails write the same short order number as the order page.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { orderPageLoginPath, orderPageNextPath } from "../lib/order-page-login";
import { safeOAuthNextPath } from "../lib/google-oauth";
import { RECHECK_DELAYS_MS, returnCheckStep, STILL_PROCESSING_TEXT } from "../lib/payment-return-check";
import { hasOpenBankTry } from "../lib/payments/open-bank-try";
import { buildTransactionalEmail, shortOrderRef, type EmailTemplate } from "../lib/email-templates";
import { orderNumber } from "../lib/vendor-order-view";

const FROM = "BAGATI <no-reply@example.test>";
const mailText = (template: EmailTemplate, payload: Record<string, string | number | boolean | null>) => String(buildTransactionalEmail(template, payload, FROM, "buyer@example.test", "<m1@example.test>").text);

const read = (path: string) => readFileSync(path, "utf8");

test("(G2) a signed-out return from the bank keeps the order and the payment-return check", () => {
  assert.equal(orderPageNextPath("cmorder1", {}), "/orders/cmorder1");
  assert.equal(orderPageNextPath("cmorder1", { payment: "return" }), "/orders/cmorder1?payment=return");
  assert.equal(orderPageNextPath("cmorder1", { payment: "return", store: "cmstore_2-x" }), "/orders/cmorder1?payment=return&store=cmstore_2-x");
  assert.equal(orderPageLoginPath("cmorder1", { payment: "return", store: "s1" }), `/login?next=${encodeURIComponent("/orders/cmorder1?payment=return&store=s1")}`);
  // Only payment=return is kept; any other query is dropped.
  assert.equal(orderPageNextPath("cmorder1", { payment: "other", store: "s1" }), "/orders/cmorder1");
  // The login page's own check keeps the whole path (same-site), so the return check runs after login.
  assert.equal(safeOAuthNextPath(orderPageNextPath("cmorder1", { payment: "return", store: "s1" }), "customer"), "/orders/cmorder1?payment=return&store=s1");
});

test("(G2) never an open redirect: a bad order id gives /orders, a bad store id is dropped", () => {
  for (const bad of ["", "//evil.example", "https://evil.example", "a/b", "a?b", "a b", "%2F%2Fevil", "..", "x".repeat(81), null, 5, undefined]) {
    assert.equal(orderPageNextPath(bad as unknown, { payment: "return" }), "/orders", String(bad));
  }
  for (const bad of ["//evil.example", "a&next=//evil", "a#b", "a b", "x".repeat(81), ["s1"], 7]) {
    assert.equal(orderPageNextPath("cmorder1", { payment: "return", store: bad }), "/orders/cmorder1?payment=return", String(bad));
  }
  for (const path of [orderPageNextPath("cmorder1", { payment: "return", store: "s1" }), orderPageNextPath("//x", {})]) {
    assert.ok(path.startsWith("/orders") && !path.startsWith("//"), path);
  }
});

test("(G2) the order page reads the order id before the login check and uses the helper", () => {
  const page = read("app/(customer)/orders/[orderId]/page.tsx");
  assert.match(page, /redirect\(orderPageLoginPath\(orderId,query\)\)/);
  assert.doesNotMatch(page, /login\?next=\$\{encodeURIComponent\("\/orders"\)\}/);
  assert.ok(page.indexOf("const {orderId}=await params;") < page.indexOf("redirect(orderPageLoginPath"));
});

test("(G3) an open bank try is asked again 3 times over about 10 s, then the approved sentence", () => {
  assert.equal(STILL_PROCESSING_TEXT, "Ödəniş hələ bankdan təsdiqlənməyib. Bir neçə saniyə sonra səhifəni yeniləyin.");
  assert.equal(RECHECK_DELAYS_MS.length, 3);
  assert.equal(RECHECK_DELAYS_MS.reduce((sum, ms) => sum + ms, 0), 10_000);
  const open = { ok: true, status: "PENDING", message: "Ödəniş tamamlanmayıb", processing: true };
  assert.deepEqual(returnCheckStep(open, 1), { kind: "wait", delayMs: 3_000 });
  assert.deepEqual(returnCheckStep(open, 2), { kind: "wait", delayMs: 3_000 });
  assert.deepEqual(returnCheckStep(open, 3), { kind: "wait", delayMs: 4_000 });
  assert.deepEqual(returnCheckStep(open, 4), { kind: "still" });
  // Paid on a later check: the server's answer at once.
  assert.deepEqual(returnCheckStep({ ok: true, status: "PAID", message: "Ödənilib" }, 2), { kind: "answer" });
});

test("(G3) every other answer is shown at once, exactly as before", () => {
  // Declined / never started: no open try -> the existing "not completed" answer, no waiting.
  assert.deepEqual(returnCheckStep({ ok: true, status: "PENDING", message: "Ödəniş tamamlanmayıb" }, 1), { kind: "answer" });
  assert.deepEqual(returnCheckStep({ ok: true, status: "PENDING", message: "Ödəniş tamamlanmayıb", processing: "yes" }, 1), { kind: "answer" });
  // Rate limited (429 carries the existing text in `message`), even if it said processing.
  assert.deepEqual(returnCheckStep({ ok: false, status: "PENDING", message: "Çox sayda cəhd edildi. Bir müddət sonra yenidən yoxlayın.", processing: true }, 1), { kind: "answer" });
  assert.deepEqual(returnCheckStep({ ok: false }, 1), { kind: "answer" });
});

test("(G3) open bank try = PENDING store payment with an accepted transaction (not a claim, not cleared)", () => {
  const rows = (reference: string | null, status = "PENDING", storeOrderId: string | null = "soA") => [{ status, storeOrderId, providerReference: reference }];
  assert.equal(hasOpenBankTry(rows("te000000001")), true);
  assert.equal(hasOpenBankTry(rows(null)), false, "declined try: reference cleared");
  assert.equal(hasOpenBankTry(rows("claim:mabc-0a1b2c3d")), false, "a start in progress");
  assert.equal(hasOpenBankTry(rows("te000000001", "PAID")), false);
  assert.equal(hasOpenBankTry(rows("te000000001", "PENDING", null)), false, "an older whole-order payment");
  const two = [{ status: "PENDING", storeOrderId: "soA", providerReference: null }, { status: "PENDING", storeOrderId: "soB", providerReference: "te2" }];
  assert.equal(hasOpenBankTry(two), true);
  assert.equal(hasOpenBankTry(two, "soA"), false, "narrowed to the store order of the return link");
  assert.equal(hasOpenBankTry(two, "soB"), true);
});

test("(G3) the route adds `processing` only for PENDING; the component uses the rule and refreshes once at the end", () => {
  const route = read("app/api/payments/epoint/reconcile/route.ts");
  assert.match(route, /const processing = result\.status === "PENDING" && await orderHasOpenBankTry\(user\.id, parsed\.data\.orderId, parsed\.data\.storeOrderId\);/);
  assert.match(route, /\.\.\.\(processing \? \{ processing: true \} : \{\}\)/);
  const reader = read("lib/payments/open-bank-try.ts");
  assert.match(reader, /if \(!readEpointConfig\(\)\) return false;/);
  assert.match(reader, /order: \{ userId \}/);
  const component = read("components/epoint-return-check.tsx");
  assert.match(component, /returnCheckStep\(data, checksDone \+ 1\)/);
  assert.match(component, /if \(step\.kind === "still"\) setMessage\(STILL_PROCESSING_TEXT\);\s+else setMessage\(data\.message \|\| "Ödəniş statusu yeniləndi"\);/);
  assert.match(component, /clearTimeout\(timer\)/);
  assert.equal((component.match(/router\.refresh\(\)/g) ?? []).length, 1);
  assert.doesNotMatch(component, /bankdan təsdiqlənməyib/, "the new sentence lives in lib/payment-return-check.ts only");
});

test("(G5) one store: the history entry becomes the order page after the order exists and before the bank", () => {
  const form = read("components/checkout-form.tsx").replace(/\r\n/g, "\n");
  const at = (text: string) => { const index = form.indexOf(text); assert.ok(index >= 0, text); return index; };
  const replace = at('window.history.replaceState(null,"","/orders/"+data.order.id);');
  // After the order answer, after the several-stores branch, before the start and the bank.
  assert.ok(at("const data=await response.json();") < replace);
  assert.ok(at('if(!payStoreOrderId){router.push("/orders/"+data.order.id);router.refresh();return}') < replace);
  assert.ok(replace < at("const started=await startStoreOrderPayment(payStoreOrderId);"));
  assert.ok(replace < at("window.location.assign(started.redirectUrl)"));
  // Epoint off never reaches it (it returns earlier).
  assert.ok(at('if(!epointEnabled){router.push("/orders/"+data.order.id);router.refresh();return}') < replace);
  assert.equal((form.match(/history\.replaceState/g) ?? []).length, 1);
  // A page restored from the back/forward cache with the order address reloads (shows the order, not the checkout).
  assert.match(form, /useEffect\(\(\)=>\{const onShow=\(event:PageTransitionEvent\)=>\{if\(event\.persisted&&window\.location\.pathname\.startsWith\("\/orders\/"\)\)window\.location\.reload\(\)\};window\.addEventListener\("pageshow",onShow\);return\(\)=>window\.removeEventListener\("pageshow",onShow\)\},\[\]\);/);
});

test("(N) shortOrderRef: a full id becomes the order page's number; a short one is kept", () => {
  const id = "cmz4k2abc0001xyzqrs7t8uvw";
  assert.equal(shortOrderRef(id), "RS7T8UVW");
  assert.equal(`#${shortOrderRef(id)}`, orderNumber(id), "same as the order page title (#AB12CD34 form)");
  assert.equal(shortOrderRef("#AB12CD34"), "AB12CD34");
  assert.equal(shortOrderRef("AB12CD34"), "AB12CD34");
  assert.equal(shortOrderRef(""), "");
  assert.equal(shortOrderRef("odd-value_1"), "odd-value_1", "anything that is not a plain id is left alone");
});

test("(N) every customer e-mail that writes \"Sifariş #...\" shows the short number, also for rows queued with the full id", () => {
  const id = "cmz4k2abc0001xyzqrs7t8uvw", short = orderNumber(id); // "#RS7T8UVW"
  const cases: Array<[EmailTemplate, Record<string, string | number | boolean | null>]> = [
    ["CUSTOMER_ORDER_CONFIRMED", { orderRef: id, total: 24 }],
    ["ORDER_STATUS", { orderRef: id, storeName: "Mağaza A", status: "CANCELLED" }],
    ["SHIPMENT_UPDATE", { orderRef: id, storeName: "Mağaza A", statusLabel: "Yoldadır" }],
    ["CANCELLATION_REQUEST_DECISION", { orderRef: id, storeName: "Mağaza A", decision: "APPROVED", response: "", paid: "false" }],
  ];
  for (const [template, payload] of cases) {
    const text = mailText(template, payload);
    assert.ok(text.includes(`Sifariş ${short}`), `${template}: ${text.split("\n")[0]}`);
    assert.ok(!text.includes(id), `${template} must not show the full id`);
  }
  // The progress e-mail already sent "#AB12CD34": unchanged.
  assert.ok(mailText("CUSTOMER_ORDER_PROGRESS", { event: "CONFIRMED", orderRef: short, storeName: "Mağaza A", orderUrl: "" }).includes(`Sifariş ${short} — Mağaza A.`));
});
