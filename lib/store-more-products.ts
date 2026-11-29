/**
 * PILOT-READY-1 item 6: "Mağazanın digər məhsulları" on the product page: up to 8 other ACTIVE products of the same
 * store, newest first, as normal product cards.
 *
 * Eligibility = public discovery: a product is listed when its status is ACTIVE and its store is publicly eligible.
 * The product page only calls this AFTER its own store-eligibility check passed for this store in this request
 * (requestPublicStoreEligibility), so the store rule is already met; the query adds the product rule.
 * One query, served by the index Product(storeId, status, createdAt DESC, id DESC): WHERE storeId AND status AND
 * id <> current, ORDER BY createdAt DESC, id DESC, LIMIT 8. Only the columns a card renders (productListCardSelect).
 * Card values follow the /products list exactly (effective price, old price, stock, in-stock variant count).
 */
import type { Prisma } from "@prisma/client";
import { productListCardSelect } from "@/lib/product-card-select";
import { calculateEffectivePrice, productPromotions } from "@/lib/promotion-pricing";

export const MORE_FROM_STORE_LIMIT = 8;

export function moreFromStoreArgs(input: { storeId: string; productId: string }, now: Date) {
  return {
    where: { storeId: input.storeId, status: "ACTIVE", id: { not: input.productId } },
    select: productListCardSelect(now),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MORE_FROM_STORE_LIMIT,
  } satisfies Prisma.ProductFindManyArgs;
}

type CardRow = Prisma.ProductGetPayload<{ select: ReturnType<typeof productListCardSelect> }>;

export type MoreFromStoreCard = {
  id: string; name: string; price: string; originalPrice: string | null; store: string; storeHref: string;
  campaignName: string | null; image: string | null; secondaryImage: string | null; stock: number; variantCount?: number;
};

/** The /products list card values for each row (app/(customer)/products/(list)/page.tsx). */
export function moreFromStoreCards(rows: readonly CardRow[], now: Date): MoreFromStoreCard[] {
  return rows.map((product) => {
    const effective = calculateEffectivePrice(product.price, product.discountPrice, productPromotions(product.promotionProducts, product.store.id), now);
    const discounted = effective.unitPrice.lt(effective.basePrice);
    const stockRows = product.variants.length ? product.variants.flatMap((variant) => variant.inventory) : product.inventory.filter((row) => row.variantId === null);
    const variantCount = product.variants.filter((variant) => variant.inventory.some((row) => row.quantity > row.reserved)).length || undefined;
    return {
      id: product.id,
      name: product.name,
      price: effective.unitPrice.toFixed(2),
      originalPrice: discounted ? effective.basePrice.toFixed(2) : null,
      store: product.store.name,
      storeHref: `/stores/${product.store.id}`,
      campaignName: effective.promotion?.name ?? null,
      image: product.images[0] ?? null,
      secondaryImage: product.images[1] ?? null,
      stock: stockRows.reduce((sum, row) => sum + row.quantity - row.reserved, 0),
      ...(variantCount ? { variantCount } : {}),
    };
  });
}

type ProductReader = { product: { findMany(args: ReturnType<typeof moreFromStoreArgs>): Promise<CardRow[]> } };

/** One read (see the file comment), then the card values. `db` is prisma in the page and a fake in the tests. */
export async function loadMoreFromStore(db: ProductReader, input: { storeId: string; productId: string }, now: Date): Promise<MoreFromStoreCard[]> {
  return moreFromStoreCards(await db.product.findMany(moreFromStoreArgs(input, now)), now);
}
