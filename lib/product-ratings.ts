/**
 * REVIEWS-1: average and number of REAL reviews per product, for the public stars. A product without a review is simply
 * missing from the result, so nothing is shown for it. The average is cut to one decimal, never rounded up (4.96 is
 * "4.9"), and counted in whole numbers from the sum of the stars. No server imports (the seller panel uses the math).
 */
import type { PrismaClient } from "@prisma/client";

export type ProductRating = { average: string; count: number };

export function ratingSummary(sum: number, count: number): ProductRating | null {
  if (!Number.isInteger(sum) || !Number.isInteger(count) || count < 1 || sum < 1) return null;
  const tenths = Math.floor((sum * 10) / count);
  return { average: `${Math.floor(tenths / 10)}.${tenths % 10}`, count };
}

/**
 * One grouped read (index Review(productId, createdAt)) for the products of a page. Stars are an extra: if this read
 * fails, the page is shown without them and the failure is logged.
 */
export async function loadProductRatings(db: Pick<PrismaClient, "review">, productIds: readonly string[]): Promise<Map<string, ProductRating>> {
  const ratings = new Map<string, ProductRating>();
  const ids = [...new Set(productIds)];
  if (!ids.length) return ratings;
  try {
    const rows = await db.review.groupBy({ by: ["productId"], where: { productId: { in: ids } }, _sum: { rating: true }, _count: { _all: true } });
    for (const row of rows) {
      const summary = ratingSummary(row._sum.rating ?? 0, row._count._all);
      if (summary) ratings.set(row.productId, summary);
    }
  } catch (error) {
    console.error(JSON.stringify({ event: "product_ratings.failed", error: error instanceof Error ? error.name : "unknown" }));
  }
  return ratings;
}
