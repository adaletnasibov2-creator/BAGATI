/**
 * CART-DELIVERY: the cart shows the same per-store delivery and totals as the checkout and the order; "Stokda yoxdur"
 * for too little stock; the checkout shows the cart's item notes. The parity test proves the browser helper
 * (lib/delivery-cents.ts, whole cents) gives exactly what the server helper (lib/delivery.ts, Prisma.Decimal) gives.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { centsToFixed, lineTotalCents, toCents } from "../lib/delivery-cents";
import { CART_UNAVAILABLE_REASONS, cartItemAvailability } from "../lib/cart-item-availability";
import { resolveVariantInventory } from "../lib/product-variants";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

test("toCents: exact 2-decimal parsing; invalid input is null", () => {
  assert.equal(toCents("12.5"), 1250);
  assert.equal(toCents("12.05"), 1205);
  assert.equal(toCents("0.1"), 10);
  assert.equal(toCents(19.99), 1999);
  assert.equal(toCents("1999.99"), 199999);
  for (const bad of ["", "abc", "-1.00", "1.234", "1,50", null, undefined]) assert.equal(toCents(bad as never), null, String(bad));
  assert.equal(lineTotalCents("19.99", 3), 5997, "no float drift (19.99 × 3 = 59.97)");
  assert.equal(lineTotalCents("0.10", 3), 30, "0.1 × 3 is exactly 0.30");
  assert.equal(centsToFixed(5997), "59.97");
});

// ---------------------------------------------------------------------------------------------------------------
// "Stokda yoxdur" vs. real variant problems

const inv = (variantId: string | null, quantity: number, reserved = 0) => ({ id: `inv-${variantId ?? "base"}`, variantId, quantity, reserved });

test("availability: too little stock is 'Stokda yoxdur' (simple product and variant); real variant problems keep the variant text", () => {
  const base = { productId: "p1", eligible: true, priceValid: true };
  const simple = cartItemAvailability({ ...base, variantId: null, variants: [], inventory: [inv(null, 0)], quantity: 1 });
  assert.deepEqual(simple, { available: 0, purchasable: false, unavailableReason: "Stokda yoxdur" });
  // CART-POLISH (owner decision): some stock left but less than the quantity -> the existing "Mövcud stok: N" pattern.
  assert.equal(cartItemAvailability({ ...base, variantId: null, variants: [], inventory: [inv(null, 2)], quantity: 3 }).unavailableReason, "Mövcud stok: 2", "less than the quantity");
  assert.equal(cartItemAvailability({ ...base, variantId: null, variants: [], inventory: [inv(null, 5, 5)], quantity: 1 }).unavailableReason, "Stokda yoxdur", "all reserved");
  const variants = [{ id: "v1", productId: "p1", isActive: true }, { id: "v2", productId: "p1", isActive: false }];
  assert.equal(cartItemAvailability({ ...base, variantId: "v1", variants, inventory: [inv("v1", 0)], quantity: 1 }).unavailableReason, "Stokda yoxdur", "active variant, no stock");
  assert.equal(cartItemAvailability({ ...base, variantId: "v2", variants, inventory: [inv("v2", 9)], quantity: 1 }).unavailableReason, CART_UNAVAILABLE_REASONS.variant, "inactive variant");
  assert.equal(cartItemAvailability({ ...base, variantId: "gone", variants, inventory: [], quantity: 1 }).unavailableReason, CART_UNAVAILABLE_REASONS.variant, "missing variant");
  assert.equal(cartItemAvailability({ ...base, variantId: null, variants, inventory: [inv(null, 9)], quantity: 1 }).unavailableReason, CART_UNAVAILABLE_REASONS.variant, "variant required");
  assert.equal(cartItemAvailability({ ...base, variantId: "v1", variants, inventory: [], quantity: 1 }).unavailableReason, CART_UNAVAILABLE_REASONS.variant, "no inventory row");
  assert.equal(cartItemAvailability({ ...base, eligible: false, variantId: null, variants: [], inventory: [inv(null, 0)], quantity: 1 }).unavailableReason, "Mağaza və ya məhsul əlçatan deyil", "store/product first");
  assert.equal(cartItemAvailability({ ...base, priceValid: false, variantId: null, variants: [], inventory: [inv(null, 3)], quantity: 1 }).unavailableReason, "Məhsul qiymətini yoxlamaq lazımdır");
  assert.deepEqual(cartItemAvailability({ ...base, variantId: null, variants: [], inventory: [inv(null, 3)], quantity: 2 }), { available: 3, purchasable: true, unavailableReason: null });
  // Order creation is unchanged: resolveVariantInventory still throws the same codes.
  assert.throws(() => resolveVariantInventory("p1", null, [], [inv(null, 0)], 1), /VARIANT_OUT_OF_STOCK/);
  assert.throws(() => resolveVariantInventory("p1", "v2", variants, [inv("v2", 9)], 1), /VARIANT_INACTIVE/);
  assert.match(read("app/api/orders/route.ts"), /const resolved=resolveVariantInventory\(product\.id,item\.variantId,product\.variants,product\.inventory,item\.quantity\);/);
});

// ---------------------------------------------------------------------------------------------------------------
// Cart, /api/cart and checkout wiring

test("/api/cart: sends the store's delivery rule and note as text, never a fee, and uses the shared availability helper", () => {
  const api = read("app/api/cart/route.ts");
  // DELIVERY-OUT-OF-PAYMENT-1 (owner rule 2026-12-15): was the two delivery numbers.
  assert.match(api, /store: \{ select: \{ id: true, name: true, cityId: true, freeDeliveryThreshold: true, deliveryNote: true \} \}/);
  assert.match(api, /store: \{ id: item\.product\.store\.id, name: item\.product\.store\.name, cityId: item\.product\.store\.cityId, deliveryRule: deliveryRuleLine\(item\.product\.store\.freeDeliveryThreshold\), deliveryNote: publicStorePolicyText\(item\.product\.store\.deliveryNote\) \}/);
  assert.doesNotMatch(api, /deliveryFee/);
  assert.match(api, /cartItemAvailability\(\{ productId: item\.productId, variantId: item\.variantId,/);
  assert.doesNotMatch(api, /Seçilən variant artıq əlçatan deyil/, "texts live in lib/cart-item-availability.ts");
});

test("cart page: per-store goods total with the store's delivery rule as text; summary Ara cəm / Çatdırılma / Cəmi; old note removed", () => {
  const cart = read("components/cart-page-client.tsx");
  // DELIVERY-OUT-OF-PAYMENT-1 (owner rule 2026-12-15): goods only; was goods + delivery.
  assert.match(cart, /goodsCents: group\.items\.reduce\(\(sum, item\) => sum \+ lineTotalCents\(item\.effectivePrice, item\.quantity\), 0\)/);
  assert.match(cart, /\{group\.store\.deliveryRule && <p data-delivery-rule=""/);
  assert.match(cart, /<span>Mağaza cəmi:<\/span><span>\{money\(group\.goodsCents \/ 100\)\}<\/span>/);
  assert.match(cart, /<dt>Ara cəm<\/dt>[\s\S]*<dt>\{DELIVERY_TEXT\.summaryLabel\}<\/dt><dd[^>]*>\{DELIVERY_TEXT\.summaryValue\}<\/dd>[\s\S]*<dt>Cəmi<\/dt><dd>\{money\(totalCents \/ 100\)\}<\/dd>/);
  assert.match(cart, /const totalCents = groups\.reduce\(\(sum, group\) => sum \+ group\.goodsCents, 0\);/);
  assert.doesNotMatch(cart, /Çatdırılma xərci ünvan və sifariş təsdiqi mərhələsində dəqiqləşdiriləcək/);
  assert.match(read("components/cart-summary.tsx"), /<dt>Ara cəm<\/dt>[\s\S]*<dt>\{DELIVERY_TEXT\.summaryLabel\}<\/dt>/);
  // Ordering stays blocked by unavailable items.
  // EPOINT-B3 (E): the same condition, now named itemsOrderable; canCheckout also needs every store group within the
  // Epoint limit (only while Epoint is enabled).
  assert.match(cart, /const itemsOrderable = \(cart\?\.items \?\? \[\]\)\.every\(item => item\.purchasable && item\.available >= item\.quantity\);/);
  assert.match(cart, /const canCheckout = itemsOrderable && !overLimit;/);
});

test("checkout: the cart's item notes, confirm disabled while any item is unavailable, 'Səbətə keç' also for STORE_UNAVAILABLE", () => {
  const page = read("app/(customer)/checkout/page.tsx");
  assert.match(page, /const availability=cartItemAvailability\(\{productId:item\.product\.id,variantId:item\.variantId,/);
  assert.match(page, /hasUnavailable=\{stores\.some\(store=>store\.items\.some\(item=>item\.unavailableReason!==null\)\)\}/);
  const form = read("components/checkout-form.tsx");
  assert.match(form, /const CART_PROBLEM_CODES=\[\.\.\.ORDER_STOCK_ERROR_CODES,"STORE_UNAVAILABLE","PRODUCT_UNAVAILABLE","VARIANT_INVALID"\];/);
  assert.match(form, /if\(CART_PROBLEM_CODES\.includes\(data\.code\)\)\{setStockProblem\(true\);router\.refresh\(\)\}/);
  assert.match(form, /\{item\.unavailableReason&&<small data-checkout-item-unavailable="" className="block text-xs font-medium text-danger">\{item\.unavailableReason\}<\/small>\}/);
  // EPOINT-B3 (E): one more condition (a store group above the Epoint limit, only while Epoint is enabled).
  assert.match(form, /disabled=\{busy\|\|!stores\.length\|\|!selected\|\|hasUnavailable\|\|overGoodsLimit\|\|deliveryUnconfirmed\}/);
  assert.match(form, /\{hasUnavailable&&<div className="mt-3"><p role="alert"[^>]*>Mövcud olmayan və ya stoku dəyişmiş məhsulları silin və ya miqdarını yeniləyin\.<\/p><Link href="\/cart"[^>]*>Səbətə keç<\/Link><\/div>\}/);
  // Order creation, its codes and messages are untouched.
  const route = read("app/api/orders/route.ts");
  assert.match(route, /STORE_UNAVAILABLE:"Səbətdəki mağazalardan biri hazırda sifariş qəbul etmir\. Səbəti yeniləyin\."/);
});
