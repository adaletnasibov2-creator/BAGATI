/**
 * DELIVERY-OUT-OF-PAYMENT-1, hard rules (owner, 2026-12-15): the customer pays online ONLY the goods. No delivery fee is
 * known, shown, added or stored; the courier is paid at delivery. Below the store's free limit one tick is required, and
 * the tick never changes an amount. Pure: no database, no network.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { CheckoutForm } from "../components/checkout-form";
import { AUDIT_ACTION_LABELS } from "../lib/audit-action-labels";
import { customerOrderConfirmedPayload } from "../lib/customer-order-email";
import { checkDeliveryConfirmations, confirmedDeliveryStoreOrderIds, DELIVERY_CONFIRMED_AUDIT, deliveryConfirmationAuditRows } from "../lib/delivery-confirmation";
import { DELIVERY_TEXT, deliveryRuleLine, hasStoredDeliveryFee, needsDeliveryConfirmation, NEW_STORE_FREE_DELIVERY_LIMIT } from "../lib/delivery-text";
import { buildTransactionalEmail, type EmailPayload, type EmailTemplate } from "../lib/email-templates";
import type { EpointConfig } from "../lib/payments/epoint-config";
import { buildEpointSplitPayload } from "../lib/payments/epoint-split";
import { storeOrderPaymentRows } from "../lib/payments/store-order-payments";
import { sellerOrderEmailPayload } from "../lib/seller-order-emails";
import { storeOrderTotal } from "../lib/vendor-order-view";

(globalThis as { React?: typeof React }).React = React;
const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const D = (value: string | number) => new Prisma.Decimal(value);

test("texts: exactly the owner-approved wording, and no text holds a fee amount", () => {
  const T = DELIVERY_TEXT;
  assert.equal(T.notice, "Çatdırılma ödənişə daxil deyil. Mağaza sizinlə əlaqə saxlayacaq. Çatdırılma haqqı varsa, onu çatdırılma zamanı kuryerə ödəyirsiniz."); // T1
  assert.equal(T.rule("50.00"), "50.00 ₼ və yuxarı sifarişdə çatdırılma pulsuzdur"); // T2
  assert.deepEqual([T.stepKicker, T.stepHeading], ["3-cü addım · Çatdırılma", "Mağaza ilə razılaşdırılır"]); // T4
  assert.deepEqual([T.summaryLabel, T.summaryValue], ["Çatdırılma", "Daxil deyil"]); // T6
  assert.equal(T.confirmLine("1.80", "50.00"), "Məhsullarınız: 1.80 ₼. Pulsuz çatdırılma: 50.00 ₼ və yuxarı. Çatdırılma haqqı onlayn ödənişə daxil deyil, onu çatdırılma zamanı kuryerə ödəyəcəksiniz."); // C1
  assert.equal(T.confirmLabel, "Başa düşdüm, çatdırılma haqqını kuryerə ödəyəcəyəm"); // C2
  assert.equal(T.confirmRequired, "Çatdırılma şərtini oxuyub təsdiqləyin."); // C3
  assert.equal(T.confirmedCustomer, "Çatdırılma haqqını kuryerə ödəyəcəyinizi təsdiqləmisiniz."); // C4
  assert.equal(T.confirmedSeller, "Müştəri çatdırılma haqqını kuryerə ödəyəcəyini təsdiqləyib."); // C5
  assert.equal(AUDIT_ACTION_LABELS[DELIVERY_CONFIRMED_AUDIT], "Çatdırılma şərti təsdiqləndi"); // C6
  assert.equal(T.fieldsHeading, "ÇATDIRILMA ŞƏRTLƏRİ"); // S1
  assert.equal(T.fieldsHint, "Alıcılar bu həddi yalnız məlumat kimi görür, sifarişin məbləği dəyişmir. Həddən aşağı sifarişdə müştəri çatdırılma haqqını kuryerə ödəyir."); // S2
  assert.equal(T.fieldsZeroHint, "Pulsuz çatdırılma yoxdursa, 0 yazın."); // S3
  assert.equal(T.sellerNotice, "Çatdırılma bu məbləğə daxil deyil. Çatdırılma üçün müştəri ilə əlaqə saxlayın."); // S4
  for (const value of Object.values(T)) if (typeof value === "string") assert.doesNotMatch(value, /\d+[.,]\d|₼|AZN|mağazaya ödə/, value);
});

test("rule line: only from the limit; 0, missing or unreadable = no promise", () => {
  assert.equal(deliveryRuleLine(D("50")), "50.00 ₼ və yuxarı sifarişdə çatdırılma pulsuzdur");
  for (const none of [0, "0", D(0), null, undefined, "", "x", "-5"]) assert.equal(deliveryRuleLine(none), null, String(none));
});

test("confirmation is needed only BELOW a limit above 0 (equal, above, limit 0 or no limit: no tick)", () => {
  assert.equal(needsDeliveryConfirmation("49.99", "50.00"), true);
  assert.equal(needsDeliveryConfirmation(D("1.80"), D("50")), true);
  for (const [goods, limit] of [["50.00", "50.00"], ["50.01", "50"], ["1.80", "0"], ["1.80", 0], ["1.80", null], ["1.80", "-5"], ["x", "50"]]) assert.equal(needsDeliveryConfirmation(goods, limit), false, `${goods}/${limit}`);
});

test("server check: one confirmation per store that needs it, with the numbers of now; a missing or stale one refuses", () => {
  const stores = [{ storeId: "A", subtotal: D("3.60"), freeDeliveryThreshold: D("50") }, { storeId: "B", subtotal: D("4.45"), freeDeliveryThreshold: D("30") }, { storeId: "C", subtotal: D("60"), freeDeliveryThreshold: D("50") }, { storeId: "Z", subtotal: D("1"), freeDeliveryThreshold: D("0") }];
  const a = { storeId: "A", goods: "3.60", limit: "50.00" }, b = { storeId: "B", goods: "4.45", limit: "30.00" };
  assert.deepEqual(checkDeliveryConfirmations(stores, [b, a]), [a, b], "two stores need a tick, C and Z do not");
  assert.equal(checkDeliveryConfirmations(stores, [a]), null, "one tick missing");
  assert.equal(checkDeliveryConfirmations(stores, []), null);
  assert.equal(checkDeliveryConfirmations(stores, [a, { ...b, limit: "40.00" }]), null, "the store changed its limit meanwhile");
  assert.equal(checkDeliveryConfirmations(stores, [a, { ...b, goods: "8.90" }]), null, "the cart changed in another tab");
  assert.deepEqual(checkDeliveryConfirmations(stores.slice(2), []), [], "nothing needed, nothing sent");
  assert.deepEqual(checkDeliveryConfirmations(stores.slice(2), [{ storeId: "C", goods: "60.00", limit: "50.00" }]), [], "an unneeded tick is not stored");
});

test("the stored fact: one audit row per store order, no amount to pay and no personal data; read back by store order", async () => {
  const rows = deliveryConfirmationAuditRows("u1", "o1", [{ id: "soA", storeId: "A" }, { id: "soB", storeId: "B" }], [{ storeId: "A", goods: "3.60", limit: "50.00" }]);
  assert.deepEqual(rows, [{ actorId: "u1", action: "CHECKOUT_DELIVERY_CONFIRMED", entityType: "StoreOrder", entityId: "soA", metadata: { orderId: "o1", storeId: "A", goods: "3.60", freeDeliveryLimit: "50.00" } }]);
  let reads = 0;
  const db = { auditLog: { findMany: async (args: { where: object }) => { reads += 1; assert.deepEqual(args.where, { entityType: "StoreOrder", entityId: { in: ["soA", "soB"] }, action: "CHECKOUT_DELIVERY_CONFIRMED" }); return [{ entityId: "soA" }]; } } };
  assert.deepEqual([...await confirmedDeliveryStoreOrderIds(db, ["soA", "soB"])], ["soA"]);
  assert.equal((await confirmedDeliveryStoreOrderIds(db, [])).size, 0); assert.equal(reads, 1, "no read without store orders");
});

const config: EpointConfig = { environment: "sandbox", publicKey: "i000000001", privateKey: "fake", createPaymentUrl: "http://127.0.0.1:1/a", statusUrl: "http://127.0.0.1:1/b", splitRequestUrl: "http://127.0.0.1:1/c", splitAmountMode: "sum", appBaseUrl: "http://127.0.0.1:1" };
const sentToEpoint = (row: ReturnType<typeof storeOrderPaymentRows>[number]) => JSON.parse(Buffer.from(buildEpointSplitPayload(config, { attemptOrderId: "pay1.abc-0123abcd", amount: D(String(row.amount)).toFixed(2), splitAmount: row.sellerAmount!, splitUser: row.splitUser!, orderId: "order1", storeOrderId: row.storeOrderId }).data, "base64").toString("utf8")) as { amount: string; split_amount: string };

test("HARD RULE: payment, Epoint amount, seller share and commission come from the goods only (one and two stores, 1,000 orders)", () => {
  let seed = 20261215;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let run = 0; run < 1000; run++) {
    const stores = Array.from({ length: 1 + (run % 2) }, (_, index) => ({ id: `so${index}`, storeId: `s${index}`, subtotal: D(Math.floor(100 + next() * 49_900)).div(100), commissionRateSnapshot: D("0.1000") }));
    const ids = new Map(stores.map((store) => [store.storeId, "i000000002"]));
    const plain = storeOrderPaymentRows("order1", stores, new Date(0), ids);
    // A stray fee of any size on the store order changes nothing.
    const stray = storeOrderPaymentRows("order1", stores.map((store) => ({ ...store, deliveryFee: D(5), freeDeliveryThreshold: D(1) })), new Date(0), ids);
    assert.deepEqual(stray, plain);
    plain.forEach((row, index) => {
      const goods = stores[index].subtotal, commission = goods.mul("0.1").toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      assert.ok(D(String(row.amount)).eq(goods)); assert.ok(D(row.platformAmount!).eq(commission)); assert.ok(D(row.sellerAmount!).eq(goods.sub(commission)));
      const sent = sentToEpoint(row);
      // EPOINT-SPLIT-AMOUNT-FIX-1: amount is BAGATI's part; both parts together are the goods, never a qəpik more.
      assert.deepEqual([sent.amount, sent.split_amount], [commission.toFixed(2), goods.sub(commission).toFixed(2)]);
      assert.ok(D(sent.amount).add(sent.split_amount).eq(goods));
    });
  }
});

test("HARD RULE: order creation stores total = goods and fee 0, checks the tick before the stock and saves it with the order", () => {
  const route = read("app/api/orders/route.ts");
  assert.match(route, /const total=subtotal,noDeliveryFee=new Prisma\.Decimal\(0\);/);
  assert.equal(route.match(/deliveryFee:noDeliveryFee/g)?.length, 2, "the order and every store order");
  assert.deepEqual(route.match(/deliveryFee\b/g)?.length, 3, "those two and one comment: no store fee is read");
  const at = (text: string) => { const index = route.indexOf(text); assert.ok(index > 0, text); return index; };
  assert.ok(at("const deliveryConfirmed=checkDeliveryConfirmations(") < at('FROM "Inventory" WHERE "id" = $1 FOR UPDATE'), "before any stock row is locked");
  assert.ok(at("await tx.payment.createMany(") < at("await tx.auditLog.create({data})") && at("await tx.auditLog.create({data})") < at("isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted"), "inside the order transaction");
  // The confirmation values are used for the check and the audit row only, never in an amount.
  assert.equal(route.match(/deliveryConfirmed\b/g)?.length, 3);
  assert.match(route, /\[DELIVERY_CONFIRM_REQUIRED\]:DELIVERY_TEXT\.confirmRequired,/);
  // No overselling: the conditional decrement is the same line as before.
  assert.match(route, /tx\.inventory\.updateMany\(\{where:\{id:current\.id,quantity:\{gte:current\.reserved\+row\.item\.quantity\},reserved:current\.reserved\},data:\{quantity:\{decrement:row\.item\.quantity\}\}\}\);if\(changed\.count!==1\)throw new Error\("STOCK_CHANGED"\)/);
});

function files(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => { const path = `${dir}/${name}`; return statSync(join(root, path)).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : []; });
}
test("registry: which files may still name deliveryFee (older orders only); Store.deliveryFee is read and written nowhere", () => {
  const named = [...files("app"), ...files("components"), ...files("lib")].filter((path) => /deliveryFee/i.test(read(path).replace(/hasStoredDeliveryFee/g, ""))).sort();
  assert.deepEqual(named, [
    "app/(customer)/orders/[orderId]/page.tsx", "app/admin/_sections/order-detail.tsx", "app/admin/_sections/refunds.tsx", "app/api/orders/route.ts",
    "app/api/vendor/[storeId]/[section]/route.ts", "app/vendor/[storeId]/orders/[storeOrderId]/page.tsx", "app/vendor/[storeId]/page.tsx", "components/vendor-orders.tsx",
    "lib/delivery-text.ts", "lib/delivery.ts", "lib/email-templates.ts", "lib/order-online-split.ts", "lib/payment-paid-notices.ts", "lib/payments/store-order-payments.ts",
    "lib/seller-api-orders.ts", "lib/seller-order-emails.ts", "lib/seller-orders-export.ts", "lib/vendor-finance.ts", "lib/vendor-order-view.ts",
  ].sort());
  // The store's own column: no select, no form field, no schema field.
  for (const path of ["app/api/cart/route.ts", "app/(customer)/checkout/page.tsx", "app/(customer)/stores/[storeId]/page.tsx", "app/(customer)/products/[productId]/page.tsx", "app/admin/_sections/store-detail.tsx", "app/api/admin/[...resource]/route.ts", "components/vendor-store-profile-editor.tsx", "components/admin-store-profile-form.tsx", "lib/admin-store-profile.ts"]) assert.doesNotMatch(read(path), /deliveryFee/, path);
  // In the seller route the name is left only in the finance read of older STORE ORDERS, never in the profile.
  const seller = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.doesNotMatch(seller, /freeDeliveryThreshold:true,deliveryFee|deliveryFee:deliveryAmountSchema/);
});

test("new stores start with the free limit 0, so no store promises free delivery by default; the form says what 0 means", () => {
  assert.equal(NEW_STORE_FREE_DELIVERY_LIMIT, 0);
  for (const path of ["app/api/admin/vendors/route.ts", "app/api/vendor/stores/route.ts", "app/api/admin/[...resource]/route.ts"]) {
    const source = read(path);
    assert.equal(source.match(/store\.create\(/g)?.length, source.match(/freeDeliveryThreshold: NEW_STORE_FREE_DELIVERY_LIMIT/g)?.length, path);
  }
  const creators = [...files("app"), ...files("lib")].filter((path) => /\bstore\.(create|createMany|upsert)\(/.test(read(path))).sort();
  assert.deepEqual(creators, ["app/api/admin/[...resource]/route.ts", "app/api/admin/vendors/route.ts", "app/api/vendor/stores/route.ts"]);
  assert.match(read("components/vendor-store-profile-editor.tsx"), /\{DELIVERY_TEXT\.fieldsHint\} \{DELIVERY_TEXT\.fieldsZeroHint\}/);
  assert.match(read("components/admin-store-profile-form.tsx"), /hint: `\$\{DELIVERY_TEXT\.fieldsHint\} \$\{DELIVERY_TEXT\.fieldsZeroHint\}`/);
});

const item = (id: string, price: number) => ({ id, productId: id, unavailableReason: null, name: `Məhsul ${id}`, quantity: 1, unitPrice: price, basePrice: price, campaignName: null, lineTotal: price });
function checkout(stores: { id: string; goods: number; limit: string | null; rule?: string | null }[]) {
  const props = { addresses: [{ id: "a1", cityId: "c1", recipientName: "Aysel", phone: "+994551234567", line1: "Nizami 1", line2: null, isDefault: true, latitude: null, longitude: null, city: { name: "Bakı" } }], cities: [{ id: "c1", name: "Bakı" }],
    stores: stores.map((store) => ({ id: store.id, name: `Mağaza ${store.id}`, cityId: "c1", cityName: "Bakı", subtotal: store.goods, deliveryRule: store.rule ?? null, deliveryNote: null, confirmDelivery: store.limit ? { goods: store.goods.toFixed(2), limit: store.limit } : null, items: [item(`i${store.id}`, store.goods)] })),
    total: stores.reduce((sum, store) => sum + store.goods, 0), customerName: "Aysel", email: "a@example.test", epointEnabled: true };
  const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  return renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(CheckoutForm, props as never)));
}
const orderButton = (html: string) => html.match(/<button type="button"[^>]*>Sifarişi təsdiqlə<\/button>/)![0];

test("checkout: below the limit one highlighted line and one tick per store, the order button disabled with a reason", () => {
  const html = checkout([{ id: "A", goods: 1.8, limit: "50.00", rule: "x" }, { id: "B", goods: 4.45, limit: "30.00" }, { id: "C", goods: 60, limit: null, rule: "50.00 ₼ və yuxarı sifarişdə çatdırılma pulsuzdur" }]);
  assert.equal(html.match(/data-delivery-confirm="/g)?.length, 2);
  assert.equal(html.match(/type="checkbox" required=""/g)?.length, 2);
  assert.ok(html.includes(DELIVERY_TEXT.confirmLine("1.80", "50.00")) && html.includes(DELIVERY_TEXT.confirmLine("4.45", "30.00")));
  assert.equal(html.match(/data-delivery-rule=""/g)?.length, 1, "the plain rule only for the store above its limit");
  assert.match(orderButton(html), / disabled=""/); assert.match(orderButton(html), /aria-describedby="checkout-delivery-confirm-hint"/);
  assert.ok(html.includes(`>${DELIVERY_TEXT.confirmRequired}</p>`));
});

test("checkout: no tick when none is needed, and the same total with and without a tick", () => {
  const free = checkout([{ id: "A", goods: 1.8, limit: null }]), ticked = checkout([{ id: "A", goods: 1.8, limit: "50.00" }]);
  assert.doesNotMatch(free, /data-delivery-confirm|type="checkbox"/); assert.doesNotMatch(orderButton(free), / disabled=""/);
  const summary = (html: string) => html.slice(html.indexOf("Sifariş xülasəsi</h2><dl"), html.indexOf("</dl>", html.indexOf("Sifariş xülasəsi</h2><dl")));
  assert.equal(summary(free), summary(ticked)); assert.match(summary(free), /Sifarişin cəmi<\/dt><dd>1\.80 ₼/);
  const source = read("components/checkout-form.tsx");
  assert.match(source, /overGoodsLimit\|\|deliveryUnconfirmed\}/);
  assert.match(source, /const deliveryTickKey=\(store:StoreGroup\)=>store\.confirmDelivery\?`\$\{store\.id\}\|\$\{store\.confirmDelivery\.goods\}\|\$\{store\.confirmDelivery\.limit\}`:"";/, "changed numbers need a new tick");
});

test("order pages: customer, seller and admin show the stored confirmation; the seller keeps the phone", () => {
  assert.match(read("app/(customer)/orders/[orderId]/page.tsx"), /\{deliveryConfirmed\.has\(group\.id\)&&<p data-delivery-confirmed=""[^>]*>\{DELIVERY_TEXT\.confirmedCustomer\}<\/p>\}/);
  const seller = read("app/vendor/[storeId]/orders/[storeOrderId]/page.tsx");
  assert.match(seller, /\{deliveryConfirmed && <p data-delivery-confirmed=""[^>]*>\{DELIVERY_TEXT\.confirmedSeller\}<\/p>\}/);
  assert.match(seller, /buildTelHref\(customerPhone\)/); assert.match(seller, /buildCustomerWhatsAppUrl\(customerPhone, order\.order\.id\)/);
  assert.match(read("app/admin/_sections/order-detail.tsx"), /\{deliveryConfirmed\.has\(group\.id\) && <p data-delivery-confirmed=""[^>]*>\{DELIVERY_TEXT\.confirmedSeller\}<\/p>\}/);
});

test("older orders with a stored fee keep their amounts; new ones are the goods", () => {
  assert.equal(hasStoredDeliveryFee(D("5")), true);
  for (const none of [D(0), "0.00", null, undefined, "x"]) assert.equal(hasStoredDeliveryFee(none), false);
  assert.equal(storeOrderTotal({ subtotal: "20.00", deliveryFee: "5.00" }), 25);
  assert.equal(storeOrderTotal({ subtotal: "20.00", deliveryFee: "0.00" }), 20);
});

const emailText = (template: EmailTemplate, payload: EmailPayload) => String(buildTransactionalEmail(template, payload, "from@example.test", "to@example.test", "<id@example.test>").text);
test("e-mails: goods only + the approved sentence on new orders; rows queued or orders placed before keep their lines", () => {
  const line = { productName: "Fincan", variantName: null, quantity: 1 };
  const buyer = emailText("CUSTOMER_ORDER_CONFIRMED", customerOrderConfirmedPayload({ id: "cmorderabcd1234", total: D("1.80"), storeOrders: [{ items: [line] }] }));
  assert.ok(buyer.includes("Məbləğ: 1.80 AZN") || buyer.includes("Məbləğ: 1.80 ₼"), buyer); assert.ok(buyer.includes(DELIVERY_TEXT.notice));
  assert.ok(!emailText("CUSTOMER_ORDER_CONFIRMED", { orderRef: "cmorderabcd1234", total: 6.8, itemLines: "Fincan × 1" }).includes(DELIVERY_TEXT.notice), "queued before: its total may hold a fee");
  const storeOrder = (deliveryFee: string) => ({ id: "so1", storeId: "s1", subtotal: "20.00", deliveryFee, store: { id: "s1", name: "Gül Evi", vendor: { user: { email: "s@example.test" } } }, items: [line] });
  const now = emailText("SELLER_NEW_ORDER", sellerOrderEmailPayload({ id: "cmorderabcd1234" }, storeOrder("0.00"), "https://example.test"));
  assert.match(now, /Mağaza cəmi: 20\.00/); assert.ok(now.includes(DELIVERY_TEXT.sellerNotice)); assert.doesNotMatch(now, /Ara cəm|Çatdırılma: /);
  const older = emailText("SELLER_NEW_ORDER", sellerOrderEmailPayload({ id: "cmorderabcd1234" }, storeOrder("5.00"), "https://example.test"));
  assert.match(older, /Ara cəm: 20\.00/); assert.match(older, /Çatdırılma: 5\.00/); assert.match(older, /Mağaza cəmi: 25\.00/); assert.ok(!older.includes(DELIVERY_TEXT.sellerNotice));
});
