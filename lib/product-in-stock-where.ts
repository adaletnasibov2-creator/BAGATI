/**
 * "A buyer can add it now": the product-level stock row has quantity > reserved (product without active variants), or
 * an active variant has a stock row with quantity > reserved. Same rule as the stock a product card shows
 * (lib/product-card-select.ts: product-level rows, or the active variants' rows).
 *
 * SEARCH-FILTERS-1: moved here unchanged from lib/homepage-campaign-query.ts so the home campaign shelf and the
 * "Yalnız stokda olanlar" filter share one definition. `db` gives the column reference for quantity > reserved.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

export type InStockFieldSource = Pick<PrismaClient, "inventory">;

export function productInStockWhere(db: InStockFieldSource): Prisma.ProductWhereInput {
  return {
    OR: [
      { variants: { none: { isActive: true } }, inventory: { some: { variantId: null, quantity: { gt: db.inventory.fields.reserved } } } },
      { variants: { some: { isActive: true, inventory: { some: { quantity: { gt: db.inventory.fields.reserved } } } } } },
    ],
  };
}
