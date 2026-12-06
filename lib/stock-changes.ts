/**
 * VARIANTS-UX-1 commit 2 (owner decision D2): saving a product page must not bring sold stock back.
 *
 * Before, the edit form sent every stock as it was when the page was opened, so a sale made meanwhile was overwritten.
 * Now (seller and admin, the same form and the same update function):
 *  - the form leaves out a stock the person did not change; the server then keeps the number in the database;
 *  - a changed stock is sent together with the number the page showed (`seenQuantity`). When the database holds another
 *    number by then, nothing at all is saved and V21 is shown.
 * A request without `seenQuantity` (a page opened before this change) is handled as before. The warning level is not
 * changed by sales and is always sent. Pure functions: no React, no database.
 */
import { presentStockQuantity } from "@/lib/stock-quantity";

export type StockSent = { quantity?: number; seenQuantity?: number };

/** What the form sends for one stock. `typed` null = empty field; `shown` = the number loaded with the page (none = no row). */
export function changedStock(typed: number | null, shown: number | null | undefined): StockSent {
  if (typed === null) return {};
  if (typeof shown !== "number") return { quantity: typed };
  return typed === shown ? {} : { quantity: typed, seenQuantity: shown };
}

type SavedVariant = { id?: string; inventory?: ReadonlyArray<{ quantity?: number }> | null };

/** The option rows of the form (stock already checked to be whole numbers) with only the changed stocks. New rows keep theirs. */
export function variantsWithChangedStock<T extends { id?: string; quantity?: unknown }>(rows: readonly T[], saved: readonly SavedVariant[]): Array<Omit<T, "quantity"> & StockSent> {
  const shown = new Map(saved.flatMap((variant) => (variant.id ? [[variant.id, variant.inventory?.[0]?.quantity] as const] : [])));
  return rows.map(({ quantity, ...row }) => ({ ...row, ...changedStock(presentStockQuantity(quantity), row.id ? shown.get(row.id) : undefined) }));
}

/** The form's own fields without its two stock texts (they are added as numbers, only when they have to be sent). */
export function withoutStockFields<T extends Record<string, unknown>>(form: T): Omit<T, "quantity" | "lowStockThreshold"> {
  const { quantity: _quantity, lowStockThreshold: _lowStockThreshold, ...rest } = form;
  void _quantity; void _lowStockThreshold;
  return rest;
}

/**
 * The server's decision for one stock row (read under its row lock): the number to store, or "CHANGED" (V21).
 * The number the person typed is also fine when the database already holds exactly it (the same save sent twice).
 */
export function stockToStore(sent: StockSent, stored: number | undefined): number | "CHANGED" {
  if (stored === undefined) return sent.quantity === undefined || sent.seenQuantity !== undefined ? "CHANGED" : sent.quantity;
  if (sent.quantity === undefined) return stored;
  if (sent.seenQuantity !== undefined && sent.seenQuantity !== stored && sent.quantity !== stored) return "CHANGED";
  return sent.quantity;
}
