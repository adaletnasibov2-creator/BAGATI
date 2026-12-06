/**
 * SIZE-2 STOCK: one rule for "how much can be sold and does the seller need to act", shared by the seller product list
 * (card line + "Az stok" / "Stokda yoxdur" filters), the seller analytics count, the Anbar page and the admin product
 * list. Pure (no React, no database), so client components can use it too. The dashboard repeats the same rule in SQL
 * (lib/vendor-stock-summary.ts).
 *
 * Sellable rows = exactly the buyer rule (lib/product-in-stock-where.ts): the stock rows of the ACTIVE variants when
 * the product has at least one active variant, else the product's own row (variantId null). A switched-off variant and
 * the own row of a product with active variants are never counted.
 *
 * Level of one row: available = max(0, quantity - reserved); 0 -> "out"; <= its own lowStockThreshold -> "low".
 * Level of a product (first match wins):
 *   "out"     every sellable row is at 0 (or there is no sellable row);
 *   "someOut" one sellable row (a size / colour) is at 0 while another still has stock;
 *   "low"     a sellable row is at or below its own threshold;
 *   "ok"      otherwise.
 * Texts K1-K4 were approved by the owner (SIZE-2 report section 4); K1 and K2 are the Anbar page's existing words.
 */

export const STOCK_LEVEL_TEXT = {
  /** K1 */
  low: "Az qalıb",
  /** K2 */
  out: "Stokda yoxdur",
  /** K3 */
  someOut: "Bəzi seçimlər bitib",
  /** K4 */
  threshold: (count: number) => `Xəbərdarlıq həddi: ${count}`,
} as const;

export type StockLevel = "out" | "someOut" | "low" | "ok";
export type StockRow = { quantity: number; reserved: number; lowStockThreshold: number; variantId?: string | null };
/** `isActive` / `id` may be left out when the caller already passes only active variants with their own rows. */
export type StockVariant = { id?: string; isActive?: boolean; inventory?: readonly StockRow[] | null };
export type StockProduct = { inventory?: readonly StockRow[] | null; variants?: readonly StockVariant[] | null };

export type ProductStockSummary = {
  level: StockLevel;
  /** Sum over the sellable rows. */
  quantity: number;
  reserved: number;
  available: number;
  /** The warning level when every sellable row has the same one (K4), else null. */
  threshold: number | null;
};

const count = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

export function availableOf(row: Pick<StockRow, "quantity" | "reserved">): number {
  return Math.max(0, count(row.quantity) - count(row.reserved));
}

export function rowStockLevel(row: Pick<StockRow, "quantity" | "reserved" | "lowStockThreshold">): Exclude<StockLevel, "someOut"> {
  const available = availableOf(row);
  if (available <= 0) return "out";
  return available <= count(row.lowStockThreshold) ? "low" : "ok";
}

/**
 * The sellable rows (see the file comment). Rows of a variant come from `variant.inventory`, or, when the caller sends
 * the product's whole inventory list instead, from the rows whose variantId is an active variant's id.
 */
export function sellableStockRows(product: StockProduct): StockRow[] {
  const inventory = product.inventory ?? [];
  const active = (product.variants ?? []).filter((variant) => variant.isActive !== false);
  if (!active.length) return inventory.filter((row) => row.variantId === undefined || row.variantId === null);
  // Nested rows when the caller selected them (each row once); else the flat list matched by the variant ids.
  if (active.some((variant) => Array.isArray(variant.inventory))) return active.flatMap((variant) => variant.inventory ?? []);
  const ids = new Set(active.flatMap((variant) => (variant.id ? [variant.id] : [])));
  return inventory.filter((row) => Boolean(row.variantId) && ids.has(row.variantId as string));
}

export function productStockSummary(product: StockProduct): ProductStockSummary {
  const rows = sellableStockRows(product);
  const quantity = rows.reduce((sum, row) => sum + count(row.quantity), 0);
  const reserved = rows.reduce((sum, row) => sum + count(row.reserved), 0);
  const available = rows.reduce((sum, row) => sum + availableOf(row), 0);
  const levels = rows.map(rowStockLevel);
  const thresholds = new Set(rows.map((row) => count(row.lowStockThreshold)));
  const level: StockLevel = !rows.length || levels.every((item) => item === "out")
    ? "out"
    : levels.includes("out") ? "someOut" : levels.includes("low") ? "low" : "ok";
  return { level, quantity, reserved, available, threshold: thresholds.size === 1 ? [...thresholds][0] : null };
}

export function productStockLevel(product: StockProduct): StockLevel {
  return productStockSummary(product).level;
}

/** The word for a level (K1-K3), or null for "ok". */
export function stockLevelText(level: StockLevel): string | null {
  return level === "ok" ? null : STOCK_LEVEL_TEXT[level];
}

/** Badge tone of the shared ui Badge: red for "out", gold for "low" / "someOut". */
export function stockLevelTone(level: StockLevel): "danger" | "gold" | "neutral" {
  return level === "out" ? "danger" : level === "ok" ? "neutral" : "gold";
}
