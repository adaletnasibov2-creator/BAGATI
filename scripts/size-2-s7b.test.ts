import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { nameRepeatsOptions, orderLineVariantText, productNameWithVariant } from "@/lib/order-line-variant";
import { orderEmailItemLines } from "@/lib/seller-order-emails";
import { sellerOrdersCsvRows, type SellerExportOrder } from "@/lib/seller-orders-export";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

test("D6: an editor-made name (option values joined by ' / ') is left out; order, case and Unicode form ignored", () => {
  assert.equal(nameRepeatsOptions("Qara / M", { Rəng: "Qara", Ölçü: "M" }), true);
  // jsonb sorts keys: the snapshot can read Ölçü before Rəng.
  assert.equal(nameRepeatsOptions("Qara / M", { Ölçü: "M", Rəng: "Qara" }), true);
  assert.equal(nameRepeatsOptions("qara / m", { Rəng: "Qara", Ölçü: "M" }), true);
  assert.equal(nameRepeatsOptions("42", { Ölçü: 42 }), true);
  assert.equal(nameRepeatsOptions("İsti / XL", { Rəng: "İsti", Ölçü: "XL" }), true);
  // Not repeated: a free name, fewer or more parts, other values, no options.
  assert.equal(nameRepeatsOptions("Yay modeli", { Ölçü: "M" }), false);
  assert.equal(nameRepeatsOptions("Qara", { Rəng: "Qara", Ölçü: "M" }), false);
  assert.equal(nameRepeatsOptions("Qara / M / Pambıq", { Rəng: "Qara", Ölçü: "M" }), false);
  assert.equal(nameRepeatsOptions("Qara / L", { Rəng: "Qara", Ölçü: "M" }), false);
  assert.equal(nameRepeatsOptions("Qara / M", null), false);
  assert.equal(nameRepeatsOptions("", {}), false);
});

test("order line text: options only for an editor-made name; a free name stays in front; old lines unchanged", () => {
  assert.equal(orderLineVariantText({ variantName: "Qara / M", variantOptions: { Ölçü: "M", Rəng: "Qara" } }), "Ölçü: M · Rəng: Qara");
  assert.equal(orderLineVariantText({ variantName: "Yay modeli", variantOptions: { Ölçü: "M" } }), "Yay modeli · Ölçü: M");
  assert.equal(orderLineVariantText({ variantName: "Qara / M", variantOptions: null }), "Qara / M");
  assert.equal(orderLineVariantText({ variantName: null, variantOptions: null, variant: { name: "Köhnə" } }), "Köhnə");
  assert.equal(orderLineVariantText({ variantName: null, variantOptions: null }), "");
});

test("E3 return e-mail format: 'Name (variant)', just the name without a variant", () => {
  assert.equal(productNameWithVariant("Köynək", { variantName: "Qara / M", variantOptions: { Rəng: "Qara", Ölçü: "M" } }), "Köynək (Rəng: Qara · Ölçü: M)");
  assert.equal(productNameWithVariant("Gümüş üzük", { variantName: null, variantOptions: null }), "Gümüş üzük");
});

test("order e-mail lines (shared by the seller e-mail and, in S7b-2, the buyer e-mail)", () => {
  assert.equal(orderEmailItemLines([
    { productName: "Köynək", variantName: "Qara / M", variantOptions: { Rəng: "Qara", Ölçü: "M" }, quantity: 2 },
    { productName: "Kitab", variantName: null, variantOptions: null, quantity: 1 },
  ]), "Köynək (Rəng: Qara · Ölçü: M) × 2\nKitab × 1");
});

test("seller orders CSV: the variant column prints the shared text (size included)", () => {
  const order: SellerExportOrder = {
    id: "so1", status: "NEW", subtotal: 50, deliveryFee: 0, createdAt: new Date("2026-12-01T10:00:00Z"),
    order: { id: "order-abcdefgh", addressSnapshot: {}, user: null },
    items: [{ productName: "Köynək", variantName: "Qara / M", variantOptions: { Rəng: "Qara", Ölçü: "M" }, quantity: 1, unitPrice: 50 }],
  };
  const { rows } = sellerOrdersCsvRows([order]);
  assert.equal(rows[0][3], "Köynək");
  assert.equal(rows[0][4], "Rəng: Qara · Ölçü: M");
  assert.match(read("lib/seller-orders-export.ts"), /items: \{ select: \{ productName: true, variantName: true, variantOptions: true,/);
});

test("every order-line place uses the shared helper; none prints the bare variantName any more", () => {
  const places: Array<[string, RegExp]> = [
    ["components/customer-returns.tsx", /orderLineVariantText\(item\.orderItem\)/],
    ["components/vendor-returns.tsx", /orderLineVariantText\(item\.orderItem\)/],
    ["app/admin/_sections/returns.tsx", /orderLineVariantText\(r\.orderItem\)/],
    ["lib/admin-list-export.ts", /orderLineVariantText\(r\.orderItem\)/],
    ["lib/seller-orders-export.ts", /orderLineVariantText\(item\)/],
    ["app/vendor/[storeId]/orders/[storeOrderId]/page.tsx", /const variant = orderLineVariantText\(item\);/],
    ["lib/seller-order-emails.ts", /orderLineVariantText\(\{ variantName:/],
  ];
  for (const [path, pattern] of places) {
    const source = read(path);
    assert.match(source, pattern, path);
    assert.doesNotMatch(source, /variantName \? ` · \$\{|variantName\?` · \$\{|item\.variantName \?\? ""/, `${path}: no bare variant name`);
  }
  assert.match(read("components/customer-returns.tsx"), /orderLineVariantText\(item\) \? ` · \$\{orderLineVariantText\(item\)\}` : ""/, "return picker");
});

test("the APIs send the snapshot options; the three return e-mails carry 'Name (variant)' (E3)", () => {
  const account = read("app/api/account/returns/route.ts");
  assert.match(account, /orderItem: \{ select: \{ productName: true, variantName: true, variantOptions: true,/);
  assert.match(account, /select: \{ id: true, productName: true, variantName: true, variantOptions: true, quantity: true/);
  assert.match(account, /productName: productNameWithVariant\(orderItem\.productName, orderItem\)/);
  const vendor = read("app/api/vendor/[storeId]/returns/route.ts");
  assert.match(vendor, /variantName: true, variantOptions: true, productName: true/);
  assert.match(vendor, /productName: productNameWithVariant\(current\.orderItem\.productName, current\.orderItem\)/);
  const admin = read("app/api/admin/returns/route.ts");
  assert.match(admin, /orderItem: \{ select: \{ productName: true, variantName: true, variantOptions: true, quantity: true, lineTotal: true \} \}/);
  assert.match(admin, /orderItem: \{ select: \{ productName: true, variantName: true, variantOptions: true \} \}/);
  assert.match(admin, /productName: productNameWithVariant\(details\.orderItem\.productName, details\.orderItem\)/);
  assert.match(read("app/admin/_sections/returns.tsx"), /orderItem:\{select:\{productName:true,variantName:true,variantOptions:true,/);
  assert.match(read("lib/admin-list-export.ts"), /orderItem: \{ select: \{ productName: true, variantName: true, variantOptions: true, quantity: true \} \}/);
});

test("the unreachable orders block of vendor-section is gone (orders render VendorOrders)", () => {
  const section = read("components/vendor-section.tsx");
  assert.match(section, /if\(section==="orders"\)return <VendorOrders storeId=\{storeId\}\/>;/);
  assert.equal(section.split('if(section==="orders")').length - 1, 1);
  assert.doesNotMatch(section, /allowedVendorOrderTransitions|Çatdırılma məlumatını yadda saxla/);
});
