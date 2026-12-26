/**
 * ADDRESS-FIX-1 (owner, 2026-12-26): a customer with at least one address has exactly ONE main address (isDefault).
 *
 * Every route that writes an address does it in one transaction that starts with lockAddressBook: two requests of the same
 * customer then run one after the other, and the second reads what the first saved. The customer's own User row is the lock,
 * because it is there even when the customer has no address yet.
 */
import type { Prisma } from "@prisma/client";

type Row = { id: string; isDefault: boolean };

/** Address has no "added at" column; a cuid begins with the creation time. Compared as plain signs: see lib/cart-order.ts. */
const newest = (rows: Row[]): Row | undefined => rows.reduce<Row | undefined>((best, row) => (best && best.id > row.id ? best : row), undefined);

export async function lockAddressBook(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
}

/**
 * Leaves exactly one main address and returns its id (null: the customer has no address). The main one is `chosenId` when
 * given, else the one that is main already, else the newest. Rows from before this fix with two main addresses, or none, are
 * put right here too (of two, the newest stays). Call it after lockAddressBook, in the same transaction.
 */
export async function settleMainAddress(tx: Prisma.TransactionClient, userId: string, chosenId?: string): Promise<string | null> {
  const rows = await tx.address.findMany({ where: { userId }, select: { id: true, isDefault: true } });
  const main = rows.find((row) => row.id === chosenId) ?? newest(rows.filter((row) => row.isDefault)) ?? newest(rows);
  if (!main) return null;
  if (rows.some((row) => row.isDefault && row.id !== main.id)) await tx.address.updateMany({ where: { userId, NOT: { id: main.id } }, data: { isDefault: false } });
  if (!main.isDefault) await tx.address.update({ where: { id: main.id }, data: { isDefault: true } });
  return main.id;
}
