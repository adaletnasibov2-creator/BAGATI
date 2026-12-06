import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildTransactionalEmail } from "@/lib/email-templates";
import { customerOrderConfirmedPayload } from "@/lib/customer-order-email";

const FROM = "BAGATI <noreply@shopbagati.com>";
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

const order = {
  id: "order_1",
  total: "62.90",
  storeOrders: [
    { items: [
      { productName: "Köynək", variantName: "Qara / M", variantOptions: { Ölçü: "M", Rəng: "Qara" }, quantity: 2 },
      { productName: "Gümüş üzük", variantName: null, variantOptions: null, quantity: 1 },
    ] },
    { items: [{ productName: "Ayaqqabı", variantName: "Yay modeli", variantOptions: { "Ayaqqabı ölçüsü": "38" }, quantity: 1 }] },
  ],
};

test("payload: order number and total as before, plus every product line of every store with its size (no prices)", () => {
  const payload = customerOrderConfirmedPayload(order);
  assert.equal(payload.orderRef, "order_1");
  assert.equal(payload.total, 62.9);
  assert.equal(payload.itemLines, "Köynək (Ölçü: M · Rəng: Qara) × 2\nGümüş üzük × 1\nAyaqqabı (Yay modeli · Ayaqqabı ölçüsü: 38) × 1");
  assert.doesNotMatch(String(payload.itemLines), /₼|AZN/, "D7: no line prices");
});

test("rendered e-mail: E1 'Məhsullar:' then E2 '• … × N' lines, between the order line and the total", () => {
  const mail = buildTransactionalEmail("CUSTOMER_ORDER_CONFIRMED", customerOrderConfirmedPayload(order), FROM, "b@x.az", "m1");
  assert.equal(mail.subject, "Sifarişiniz BAGATI-da qeydə alındı");
  const text = String(mail.text);
  const at = (part: string) => { const index = text.indexOf(part); assert.ok(index >= 0, part); return index; };
  assert.ok(at("Sifariş #order_1 yaradıldı.") < at("Məhsullar:"));
  assert.ok(at("Məhsullar:") < at("• Köynək (Ölçü: M · Rəng: Qara) × 2"));
  assert.ok(at("• Gümüş üzük × 1") < at("• Ayaqqabı (Yay modeli · Ayaqqabı ölçüsü: 38) × 1"));
  assert.ok(at("• Ayaqqabı (Yay modeli · Ayaqqabı ölçüsü: 38) × 1") < at("Məbləğ: 62.90 AZN"));
  assert.ok(at("Məbləğ: 62.90 AZN") < at("Sifarişinizin statusu dəyişdikdə sizə məlumat göndəriləcək."));
  assert.match(String(mail.html), /Məhsullar:/);
  assert.match(String(mail.html), /Köynək \(Ölçü: M · Rəng: Qara\) × 2/);
});

test("a row queued before this change (no itemLines) keeps the old three lines exactly", () => {
  const mail = buildTransactionalEmail("CUSTOMER_ORDER_CONFIRMED", { orderRef: "old_1", total: 10 }, FROM, "b@x.az", "m2");
  const text = String(mail.text);
  assert.doesNotMatch(text, /Məhsullar:|•/);
  assert.match(text, /Sifariş #old_1 yaradıldı\.\n\nMəbləğ: 10\.00 AZN\n\nSifarişinizin statusu dəyişdikdə sizə məlumat göndəriləcək\./);
});

test("a product name or option cannot add a line or markup to the e-mail", () => {
  const payload = customerOrderConfirmedPayload({ id: "o", total: 1, storeOrders: [{ items: [{ productName: "A\r\nBcc: evil@x.az", variantName: null, variantOptions: { Ölçü: "<b>M</b>\nX" }, quantity: 1 }] }] });
  assert.doesNotMatch(String(payload.itemLines), /[\r\n]/);
  const mail = buildTransactionalEmail("CUSTOMER_ORDER_CONFIRMED", payload, FROM, "b@x.az", "m3");
  assert.doesNotMatch(String(mail.html), /<b>M<\/b>/, "escaped in HTML");
});

test("the checkout queues the new payload from the created order (items carry the snapshot)", () => {
  const route = read("app/api/orders/route.ts");
  assert.match(route, /template:"CUSTOMER_ORDER_CONFIRMED",payload:customerOrderConfirmedPayload\(created\)\}\);/);
  assert.match(route, /include:\{storeOrders:\{include:\{store:\{[^]*?\},items:true\}\}/);
});
