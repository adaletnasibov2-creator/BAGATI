/**
 * SEARCH-QUALITY-1 (D5): folded category and brand names for the buyer search, read from the two small tables and kept
 * per process for SEARCH_NAME_LOOKUP_TTL_MS (a renamed category or brand is searchable under its new name after at
 * most that time). Only active categories whose parent is active (or that have none). A failed read is not cached.
 */
import type { PrismaClient } from "@prisma/client";
import { foldLookupName, type SearchNameLookup } from "@/lib/product-search-where";

export const SEARCH_NAME_LOOKUP_TTL_MS = 60_000;

type LookupClient = Pick<PrismaClient, "category" | "brand">;

let cached: { at: number; value: Promise<SearchNameLookup> } | null = null;

export async function readSearchNameLookup(db: LookupClient): Promise<SearchNameLookup> {
  const [categories, brands] = await Promise.all([
    db.category.findMany({
      where: { isActive: true, OR: [{ parentId: null }, { parent: { is: { isActive: true } } }] },
      select: { id: true, parentId: true, name: true },
    }),
    db.brand.findMany({ select: { id: true, name: true } }),
  ]);
  return {
    categories: categories.map((row) => ({ id: row.id, parentId: row.parentId, folded: foldLookupName(row.name) })),
    brands: brands.map((row) => ({ id: row.id, folded: foldLookupName(row.name) })),
  };
}

export function loadSearchNameLookup(db: LookupClient, now = Date.now()): Promise<SearchNameLookup> {
  if (cached && now - cached.at < SEARCH_NAME_LOOKUP_TTL_MS) return cached.value;
  const value = readSearchNameLookup(db);
  const entry = { at: now, value };
  cached = entry;
  value.catch(() => { if (cached === entry) cached = null; });
  return value;
}

/** Tests only. */
export function resetSearchNameLookupCache(): void {
  cached = null;
}
