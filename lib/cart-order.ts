/**
 * SMALL-FIXES-1 (owner, 2026-12-20): the one order of cart items a customer sees, in the cart (GET /api/cart) and in the
 * checkout summary: the product added first stands first, and a change of quantity never moves a line.
 *
 * A cart item has no "added at" column, but its id does the job: a cuid (version 1) begins with the creation time, and the
 * rest of it decides between two items of the same millisecond. The signs are compared as they are, never with a
 * language's alphabet (localeCompare, a database collation): Azerbaijani puts "x" before "i", and the time would be read wrongly.
 *
 * Returns a new list; the items and the list it gets stay as they are. Creating an order does not use this: it locks the
 * stock rows in its own order (app/api/orders/route.ts).
 */
export function oldestFirst<Item extends { id: string }>(items: readonly Item[]): Item[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
