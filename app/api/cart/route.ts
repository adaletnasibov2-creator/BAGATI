import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolvePublicProductEligibility } from "@/lib/store-eligibility";
import { calculateVariantEffectivePrice } from "@/lib/product-variants";
import { cartItemAvailability } from "@/lib/cart-item-availability";
import { oldestFirst } from "@/lib/cart-order";
import { readEpointConfig } from "@/lib/payments/epoint-config";
import { deliveryRuleLine } from "@/lib/delivery-text";
import { publicStorePolicyText } from "@/lib/store-policy";
import { activeStoreGoodsLimit } from "@/lib/payments/store-goods-limit";

export async function GET() {
  const user = await requireRole("CUSTOMER");
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const now = new Date();
  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: { items: { include: {
      product: { include: {
        // DELIVERY-OUT-OF-PAYMENT-1: only to write the store's free-delivery rule as text.
        store: { select: { id: true, name: true, cityId: true, freeDeliveryThreshold: true, deliveryNote: true } },
        inventory: true,
        variants: { select: { id: true, productId: true, isActive: true } },
        promotionProducts: { where: { promotion: { isActive: true, startsAt: { lte: now }, endsAt: { gte: now } } }, include: { promotion: true } },
      } },
      variant: true,
    } } },
  });
  if (!cart) return NextResponse.json({ cart: null });
  const eligibleProductIds = await resolvePublicProductEligibility(cart.items.map((item: any) => item.product));
  // EPOINT-B3 (E): only while Epoint is enabled the answer also carries the per-store goods limit (lib/payments/store-goods-limit.ts); with Epoint
  // off the field is absent and the answer is exactly as before.
  const storeGoodsLimit = activeStoreGoodsLimit(Boolean(readEpointConfig()));
  return NextResponse.json({ ...(storeGoodsLimit ? { storeGoodsLimit } : {}), cart: { ...cart, items: oldestFirst(cart.items).map((item: any) => {
    const effective = calculateVariantEffectivePrice({ productPrice: item.product.price, productDiscountPrice: item.product.discountPrice, variant: item.variant, promotions: item.product.promotionProducts, storeId: item.product.store.id, now });
    const regular = Number(item.variant?.price ?? item.product.price);
    const priceValid = Number.isFinite(regular) && regular > 0 && effective.unitPrice.gt(0) && effective.unitPrice.lte(effective.basePrice);
    const { available, purchasable, unavailableReason } = cartItemAvailability({ productId: item.productId, variantId: item.variantId, variants: item.product.variants, inventory: item.product.inventory, quantity: item.quantity, eligible: eligibleProductIds.has(item.productId), priceValid });
    const customerProduct = { ...item.product, store: { id: item.product.store.id, name: item.product.store.name, cityId: item.product.store.cityId, deliveryRule: deliveryRuleLine(item.product.store.freeDeliveryThreshold), deliveryNote: publicStorePolicyText(item.product.store.deliveryNote) } };
    delete customerProduct.sku;
    const customerVariant = item.variant ? { ...item.variant } : null;
    if (customerVariant) delete customerVariant.sku;
    return { ...item, product: customerProduct, variant: customerVariant, available, effectivePrice: effective.unitPrice.toFixed(2), effectiveBasePrice: effective.basePrice.toFixed(2), effectiveDiscount: effective.discountAmount.toFixed(2), activePromotionName: effective.promotion?.name || null, purchasable, unavailableReason };
  }) } });
}
