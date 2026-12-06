/**
 * SIZE-2 S8-2: the sizes a category page offers = the sizes that are really in stock there (owner decision D8), for the
 * chosen city. Only in categories that need a size (own tick or the parent's, D9); anywhere else there is no size filter.
 *
 * "In stock" is the filter's own rule (lib/public-product-catalog.ts): an active product of a public store with an active
 * variant of that size that has quantity > reserved. Search word, store and price do not change the list.
 *
 * Two queries with the same result, measured on 100,000 products / 780,000 variants (release-output/size-2-s8-1-report.md):
 *  - a main category with subcategories: one index probe per possible size, stopping at the first hit (about 2 ms; the
 *    simple query took about 600 ms there);
 *  - a single category: one DISTINCT over its products (about 150 ms; the probes took 300-400 ms there, because a size that
 *    only other categories have is searched to its end).
 * Cached 60 s per category and city, at most 64 entries, in this process.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { getActiveCities, publicCityKey } from "@/lib/active-cities";
import { compareSizeKeys, isOfferedSizeKey, LETTER_SIZE_KEYS, MAX_NUMBER_SIZE, ONE_SIZE_KEY, parseCatalogSizes, sizesToSearch } from "@/lib/catalog-sizes";
import { categoryScopeIds, findCategoryBySlug, isPublicCategory, type CategoryRow } from "@/lib/category-tree";
import { createKeyedTtlCache, type KeyedTtlCache } from "@/lib/keyed-ttl-cache";
import { prisma } from "@/lib/prisma";
import { getPublicCategoryData } from "@/lib/public-category-tree";
import { categoryIdRequiresSize } from "@/lib/size-requirement";
import { publicStoreListingWhere } from "@/lib/store-visibility";

export const SIZE_FACET_CACHE_TTL_MS = 60_000;
export const SIZE_FACET_CACHE_MAX_KEYS = 64;

type FacetDb = Pick<PrismaClient, "store" | "$queryRaw">;

/** The category of a size filter: its id and the categories its page lists; null = this page has no size filter. */
export function sizeFilterCategory(rows: readonly CategoryRow[], slug: string | null | undefined): { id: string; scopeIds: string[] } | null {
  const found = findCategoryBySlug(rows, slug);
  if (!found || !isPublicCategory(rows, found.category.id) || !categoryIdRequiresSize(rows, found.category.id)) return null;
  const active = new Set(rows.filter((row) => row.isActive).map((row) => row.id));
  return { id: found.category.id, scopeIds: categoryScopeIds(rows, found.category.id).filter((id) => active.has(id)) };
}

/** One probe per possible size (see the file comment). */
export function sizeProbeQuery(categoryIds: readonly string[], storeIds: readonly string[]): Prisma.Sql {
  return Prisma.sql`
    SELECT possible."key" AS "key"
    FROM (SELECT unnest(${[...LETTER_SIZE_KEYS, ONE_SIZE_KEY]}::text[]) AS "key" UNION ALL SELECT generate_series(1, ${MAX_NUMBER_SIZE}::int)::text) AS possible
    CROSS JOIN LATERAL (
      SELECT 1 FROM "ProductVariant" v
      JOIN "Product" p ON p."id" = v."productId"
      JOIN "Inventory" i ON i."variantId" = v."id"
      WHERE v."isActive" AND v."sizeKey" = possible."key" AND p."status" = 'ACTIVE'::"ProductStatus"
        AND p."categoryId" = ANY (${[...categoryIds]}::text[]) AND p."storeId" = ANY (${[...storeIds]}::text[]) AND i."quantity" > i."reserved"
      LIMIT 1
    ) AS hit`;
}

/** Every size of the category's products that is in stock. */
export function sizeDistinctQuery(categoryIds: readonly string[], storeIds: readonly string[]): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT v."sizeKey" AS "key"
    FROM "Product" p
    JOIN "ProductVariant" v ON v."productId" = p."id"
    WHERE v."isActive" AND v."sizeKey" IS NOT NULL AND p."status" = 'ACTIVE'::"ProductStatus"
      AND p."categoryId" = ANY (${[...categoryIds]}::text[]) AND p."storeId" = ANY (${[...storeIds]}::text[])
      AND EXISTS (SELECT 1 FROM "Inventory" i WHERE i."variantId" = v."id" AND i."quantity" > i."reserved")`;
}

/** The sizes in stock, in display order. `citySlug`: null = every city. */
export async function loadOfferedSizes(db: FacetDb, categoryIds: readonly string[], citySlug: string | null, now = new Date()): Promise<string[]> {
  const stores = await db.store.findMany({ where: publicStoreListingWhere({ citySlug }, now), select: { id: true } });
  if (!stores.length || !categoryIds.length) return [];
  const storeIds = stores.map((store) => store.id);
  const query = categoryIds.length > 1 ? sizeProbeQuery(categoryIds, storeIds) : sizeDistinctQuery(categoryIds, storeIds);
  const rows = await db.$queryRaw<{ key: string }[]>(query);
  return rows.map((row) => row.key).filter(isOfferedSizeKey).sort(compareSizeKeys);
}

/** Kept on globalThis so route handlers and pages share one instance even if the bundler duplicates this module. */
const globalForSizes = globalThis as unknown as { bagatiSizeFacetCache?: KeyedTtlCache<string, readonly string[]> };
function cache() {
  return globalForSizes.bagatiSizeFacetCache ??= createKeyedTtlCache<string, readonly string[]>({ ttlMs: SIZE_FACET_CACHE_TTL_MS, maxKeys: SIZE_FACET_CACHE_MAX_KEYS });
}

/** The sizes the page of this category and city offers; null = no size filter here (no such category, or it needs no size). */
export async function offeredCatalogSizes(categorySlug: string | null | undefined, citySlug: string | null | undefined): Promise<readonly string[] | null> {
  if (!categorySlug) return null;
  const { rows } = await getPublicCategoryData(citySlug || null);
  const category = sizeFilterCategory(rows, categorySlug);
  if (!category) return null;
  // An unknown ?city= shares one key (it matches no store), so random values cannot push real entries out.
  const city = citySlug ? publicCityKey(citySlug, await getActiveCities()) : null;
  return cache().get(`${category.id} ${city ?? ""}`, () => loadOfferedSizes(prisma, category.scopeIds, city));
}

/** The product APIs: the `size` parameters of a request -> the catalog's `sizes` filter. No parameter: nothing is read. */
export async function requestedCatalogSizes(values: readonly string[], categorySlug: string | null | undefined, citySlug: string | null | undefined): Promise<string[] | undefined> {
  const chosen = parseCatalogSizes(values);
  return chosen.length ? sizesToSearch(chosen, await offeredCatalogSizes(categorySlug, citySlug)) : undefined;
}
