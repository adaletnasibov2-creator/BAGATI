/**
 * VARIANT-CHECK-1 B1: a variant with its OWN price uses only its OWN discount (none when empty); a variant without its
 * own price keeps the product price + product discount. The page, the cart, the checkout page and the order all price
 * a line with calculateVariantEffectivePrice, and the publication check follows the same rule.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Prisma } from "@prisma/client";
import { calculateVariantEffectivePrice, variantPriceInputs } from "../lib/product-variants";
import { getProductPublicationBlockers } from "../lib/admin-store-product-publishing";

const now = new Date("2026-12-01T12:00:00Z");
const price = (variant: { price: number | null; discountPrice: number | null } | null, product = { price: 30, discount: 25 as number | null }) =>
  calculateVariantEffectivePrice({ productPrice: product.price, productDiscountPrice: product.discount, variant, storeId: "s1", now });

test("B1: own price + no own discount = the variant's own price (the product discount is not inherited)", () => {
  const xl = price({ price: 50, discountPrice: null });
  assert.equal(xl.basePrice.toFixed(2), "50.00");
  assert.equal(xl.unitPrice.toFixed(2), "50.00");
  assert.equal(xl.discountAmount.toFixed(2), "0.00");
});

test("B1: the other combinations keep their meaning", () => {
  assert.equal(price({ price: 50, discountPrice: 45 }).unitPrice.toFixed(2), "45.00", "own price + own discount");
  assert.equal(price({ price: 20, discountPrice: null }).unitPrice.toFixed(2), "20.00", "cheaper own price");
  assert.equal(price({ price: null, discountPrice: null }).unitPrice.toFixed(2), "25.00", "no own price: product price + product discount");
  assert.equal(price({ price: null, discountPrice: 22 }).unitPrice.toFixed(2), "22.00", "no own price, own discount");
  assert.equal(price(null).unitPrice.toFixed(2), "25.00", "no variant");
  assert.equal(price({ price: null, discountPrice: null }, { price: 30, discount: null }).unitPrice.toFixed(2), "30.00");
  assert.deepEqual(variantPriceInputs(30, 25, { price: 50, discountPrice: null }), { price: 50, discountPrice: null });
  assert.deepEqual(variantPriceInputs(30, 25, { price: null, discountPrice: null }), { price: 30, discountPrice: 25 });
  assert.deepEqual(variantPriceInputs(30, 25, undefined), { price: 30, discountPrice: 25 });
});

test("B1: a campaign is computed from the variant's own base price and replaces the discount (unchanged)", () => {
  const campaign = calculateVariantEffectivePrice({ productPrice: 30, productDiscountPrice: 25, variant: { price: 50, discountPrice: null }, storeId: "s1", now,
    promotions: [{ promotion: { id: "c", storeId: "s1", name: "Kampaniya", startsAt: new Date("2026-11-01T00:00:00Z"), endsAt: new Date("2026-12-31T00:00:00Z"), isActive: true, discountType: "PERCENT", discountValue: new Prisma.Decimal(10) } }] });
  assert.equal(campaign.unitPrice.toFixed(2), "45.00");
});

const draft = (variant: { price: number | null; discountPrice: number | null }) => ({
  id: "p", name: "Köynək", description: null, price: 30, discountPrice: 25, categoryId: "c", category: { isActive: true }, images: ["/uploads/vendors/s1/photo.jpg"], inventory: [],
  variants: [{ id: "v1", name: "XL", options: { "Ölçü": "XL" }, isActive: true, ...variant, inventory: [{ variantId: "v1", quantity: 5, reserved: 0 }] }],
});

test("B1: the publication check uses the same rule", () => {
  assert.deepEqual(getProductPublicationBlockers(draft({ price: 50, discountPrice: null })), []);
  // Before, a cheaper own price (20) "inherited" the product discount 25 and was blocked; now it publishes.
  assert.deepEqual(getProductPublicationBlockers(draft({ price: 20, discountPrice: null })), []);
  // Without its own price the product discount still applies and still must be valid for the product price.
  assert.deepEqual(getProductPublicationBlockers(draft({ price: null, discountPrice: null })), []);
  assert.deepEqual(getProductPublicationBlockers(draft({ price: 20, discountPrice: 25 })), ["XL variantının endirimli qiyməti əsas qiymətdən aşağı olmalıdır."]);
});

test("B1: page, cart, checkout page and order price a line with calculateVariantEffectivePrice (one rule, no own fallback)", () => {
  for (const path of ["app/(customer)/products/[productId]/page.tsx", "app/api/cart/route.ts", "app/(customer)/checkout/page.tsx", "app/api/orders/route.ts"]) {
    const source = readFileSync(resolve(process.cwd(), path), "utf8");
    assert.match(source, /calculateVariantEffectivePrice\(\{\s*productPrice:/, path);
    assert.doesNotMatch(source, /variant\??\.discountPrice\s*\?\?\s*[a-zA-Z.]*discountPrice/, `${path}: no hand-made discount fallback`);
  }
  const lib = readFileSync(resolve(process.cwd(), "lib/product-variants.ts"), "utf8");
  assert.match(lib, /const \{ price, discountPrice \} = variantPriceInputs\(input\.productPrice, input\.productDiscountPrice, input\.variant\);/);
});
