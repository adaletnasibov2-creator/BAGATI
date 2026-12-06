import { Prisma, type PrismaClient } from "@prisma/client";
import { publicProductCatalogCandidateWhere, type PublicProductCatalogFilters } from "@/lib/public-product-catalog";
import type { InStockFieldSource } from "@/lib/product-in-stock-where";
import { publicProductVisibilityWhere } from "@/lib/store-visibility";

/**
 * GET /api/products (offset listing) limits (SCALE-FIX-1, 2026-11-19). Before this, the route counted every public
 * product inside one interactive RepeatableRead transaction and failed with P2028 after 5 s at 50k products, holding a
 * pool connection for the whole time. Now:
 *  - no interactive transaction: plain reads, each holding a connection only while it runs;
 *  - offset paging is capped at PUBLIC_PRODUCTS_API_MAX_RESULTS results (page * limit); deeper pages use the cursor API;
 *  - `total` is one SQL COUNT with the public visibility rules (the same kind of count the store page uses), bounded by
 *    a statement timeout; if it does not finish in time, `total` is null and the items are still returned.
 */
export const PUBLIC_PRODUCTS_API_MAX_RESULTS = 1000;
export const PUBLIC_PRODUCTS_API_COUNT_TIMEOUT_MS = 2000;

export function publicProductsApiPageTooDeep(page: number, limit: number): boolean {
  return (page - 1) * limit + limit > PUBLIC_PRODUCTS_API_MAX_RESULTS;
}

/**
 * Product filters of the count: the catalog filters (city, category, name search, size) plus the full public visibility.
 * `inStockFields` (the Prisma client) is needed for the size filter only.
 */
export function publicProductsApiCountWhere(filters: PublicProductCatalogFilters, now: Date, inStockFields?: InStockFieldSource): Prisma.ProductWhereInput {
  return { AND: [publicProductCatalogCandidateWhere(filters, now, inStockFields), publicProductVisibilityWhere(undefined, now)] };
}

type CountClient = Pick<PrismaClient, "$transaction" | "$executeRawUnsafe" | "product"> & Partial<InStockFieldSource>;

/**
 * One short batch transaction: `SET LOCAL statement_timeout` then the COUNT, so the connection is held at most
 * PUBLIC_PRODUCTS_API_COUNT_TIMEOUT_MS. A failure is logged (code only, never the query) and returns null.
 */
export async function countPublicProductsForApi(client: CountClient, filters: PublicProductCatalogFilters, now: Date): Promise<number | null> {
  // SIZE-2 S8-2: the chosen sizes are not offered: nothing to count.
  if (filters.sizes && !filters.sizes.length) return 0;
  try {
    const [, total] = await client.$transaction([
      client.$executeRawUnsafe(`SET LOCAL statement_timeout = ${Math.trunc(PUBLIC_PRODUCTS_API_COUNT_TIMEOUT_MS)}`),
      client.product.count({ where: publicProductsApiCountWhere(filters, now, client.inventory ? { inventory: client.inventory } : undefined) }),
    ]);
    return total;
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
    console.warn(JSON.stringify({ event: "public_products_api.count_failed", code }));
    return null;
  }
}
