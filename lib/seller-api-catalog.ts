/**
 * SELLER-API-1: GET /api/seller/v1/catalog and the "open units" count shared with POST /stock-price.
 *
 * Open units of a stock row = the quantities of this store's order lines for exactly that product/variant whose store
 * order has not left the shelf yet (PENDING, NEW, CONFIRMED, PREPARING, PROCESSING, READY; lib/order-status.ts). Checkout
 * already took them off Inventory.quantity; a cancel puts them back. Legacy lines that were bought as a variant but lost
 * the link (variantName without variantId) are not counted, the same rule as the cancel restore (lib/order-fulfillment.ts).
 *
 * The catalog lists every product of the key's store (DRAFT, ACTIVE and ARCHIVED, with its status), ordered by id, with
 * its variants (active and switched off) and their stock rows. `stockTarget` tells where stock is sent: "product" when the
 * product has no active variant, else "variants" (the buyer rule of lib/product-in-stock-where.ts).
 */
import { Prisma } from "@prisma/client";

export const SELLER_API_OPEN_ORDER_STATUSES = ["PENDING", "NEW", "CONFIRMED", "PREPARING", "PROCESSING", "READY"] as const;
export const SELLER_API_CATALOG_DEFAULT_LIMIT = 100;
export const SELLER_API_CATALOG_MAX_LIMIT = 200;

export function openUnitKey(productId: string, variantId: string | null | undefined): string {
  return `${productId}:${variantId ?? ""}`;
}

type RawQuery = { $queryRaw: <T = unknown>(query: Prisma.Sql) => Promise<T> };

/** Open units per stock row of the given products of one store. Missing key = 0. */
export async function loadOpenUnits(db: RawQuery, storeId: string, productIds: readonly string[]): Promise<Map<string, number>> {
  const ids = [...new Set(productIds)];
  if (!ids.length) return new Map();
  const statuses = Prisma.join(SELLER_API_OPEN_ORDER_STATUSES.map((status) => Prisma.sql`${status}`));
  const rows = await db.$queryRaw<Array<{ productId: string; variantId: string | null; units: number }>>(Prisma.sql`
    SELECT item."productId", item."variantId", SUM(item."quantity")::int AS "units"
    FROM "OrderItem" AS item
    JOIN "StoreOrder" AS storeOrder ON storeOrder."id" = item."storeOrderId"
    WHERE storeOrder."storeId" = ${storeId}
      AND storeOrder."status"::text IN (${statuses})
      AND item."productId" = ANY(${ids}::text[])
      AND NOT (item."variantId" IS NULL AND item."variantName" IS NOT NULL)
    GROUP BY item."productId", item."variantId"
  `);
  return new Map(rows.map((row) => [openUnitKey(row.productId, row.variantId), Number(row.units) || 0]));
}

type Money = { toFixed(digits: number): string } | null;
type StockRow = { quantity: number; reserved: number; apiStockAsOf: Date | null; updatedAt: Date };
export type CatalogProductRow = {
  id: string; sku: string | null; name: string; status: string; price: Money; discountPrice: Money; updatedAt: Date;
  inventory: StockRow[];
  variants: Array<{ id: string; sku: string | null; name: string; options: unknown; isActive: boolean; price: Money; discountPrice: Money; updatedAt: Date; inventory: StockRow[] }>;
};

const money = (value: Money) => (value === null || value === undefined ? null : value.toFixed(2));

function stockView(row: StockRow | undefined, openUnits: number) {
  if (!row) return null;
  return {
    quantity: row.quantity,
    openUnits,
    available: Math.max(0, row.quantity - row.reserved),
    apiStockAsOf: row.apiStockAsOf ? row.apiStockAsOf.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** One catalog item (pure). */
export function catalogProductView(product: CatalogProductRow, openUnits: ReadonlyMap<string, number>) {
  const hasActiveVariant = product.variants.some((variant) => variant.isActive);
  return {
    productId: product.id,
    sku: product.sku,
    name: product.name,
    status: product.status,
    price: money(product.price),
    discountPrice: money(product.discountPrice),
    updatedAt: product.updatedAt.toISOString(),
    stockTarget: hasActiveVariant ? "variants" as const : "product" as const,
    stock: stockView(product.inventory[0], openUnits.get(openUnitKey(product.id, null)) ?? 0),
    variants: product.variants.map((variant) => ({
      variantId: variant.id,
      sku: variant.sku,
      name: variant.name,
      options: variant.options,
      active: variant.isActive,
      price: money(variant.price),
      discountPrice: money(variant.discountPrice),
      updatedAt: variant.updatedAt.toISOString(),
      stock: stockView(variant.inventory[0], openUnits.get(openUnitKey(product.id, variant.id)) ?? 0),
    })),
  };
}

const stockSelect = { quantity: true, reserved: true, apiStockAsOf: true, updatedAt: true } as const;

/** The Prisma arguments of one catalog page (store-scoped; ordered by id; optional "changed since"). */
export function catalogFindArgs(storeId: string, options: { afterId?: string; since?: Date; limit: number }) {
  const changed: Prisma.ProductWhereInput | undefined = options.since ? {
    OR: [
      { updatedAt: { gte: options.since } },
      { variants: { some: { updatedAt: { gte: options.since } } } },
      { inventory: { some: { updatedAt: { gte: options.since } } } },
    ],
  } : undefined;
  return {
    where: { storeId, ...(options.afterId ? { id: { gt: options.afterId } } : {}), ...(changed ?? {}) },
    orderBy: { id: "asc" as const },
    take: options.limit + 1,
    select: {
      id: true, sku: true, name: true, status: true, price: true, discountPrice: true, updatedAt: true,
      inventory: { where: { variantId: null }, select: stockSelect, take: 1 },
      variants: {
        orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
        select: { id: true, sku: true, name: true, options: true, isActive: true, price: true, discountPrice: true, updatedAt: true, inventory: { select: stockSelect, take: 1 } },
      },
    },
  };
}
