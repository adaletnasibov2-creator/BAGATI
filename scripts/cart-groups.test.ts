/**
 * CART-GROUPS (audit, 2026-11-20): the cart and the checkout already group a multi-store cart by store, and the
 * checkout shows the same per-store subtotal / delivery / total that order creation stores. These tests pin that, so
 * a later change cannot silently make the page and the order disagree. The browser check (3 stores, one scratch
 * order) is in release-output/cart-groups/.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { calculateEffectivePrice } from "../lib/promotion-pricing";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

test("cart page: one card per store (store link, its items, the store's item subtotal), grand total in the summary", () => {
  const cart = read("components/cart-page-client.tsx");
  assert.match(cart, /const group = map\.get\(item\.product\.store\.id\) \?\? \{ store: item\.product\.store, items: \[\] \}/, "grouped by store id");
  assert.match(cart, /<section key=\{group\.store\.id\} data-cart-store=""/);
  assert.match(cart, /<Link href=\{`\/stores\/\$\{group\.store\.id\}`\}[^>]*>\{group\.store\.name\}<\/Link>/);
  // CART-POLISH (owner decision): the top "Mağaza üzrə cəm" line is removed; each card ends with "Mağaza cəmi:".
  assert.doesNotMatch(cart, /Mağaza üzrə cəm/);
  assert.match(cart, /<span>Mağaza cəmi:<\/span><span>\{money\(group\.goodsCents \/ 100\)\}<\/span>/);
  assert.match(cart, /\{groups\.length\} mağazadan məhsullar<\/p>/);
  // Updated consciously by CART-DELIVERY (owner decision 2026-11-20): the cart now shows each store's delivery and a
  // total including delivery, /api/cart returns the two delivery settings, and the misleading note
  // "Çatdırılma xərci ünvan və sifariş təsdiqi mərhələsində dəqiqləşdiriləcək." is gone (scripts/cart-delivery.test.ts).
  assert.doesNotMatch(cart, /Çatdırılma xərci ünvan və sifariş təsdiqi mərhələsində dəqiqləşdiriləcək\./);
  // DELIVERY-OUT-OF-PAYMENT-1 (owner rule 2026-12-15): the total is the goods only again; the fee is not even read.
  assert.doesNotMatch(read("app/api/cart/route.ts"), /deliveryFee/);
});

test("checkout page and order creation use the same price helper, grouped by store; delivery is never part of an amount", () => {
  const page = read("app/(customer)/checkout/page.tsx");
  const route = read("app/api/orders/route.ts");
  for (const [name, source] of [["checkout page", page], ["POST /api/orders", route]] as const) {
    assert.match(source, /calculateVariantEffectivePrice\(\{productPrice:/, `${name}: effective unit price`);
    assert.doesNotMatch(source, /calculateStoreDelivery|store\.deliveryFee|deliveryFee:true/, `${name}: no delivery fee`);
  }
  assert.match(page, /const total=stores\.reduce\(\(sum,store\)=>sum\+store\.subtotal,0\);/);
  assert.match(route, /return \{storeId,subtotal:storeSubtotal,lines\};/);
  assert.match(route, /const total=subtotal,noDeliveryFee=new Prisma\.Decimal\(0\);/);
  const form = read("components/checkout-form.tsx");
  assert.match(form, /Məhsullar: \{formatPrice\(store\.subtotal\)\}/); // PRICE-SYMBOL-1: "42.90 ₼" via lib/price.ts (was "… AZN")
  assert.match(form, /<CartSummary subtotal=\{total\.toFixed\(2\)\} total=\{total\.toFixed\(2\)\} totalLabel="Sifarişin cəmi"\/>/);
});

test("campaign prices are rounded to 2 decimals, so the cart's 2-decimal price equals the unit price the order stores", () => {
  // 33.33 − 15 % = 28.3305 → stored and shown as 28.33 (ROUND_HALF_UP in lib/promotion-pricing.ts).
  const promotion = { id: "p", name: "Kampaniya", isActive: true, startsAt: new Date(0), endsAt: new Date(8.64e15), discountType: "PERCENT", discountValue: new Prisma.Decimal("15"), storeId: null };
  const effective = calculateEffectivePrice(new Prisma.Decimal("33.33"), null, [promotion as never], new Date());
  assert.equal(effective.promotion?.name, "Kampaniya", "the campaign applies");
  assert.equal(effective.unitPrice.toString(), "28.33");
  assert.equal(effective.unitPrice.toFixed(2), "28.33", "the cart API's effectivePrice string is the same value");
});

test("the cart and checkout files hold no limit number (500 or 1500 AZN) of their own (the Epoint limit lives in lib/payments)", () => {
  // EPOINT-B3 (E) added the limit and its one approved sentence in lib/payments/store-goods-limit.ts, active only while
  // Epoint is enabled. These files still carry no number of their own: they show what the library gives them.
  for (const path of ["components/cart-page-client.tsx", "components/checkout-form.tsx", "app/(customer)/checkout/page.tsx", "components/cart-summary.tsx", "lib/delivery-cents.ts", "lib/cart-item-availability.ts", "app/api/cart/route.ts"]) {
    assert.doesNotMatch(read(path), /\b1?500\b/, path);
  }
});
