/**
 * EPOINT-FIX-1: the customer's way back from the bank and the proof of payment. Code only; Epoint stays off.
 * No network and no database (fakes only).
 * (G2) the order page's login link keeps that order and its payment-return check, never an open redirect.
 * (G3) the return check asks again while a bank try is open, then shows the approved sentence.
 * (G5) a one-store checkout puts the order page in place of the checkout in history before the bank.
 * (N) customer e-mails write the same short order number as the order page.
 * (G7/G4) payment received: customer e-mail, seller e-mail + notification + push, once per payment.
 * (G8) the order page's "Onlayn ödənilən · …" line per store section, only while Epoint is on (wording: EPOINT-HARDEN-1).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { orderPageLoginPath, orderPageNextPath } from "../lib/order-page-login";
import { safeOAuthNextPath } from "../lib/google-oauth";
import { RECHECK_DELAYS_MS, returnCheckStep, STILL_PROCESSING_TEXT } from "../lib/payment-return-check";
import { hasOpenBankTry } from "../lib/payments/open-bank-try";
import { buildTransactionalEmail, shortOrderRef, type EmailTemplate } from "../lib/email-templates";
import { formatOrderDateTime, orderNumber } from "../lib/vendor-order-view";
import { customerPaymentPayload, paymentPaidCustomerEventKey, paymentPaidSellerEventKey, queuePaymentPaidNotices, sellerPaidPayload, type PaidPush } from "../lib/payment-paid-notices";
import { PAYMENT_PAID_TEXT } from "../lib/payment-paid-text";
import { prismaSplitSettlementStore, type PaidNoticeDeps } from "../lib/payments/epoint-split-store";
import { settleSplitResult } from "../lib/payments/epoint-split";
import { VENDOR_NOTIFICATION_TITLES, vendorNotificationHref } from "../lib/vendor-notifications";
import { sellerOrderPaidPushMessage } from "../lib/seller-push";
import { onlineSplitLine, onlineSplitText } from "../lib/order-online-split";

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
  // EPOINT-HARDEN-1 (G5): the several-stores branch now REPLACES the checkout entry too (router.replace).
  assert.ok(at('if(!payStoreOrderId){router.replace("/orders/"+data.order.id);router.refresh();return}') < replace);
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
  // The progress e-mail already sent "#AB12CD34": unchanged. (EPOINT-FIX-1 G7/G4 tests follow at the end of the file.)
  assert.ok(mailText("CUSTOMER_ORDER_PROGRESS", { event: "CONFIRMED", orderRef: short, storeName: "Mağaza A", orderUrl: "" }).includes(`Sifariş ${short} — Mağaza A.`));
});

// ------------------------------------------------------------------------------------------- (G7/G4) payment received

const ORDER_ID = "cmz4k2abc0001xyzqrs7t8uvw";
type Row = { status: string; storeOrderStatus: string; orderStatus: string; extraEmail: string | null; verified: boolean; sellerEmail: string | null; customerEmail: string };
const baseRow: Row = { status: "PENDING", storeOrderStatus: "NEW", orderStatus: "PENDING", extraEmail: "orders@store.example", verified: true, sellerEmail: "seller@store.example", customerEmail: "buyer@example.test" };
const money = (value: string) => ({ toFixed: (digits: number) => Number(value).toFixed(digits) });

/** A fake transaction client: one payment, savepoint statements, outbox rows keyed by event key, notifications. */
function fakeTx(row: Row = baseRow) {
  const sql: string[] = [], queued: Array<{ eventKey: string; recipient: string; template: string; payload: Record<string, unknown> }> = [], notifications: Array<{ userId: string; storeId: string; title: string; body: string }> = [];
  const tx = {
    $executeRawUnsafe: async (query: string) => { sql.push(query); return 0; },
    payment: {
      findUnique: async () => ({
        id: "payA", orderId: ORDER_ID, amount: money("1.00"), storeOrderId: "soA",
        order: { status: row.orderStatus, user: { email: row.customerEmail } },
        storeOrder: { id: "soA", status: row.storeOrderStatus, storeId: "storeA", store: { name: "Mağaza A", notificationEmail: row.extraEmail, notificationEmailVerifiedAt: row.verified ? new Date() : null, vendor: row.sellerEmail ? { user: { id: "sellerUser", email: row.sellerEmail } } : null } },
      }),
    },
    notification: { create: async ({ data }: { data: { userId: string; storeId: string; title: string; body: string } }) => { notifications.push(data); return data; } },
    emailOutbox: {},
  };
  const enqueue = async (_client: unknown, input: { eventKey: string; recipient: string; template: string; payload: Record<string, unknown> }) => {
    if (!queued.some((entry) => entry.eventKey === input.eventKey)) queued.push(input); // the outbox's dedupe key
  };
  return { tx, sql, queued, notifications, enqueue };
}

const PAID_AT = new Date("2026-12-10T10:35:00.000Z"); // 14:35 in Baku

test("(G7/G4) PAID: one customer e-mail, one seller e-mail per address, one notification, one push", async () => {
  const f = fakeTx();
  const result = await queuePaymentPaidNotices(f.tx as never, { paymentId: "payA", storeOrderId: "soA", transaction: "te000000001", paidAt: PAID_AT }, { enqueue: f.enqueue as never, log: () => assert.fail("no log on success") });
  assert.equal(result.state, "QUEUED");
  assert.deepEqual(f.sql, ["SAVEPOINT payment_paid_notices", "RELEASE SAVEPOINT payment_paid_notices"]);
  assert.deepEqual(f.queued.map((entry) => [entry.eventKey, entry.recipient, entry.template]), [
    [paymentPaidCustomerEventKey("payA"), "buyer@example.test", "CUSTOMER_PAYMENT_RECEIVED"],
    [paymentPaidSellerEventKey("payA", "seller@store.example"), "seller@store.example", "SELLER_ORDER_PAID"],
    [paymentPaidSellerEventKey("payA", "orders@store.example"), "orders@store.example", "SELLER_ORDER_PAID"],
  ]);
  assert.deepEqual(f.queued[0].payload, { orderRef: "RS7T8UVW", storeName: "Mağaza A", amount: "1.00", paidAt: "10.12.2026, 14:35", transaction: "te000000001" });
  assert.deepEqual(f.queued[1].payload, { orderRef: "RS7T8UVW", storeName: "Mağaza A" }, "seller-side facts only");
  const body = "Mağaza A: sifariş №RS7T8UVW üçün ödəniş daxil oldu. Sifarişi hazırlaya bilərsiniz.";
  assert.deepEqual(f.notifications, [{ userId: "sellerUser", storeId: "storeA", title: "Sifariş ödənildi", body }]);
  assert.deepEqual(result.push, { storeId: "storeA", paymentId: "payA", body });
  // An unverified extra address gets nothing.
  const g = fakeTx({ ...baseRow, verified: false });
  await queuePaymentPaidNotices(g.tx as never, { paymentId: "payA", storeOrderId: "soA", transaction: "te1", paidAt: PAID_AT }, { enqueue: g.enqueue as never });
  assert.deepEqual(g.queued.map((entry) => entry.recipient), ["buyer@example.test", "seller@store.example"]);
});

test("(G7/G4) a cancelled store order or order: the customer still gets the proof, the seller is not told to prepare it", async () => {
  for (const row of [{ ...baseRow, storeOrderStatus: "CANCELLED" }, { ...baseRow, orderStatus: "CANCELLED" }]) {
    const f = fakeTx(row);
    const result = await queuePaymentPaidNotices(f.tx as never, { paymentId: "payA", storeOrderId: "soA", transaction: "te1", paidAt: PAID_AT }, { enqueue: f.enqueue as never });
    assert.deepEqual(f.queued.map((entry) => entry.template), ["CUSTOMER_PAYMENT_RECEIVED"]);
    assert.deepEqual(f.notifications, []);
    assert.equal(result.push, null);
  }
});

test("(G7/G4) never blocks the payment: a failure rolls back to the savepoint and logs codes only", async () => {
  const f = fakeTx();
  const lines: string[] = [];
  const result = await queuePaymentPaidNotices(f.tx as never, { paymentId: "payA", storeOrderId: "soA", transaction: "te1", paidAt: PAID_AT }, { enqueue: async () => { throw new TypeError("smtp key missing"); }, log: (line) => lines.push(line) });
  assert.equal(result.state, "FAILED");
  assert.equal(result.push, null);
  assert.deepEqual(f.sql, ["SAVEPOINT payment_paid_notices", "ROLLBACK TO SAVEPOINT payment_paid_notices"]);
  assert.deepEqual(lines.map((line) => JSON.parse(line)), [{ event: "epoint.split.paid_notices_failed", code: "TypeError", storeOrderId: "soA" }]);
  assert.doesNotMatch(lines.join(""), /smtp key|buyer@|seller@|te1/);
});

test("(G7) the customer e-mail: the owner's subject and five lines, exactly", () => {
  const payload = customerPaymentPayload({ orderId: ORDER_ID, storeName: "Mağaza A", amount: "1.00", paidAt: PAID_AT, transaction: "te000000001" }) as Record<string, string | number | boolean | null>;
  const mail = buildTransactionalEmail("CUSTOMER_PAYMENT_RECEIVED", payload, FROM, "buyer@example.test", "<m2@example.test>");
  assert.equal(mail.subject, "Ödənişiniz qəbul edildi");
  const text = String(mail.text);
  const expected = ["Sifariş #RS7T8UVW — Mağaza A.", "Ödənilən məbləğ: 1.00 AZN", "Ödəniş tarixi: 10.12.2026, 14:35", "Epoint əməliyyat nömrəsi: te000000001", "Çatdırılma haqqı bu ödənişə daxil deyil."];
  let at = -1;
  for (const line of expected) { const next = text.indexOf(line); assert.ok(next > at, line); at = next; }
  assert.deepEqual(PAYMENT_PAID_TEXT.customerLines({ orderRef: "RS7T8UVW", storeName: "Mağaza A", amount: "1.00 AZN", date: "10.12.2026, 14:35", transaction: "te000000001" }), expected);
  assert.equal(formatOrderDateTime(PAID_AT), "10.12.2026, 14:35");
  // The HTML part escapes the store name.
  const html = String(buildTransactionalEmail("CUSTOMER_PAYMENT_RECEIVED", { ...payload, storeName: "<b>X</b>" }, FROM, "buyer@example.test", "<m3@example.test>").html);
  assert.ok(html.includes("&lt;b&gt;X&lt;/b&gt;") && !html.includes("<b>X</b>"));
});

test("(G4) the seller e-mail, notification and push: title \"Sifariş ödənildi\", the owner's body", () => {
  const mail = buildTransactionalEmail("SELLER_ORDER_PAID", sellerPaidPayload({ orderId: ORDER_ID, storeName: "Mağaza A" }) as Record<string, string>, FROM, "seller@store.example", "<m4@example.test>");
  assert.equal(mail.subject, "Sifariş ödənildi");
  assert.ok(String(mail.text).startsWith("Mağaza A: sifariş №RS7T8UVW üçün ödəniş daxil oldu. Sifarişi hazırlaya bilərsiniz."));
  assert.equal(VENDOR_NOTIFICATION_TITLES.orderPaid, "Sifariş ödənildi");
  assert.equal(vendorNotificationHref("storeA", "Sifariş ödənildi", true), "/vendor/storeA/orders");
  assert.deepEqual(sellerOrderPaidPushMessage("storeA", "payA", "body"), { title: "Sifariş ödənildi", body: "body", url: "/vendor/storeA/orders", tag: "seller-order-paid:payA" });
});

/** A fake PrismaClient for the real settlement store: one locked payment row, audit rows. */
function fakeDb() {
  const payment = { id: "payA", orderId: ORDER_ID, storeOrderId: "soA", status: "PENDING", amount: money("1.00"), currency: "AZN", providerReference: "te000000001" as string | null, sellerAmount: money("0.90") };
  const audits: string[] = [];
  const tx = {
    $queryRaw: async () => [{ id: payment.id }],
    // EPOINT-HARDEN-1 addendum: the PAID write also touches the store order's "updatedAt" (seller API sync).
    $executeRaw: async () => 1,
    payment: {
      findUnique: async () => ({ ...payment, storeOrder: { status: "NEW" }, order: { status: "PENDING" } }),
      update: async ({ data }: { data: { status?: string; providerReference?: string | null } }) => { Object.assign(payment, data); return payment; },
    },
    auditLog: { create: async ({ data }: { data: { action: string } }) => { audits.push(data.action); return data; }, findFirst: async ({ where }: { where: { action: string } }) => (where.action === "EPOINT_SPLIT_ATTEMPT_STARTED" ? { metadata: { amountMode: "sum" } } : null) },
  };
  return { db: { $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) }, payment, audits };
}

test("(G7/G4) a double callback: PAID once, the notices are queued once and the push is scheduled once", async () => {
  const f = fakeDb();
  const queueCalls: string[] = [], pushes: PaidPush[] = [];
  let committed = false;
  const notices: PaidNoticeDeps = {
    queue: async (_tx, input) => { queueCalls.push(`${input.paymentId}:${input.storeOrderId}:${input.transaction}`); assert.equal(committed, false, "queued inside the transaction"); return { state: "QUEUED", customerEmails: 1, sellerEmails: 1, notifications: 1, push: { storeId: "storeA", paymentId: input.paymentId, body: "b" } }; },
    schedulePush: (push) => { pushes.push(push); },
  };
  const store = prismaSplitSettlementStore({ $transaction: async (work: never) => { const out = await f.db.$transaction(work); committed = true; return out; } } as never, notices);
  const result = { paymentId: "payA", transaction: "te000000001", providerStatus: "success" as const, amount: "1.00", currency: "AZN", operationCode: "100" };
  const first = await settleSplitResult(store, result, () => undefined);
  const second = await settleSplitResult(store, result, () => undefined);
  assert.deepEqual([first.type, second.type], ["set", "unchanged"]);
  assert.equal(f.payment.status, "PAID");
  assert.deepEqual(queueCalls, ["payA:soA:te000000001"]);
  assert.deepEqual(pushes, [{ storeId: "storeA", paymentId: "payA", body: "b" }]);
  assert.deepEqual(f.audits, ["EPOINT_SPLIT_PAID"]);
});

test("(G7/G4) a declined try or a refund never sends a \"payment received\" notice", async () => {
  const f = fakeDb();
  const calls: string[] = [];
  const notices: PaidNoticeDeps = { queue: async () => { calls.push("queue"); return { state: "QUEUED", customerEmails: 0, sellerEmails: 0, notifications: 0, push: null }; }, schedulePush: () => calls.push("push") };
  const store = prismaSplitSettlementStore(f.db as never, notices);
  await settleSplitResult(store, { paymentId: "payA", transaction: "te000000001", providerStatus: "failed", amount: "1.00", currency: "AZN" }, () => undefined);
  assert.equal(f.payment.status, "PENDING");
  assert.deepEqual(calls, []);
  f.payment.status = "PAID"; f.payment.providerReference = "te000000001";
  await settleSplitResult(store, { paymentId: "payA", transaction: "te000000001", providerStatus: "returned", amount: "1.00", currency: "AZN" }, () => undefined);
  assert.equal(f.payment.status, "REFUNDED");
  assert.deepEqual(calls, []);
});

test("(G7/G4) wiring: the hook is in the store's PAID write only; the Epoint core is not touched", () => {
  const store = read("lib/payments/epoint-split-store.ts");
  // EPOINT-HARDEN-1 (G7): the instant is kept in `paidAt` so the PAID audit row gets the same one (same hook, same place).
  // EPOINT-HARDEN-1 addendum: + the store-order touch (seller API sync) right before, inside the same block.
  assert.match(store, /if \(to === "PAID"\) \{[\s\S]{0,700}?paidAt = new Date\(\);\s+after\.push = \(await paidNotices\.queue\(tx, \{ paymentId, storeOrderId: payment\?\.storeOrderId \?\? null, transaction, paidAt \}\)\)\.push;\s+\}/);
  assert.match(store, /if \(after\.push\) paidNotices\.schedulePush\(after\.push\);\s+return result;/);
  assert.doesNotMatch(read("lib/payments/epoint-split.ts"), /paid-notices|PaidNotice|queuePaymentPaidNotices/);
  assert.doesNotMatch(read("lib/payment-paid-notices.ts"), /process\.env|console\.info/);
});

// ------------------------------------------------------------------------------------------------ (G8) the split line

test("(G8) the owner's line: goods paid online, delivery to the courier", () => {
  // EPOINT-HARDEN-1 (owner, 2026-12-13): new wording "Çatdırılmada ödənilən", no line for a free delivery, and only
  // for goods that can be paid online (no split refusal, an Epoint ID). Full cases: scripts/epoint-harden-1.test.ts.
  assert.equal(onlineSplitText("20.00", "4.00"), "Onlayn ödənilən: 20.00 ₼ · Çatdırılmada ödənilən: 4.00 ₼");
  assert.equal(onlineSplitText(new Prisma.Decimal("1.5"), "2"), "Onlayn ödənilən: 1.50 ₼ · Çatdırılmada ödənilən: 2.00 ₼");
  const payments = [{ amount: "20.00", storeOrderId: "soA", status: "PENDING", splitRefusal: null, splitUser: "i000000002" }, { amount: "7.00", storeOrderId: "soB", status: "PENDING", splitRefusal: null, splitUser: "i000000003" }];
  assert.equal(onlineSplitLine(true, payments, { id: "soA", deliveryFee: "4.00" }), "Onlayn ödənilən: 20.00 ₼ · Çatdırılmada ödənilən: 4.00 ₼");
  assert.equal(onlineSplitLine(true, payments, { id: "soB", deliveryFee: null }), null, "no delivery fee: no line");
  assert.equal(onlineSplitLine(false, payments, { id: "soA", deliveryFee: "4.00" }), null, "Epoint off: no line");
  assert.equal(onlineSplitLine(true, [{ amount: "24.00", storeOrderId: null }], { id: "soA", deliveryFee: "4.00" }), null, "an older whole-order payment: no line");
});

test("(G8) the order page renders the line under each store's amounts, decided on the server", () => {
  const page = read("app/(customer)/orders/[orderId]/page.tsx");
  assert.match(page, /const epointEnabled=Boolean\(readEpointConfig\(\)\);/);
  assert.match(page, /\{deliveryConfirmed\.has\(group\.id\)&&<p data-delivery-confirmed=""[^>]*>\{DELIVERY_TEXT\.confirmedCustomer\}<\/p>\}\{\/\* EPOINT-FIX-1 \(G8\)[^}]*\*\/\}\{onlineSplitLine\(epointEnabled,order\.payments,group\)&&<p data-order-online-split="" className="mt-1">\{onlineSplitLine\(epointEnabled,order\.payments,group\)\}<\/p>\}/);
});
