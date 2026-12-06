/**
 * VARIANTS-UX-1 stage B (A1): one stock row saved on the seller's "Anbar qalığı" page. Moved out of the route so it can be
 * tested; the checks, the history line and the order of the steps are the same as before. New: the rule of
 * lib/stock-changes.ts. A stock the seller did not change is not sent and keeps the database number; a changed one that
 * no longer starts from the number the page showed stops the save (STOCK_CHANGED, text V21). Runs in the caller's transaction.
 */
import { Prisma } from "@prisma/client";
import { stockToStore, type StockSent } from "@/lib/stock-changes";

export async function updateStockRow(
  tx: Pick<Prisma.TransactionClient, "$queryRaw" | "inventory" | "inventoryAdjustment">,
  input: { inventoryId: string; actorUserId: string; reason: string; lowStockThreshold?: number } & StockSent,
) {
  await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "id" = ${input.inventoryId} FOR UPDATE`;
  const current = await tx.inventory.findUnique({ where: { id: input.inventoryId } });
  if (!current) throw new Error("INVENTORY_NOT_FOUND");
  const quantity = stockToStore(input, current.quantity);
  if (quantity === "CHANGED") throw new Error("STOCK_CHANGED");
  if (quantity < current.reserved) throw new Error("STOCK_BELOW_RESERVED");
  const updated = await tx.inventory.update({ where: { id: input.inventoryId }, data: { quantity, ...(input.lowStockThreshold !== undefined ? { lowStockThreshold: input.lowStockThreshold } : {}) } });
  if (current.quantity !== quantity) {
    await tx.inventoryAdjustment.create({ data: { inventoryId: input.inventoryId, actorUserId: input.actorUserId, delta: quantity - current.quantity, previousQuantity: current.quantity, newQuantity: quantity, reason: input.reason } });
  }
  return updated;
}
