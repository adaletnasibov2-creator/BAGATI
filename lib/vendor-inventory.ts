import { productStockLevel, type StockProduct } from "@/lib/stock-level";

/**
 * SIZE-2 STOCK: both use the shared rule in lib/stock-level.ts (sellable rows as the buyer sees them).
 *  - "out": every sellable row is at 0 (the card says "Stokda yoxdur").
 *  - "low": the card says "Az qalıb" or "Bəzi seçimlər bitib" (a size at or below its warning level, or one size
 *    sold out while another still has stock).
 */
export function matchesProductStockFilter(product: StockProduct, filter: "low" | "out"): boolean {
  const level = productStockLevel(product);
  return filter === "out" ? level === "out" : level === "low" || level === "someOut";
}

/** Seller analytics "low stock": products that need the seller's attention (any level but "ok"), each counted once. */
export function countProductsWithLowStock(products: readonly StockProduct[]): number {
  return products.filter((product) => productStockLevel(product) !== "ok").length;
}
