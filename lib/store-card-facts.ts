/**
 * STORE-FRONT-1: the two extra facts a /stores card shows, for one page of stores in two small queries:
 * - productCount: published products, the same rule as the store page's own count (publicProductVisibilityWhere);
 * - verified: an admin-verified current VÖEN (verifiedVoenUserIds, the store page's badge rule).
 * Fails closed: on any error no store is "verified" and no count is shown. The VÖEN never leaves this module.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { publicProductVisibilityWhere } from "@/lib/store-visibility";
import { verifiedVoenUserIds } from "@/lib/voen-verification";

export type StoreCardFacts = { productCount: number | null; verified: boolean };

type Db = Pick<PrismaClient, "product" | "store" | "sellerVoenVerification">;

/** Where for the published-product count of the given stores (one groupBy, by storeId). */
export function storeCardProductCountWhere(storeIds: string[], now: Date): Prisma.ProductWhereInput {
  return publicProductVisibilityWhere({ id: { in: storeIds } }, now);
}

export async function loadStoreCardFacts(db: Db, storeIds: string[], now = new Date()): Promise<Map<string, StoreCardFacts>> {
  const facts = new Map<string, StoreCardFacts>(storeIds.map((id) => [id, { productCount: null, verified: false }]));
  if (!storeIds.length) return facts;
  const [counts, owners] = await Promise.all([
    db.product.groupBy({ by: ["storeId"], where: storeCardProductCountWhere(storeIds, now), _count: { _all: true } }).catch(() => null),
    db.store.findMany({ where: { id: { in: storeIds } }, select: { id: true, vendor: { select: { voen: true, user: { select: { id: true } } } } } }).catch(() => null),
  ]);
  if (counts) {
    for (const id of storeIds) facts.get(id)!.productCount = 0;
    for (const row of counts) { const fact = facts.get(row.storeId); if (fact) fact.productCount = row._count._all; }
  }
  if (owners) {
    const verifiedUsers = await verifiedVoenUserIds(db, owners.map((store) => ({ userId: store.vendor.user.id, voen: store.vendor.voen }))).catch(() => new Set<string>());
    for (const store of owners) { const fact = facts.get(store.id); if (fact) fact.verified = verifiedUsers.has(store.vendor.user.id); }
  }
  return facts;
}
