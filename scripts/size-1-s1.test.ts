/**
 * SIZE-1 S1: the ORDERED size (and colour) is shown from the order's own snapshot (OrderItem.variantName /
 * variantOptions), in the existing "Ölçü: M" / " · " format: checkout review, admin order page, seller order list,
 * seller new-order e-mail, admin product variant table. No new words, no database change.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildTransactionalEmail } from "../lib/email-templates";
import { orderLineVariantText, variantLabel, variantOptionsText } from "../lib/order-line-variant";
import { sellerOrderEmailPayload, type SellerOrderEmailStoreOrder } from "../lib/seller-order-emails";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const FROM = "BAGATI <noreply@shopbagati.com>";

test("option text: the cart / seller-page format; empty keys, values and odd shapes never print", () => {
  assert.equal(variantOptionsText({ Rəng: "Qara", Ölçü: "M" }), "Rəng: Qara · Ölçü: M");
  assert.equal(variantOptionsText({ Ölçü: " 42 " }), "Ölçü: 42");
  assert.equal(variantOptionsText({ Ölçü: "", Rəng: null, "": "x", Material: { nested: 1 } }), "");
  for (const odd of [null, undefined, "M", 42, ["M"]]) assert.equal(variantOptionsText(odd), "", String(odd));
  assert.equal(variantLabel("Qara / M", { Rəng: "Qara", Ölçü: "M" }), "Qara / M · Rəng: Qara · Ölçü: M");
  assert.equal(variantLabel("", { Ölçü: "M" }), "Ölçü: M", "no leading separator");
  assert.equal(variantLabel("Tək ölçü", {}), "Tək ölçü", "no trailing separator");
  assert.equal(variantLabel(null, null), "");
  assert.doesNotMatch(variantLabel(undefined, undefined), /undefined|null/);
});

test("order line: the snapshot wins over a renamed or removed live variant", () => {
  const snapshot = { variantName: "Qara / M", variantOptions: { Rəng: "Qara", Ölçü: "M" } };
  // SIZE-2 D6: the editor-made name repeats the options and is left out of order lines.
  assert.equal(orderLineVariantText({ ...snapshot, variant: { name: "Qara / L (adı dəyişdi)" } }), "Rəng: Qara · Ölçü: M", "renamed");
  assert.equal(orderLineVariantText({ ...snapshot, variant: null }), "Rəng: Qara · Ölçü: M", "removed (variantId set to null)");
  assert.equal(orderLineVariantText({ variantName: "Qara / M", variantOptions: null, variant: { name: "başqa ad" } }), "Qara / M", "snapshot name without options: still the snapshot");
});

test("old orders and products without variants keep their display", () => {
  // A line saved before the snapshot existed: the live variant name, as these screens showed it before.
  assert.equal(orderLineVariantText({ variantName: null, variantOptions: null, variant: { name: "Qırmızı" } }), "Qırmızı");
  // No variant at all: nothing (the callers then print no separator).
  assert.equal(orderLineVariantText({ variantName: null, variantOptions: null, variant: null }), "");
  assert.equal(orderLineVariantText({}), "");
});

const storeOrder = (items: SellerOrderEmailStoreOrder["items"]): SellerOrderEmailStoreOrder => ({
  id: "so_1", storeId: "store_1", subtotal: "40.00", deliveryFee: "5.00",
  store: { id: "store_1", name: "Mağaza", vendor: { user: { email: "s@x.az" } } }, items,
});

test("seller e-mail: the options follow the variant name in the same brackets; lines without options read as before", () => {
  const payload = sellerOrderEmailPayload({ id: "cmwporder0000abcd1234" }, storeOrder([
    { productName: "Köynək", variantName: "Qara / M", variantOptions: { Rəng: "Qara", Ölçü: "M" }, quantity: 2 },
    { productName: "Gümüş üzük", variantName: null, variantOptions: null, quantity: 1 },
    { productName: "Sırğa", variantName: "Qızılı / S", quantity: 1 },
  ]), "https://shopbagati.com");
  // SIZE-2 D6: "Qara / M" repeats the options and is left out; "Qızılı / S" has no options, so the name stays.
  assert.equal(payload.itemLines, "Köynək (Rəng: Qara · Ölçü: M) × 2\nGümüş üzük × 1\nSırğa (Qızılı / S) × 1");
  const mail = buildTransactionalEmail("SELLER_NEW_ORDER", payload, FROM, "s@x.az", "m1");
  assert.match(String(mail.text), /• Köynək \(Rəng: Qara · Ölçü: M\) × 2/); // SIZE-2 D6
  const noisy = sellerOrderEmailPayload({ id: "x" }, storeOrder([{ productName: "A", variantName: null, variantOptions: { Ölçü: "M\r\nBcc: evil@x.az" }, quantity: 1 }]), "https://shopbagati.com");
  assert.doesNotMatch(String(noisy.itemLines), /[\r\n]/, "options cannot add lines");
});

test("seller e-mail: rows already queued render their stored lines unchanged; the oldest rows keep the old wording", () => {
  const queued = { storeName: "Mağaza", orderRef: "ABCD1234", storeOrderRef: "so_1", itemLines: "Sırğa (Qızılı / S) × 2", subtotal: "40.00", deliveryFee: "5.00", total: "45.00", panelUrl: "https://shopbagati.com/vendor/store_1/orders/so_1" };
  const mail = buildTransactionalEmail("SELLER_NEW_ORDER", queued, FROM, "s@x.az", "m1");
  assert.match(String(mail.text), /• Sırğa \(Qızılı \/ S\) × 2\n/);
  assert.doesNotMatch(String(mail.text), /Ölçü/, "nothing added to a stored row");
  const oldest = buildTransactionalEmail("SELLER_NEW_ORDER", { storeName: "Mağaza", orderRef: "o1", storeOrderRef: "so1", total: 45 }, FROM, "s@x.az", "m2");
  assert.equal(oldest.subject, "Mağazanıza yeni sifariş daxil oldu");
  // The new order's lines come with the snapshot: the checkout creates the order with every item field.
  assert.match(read("app/api/orders/route.ts"), /items:true\}\},payments:true\}\}\);/);
});

test("checkout review: the chosen variant under the product name, cart style; nothing for products without variants", () => {
  const form = read("components/checkout-form.tsx");
  assert.ok(form.includes("{orderLineVariantText(item)&&<small data-checkout-item-variant=\"\" className=\"block text-xs text-fg-muted\">{orderLineVariantText(item)}</small>}"));
  assert.ok(form.includes("variantName?:string|null;variantOptions?:unknown;"));
  assert.match(read("app/(customer)/checkout/page.tsx"), /variantName:item\.variant\?\.name\|\|null,variantOptions:item\.variant\?\.options\|\|null/);
});

test("admin order page, seller order list, admin product table: snapshot helper, no live-only variant name left", () => {
  const admin = read("app/admin/_sections/order-detail.tsx");
  assert.ok(admin.includes("{item.productName}{orderLineVariantText(item) ? ` · ${orderLineVariantText(item)}` : \"\"} × {item.quantity}"));
  assert.ok(!admin.includes("item.variant ? ` · ${item.variant.name}`"));
  const list = read("components/vendor-orders.tsx");
  assert.ok(list.includes("${orderLineVariantText(order.items[0]) ? ` · ${orderLineVariantText(order.items[0])}` : \"\"}"));
  assert.ok(!list.includes("order.items[0].variant ? ` · ${order.items[0].variant.name}`"));
  assert.ok(read("app/api/vendor/[storeId]/[section]/route.ts").includes("items:{select:{id:true,productName:true,quantity:true,variantName:true,variantOptions:true,variant:{select:{name:true,options:true,images:true}}"), "the list loads the snapshot (PHOTOS-VIEW-1 F4: and the ordered option's photos)");
  assert.ok(read("app/admin/_sections/product-detail.tsx").includes('{label:"Variant",cell:r=>variantLabel(r.name,r.options)}'));
  // SIZE-2 S7b: the seller order page (and packing slip) now uses the shared helper too.
  assert.match(read("app/vendor/[storeId]/orders/[storeOrderId]/page.tsx"), /const variant = orderLineVariantText\(item\);/);
});
