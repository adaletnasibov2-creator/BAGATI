/**
 * SIZE-2 STOCK (owner decision D16): the seller dashboard's stock tiles and warning list count ACTIVE products, with the
 * shared rule of lib/stock-level.ts, computed in the database (SELLER-PANEL-3: never read every stock row of the store).
 *
 * Per active product, the sellable rows are the rows of its ACTIVE variants when it has one, else its own row
 * (variantId NULL). Then, as productStockSummary:
 *   allOut  = every sellable row at 0, or no sellable row            -> "Stokda yoxdur" tile
 *   someOut = a row at 0 while another has stock                     -> "Az stok" tile
 *   someLow = a row with 0 < available <= its own lowStockThreshold   -> "Az stok" tile
 * Before, the tiles counted stock ROWS (a product with 4 low sizes counted 4) of every product (drafts, archived,
 * switched-off variants and the leftover own row of a product with variants).
 */
import { Prisma } from "@prisma/client";
import type { StockLevel } from "@/lib/stock-level";

type RawReader = { $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T> };

/**
 * One row per ACTIVE product of the store (storeId null = every store, for the admin dashboard): its sellable available
 * stock and the three facts above.
 */
export function productStockRowsSql(storeId: string | null): Prisma.Sql {
  return Prisma.sql`
    SELECT p."id", p."name" AS "productName", p."sku" AS "productSku",
      COALESCE(sum(r."available"), 0)::int AS "available",
      COALESCE(bool_and(r."available" = 0), true) AS "allOut",
      COALESCE(bool_or(r."available" = 0), false) AS "someOut",
      COALESCE(bool_or(r."available" > 0 AND r."available" <= r."threshold"), false) AS "someLow"
    FROM "Product" p
    LEFT JOIN LATERAL (
      SELECT GREATEST(0, i."quantity" - i."reserved") AS "available", i."lowStockThreshold" AS "threshold"
      FROM "Inventory" i
      WHERE i."productId" = p."id"
        AND CASE
          WHEN EXISTS (SELECT 1 FROM "ProductVariant" av WHERE av."productId" = p."id" AND av."isActive")
            THEN EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."id" = i."variantId" AND v."isActive")
          ELSE i."variantId" IS NULL
        END
    ) r ON true
    WHERE ${storeId === null ? Prisma.empty : Prisma.sql`p."storeId" = ${storeId} AND `}p."status" = 'ACTIVE'::"ProductStatus"
    GROUP BY p."id"`;
}

/** "Az stok" = not sold out but a size at 0 or a row at/below its level (the seller card's K1 / K3). */
const LOW_STOCK_PRODUCT = Prisma.sql`NOT s."allOut" AND (s."someOut" OR s."someLow")`;

/** The admin dashboard's "low stock products" count, marketplace-wide, with the same rule (column n). */
export function lowStockProductCountSql(): Prisma.Sql {
  return Prisma.sql`SELECT count(*) FILTER (WHERE ${LOW_STOCK_PRODUCT})::int AS n FROM (${productStockRowsSql(null)}) s`;
}

export type VendorStockCounts = { outOfStock: number; lowStock: number };
export type VendorStockWarning = { id: string; productName: string; productSku: string | null; available: number; level: Exclude<StockLevel, "ok"> };

type RawProductStock = { id: string; productName: string; productSku: string | null; available: number; allOut: boolean; someOut: boolean; someLow: boolean };

export function stockLevelOfRaw(row: Pick<RawProductStock, "allOut" | "someOut" | "someLow">): StockLevel {
  if (row.allOut) return "out";
  if (row.someOut) return "someOut";
  return row.someLow ? "low" : "ok";
}

export async function vendorStockCounts(db: RawReader, storeId: string): Promise<VendorStockCounts> {
  const rows = await db.$queryRaw<{ outOfStock: number; lowStock: number }[]>(Prisma.sql`
    SELECT count(*) FILTER (WHERE s."allOut")::int AS "outOfStock",
      count(*) FILTER (WHERE ${LOW_STOCK_PRODUCT})::int AS "lowStock"
    FROM (${productStockRowsSql(storeId)}) s`);
  return { outOfStock: Number(rows[0]?.outOfStock ?? 0), lowStock: Number(rows[0]?.lowStock ?? 0) };
}

/** At most `limit` products that need attention, the emptiest first (same order idea as before: lowest stock first). */
export async function vendorStockWarnings(db: RawReader, storeId: string, limit = 6): Promise<VendorStockWarning[]> {
  const rows = await db.$queryRaw<RawProductStock[]>(Prisma.sql`
    SELECT * FROM (${productStockRowsSql(storeId)}) s
    WHERE s."allOut" OR s."someOut" OR s."someLow"
    ORDER BY s."available" ASC, s."id" ASC
    LIMIT ${limit}`);
  return rows.map((row) => ({
    id: row.id, productName: row.productName, productSku: row.productSku, available: Number(row.available),
    level: stockLevelOfRaw(row) as Exclude<StockLevel, "ok">,
  }));
}
