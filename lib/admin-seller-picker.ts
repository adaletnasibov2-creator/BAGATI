/**
 * DEVICES-2 (R1): the seller list of the admin "Cihazlar" tab. Owner decision (option C): "contains" search on the
 * seller's e-mail, the seller name and the store names, over the SELLER tables only, never the whole user table.
 *
 * Three bounded queries per page, no N+1:
 *  1. sellers: driven by "VendorProfile" (one row per seller), joined to "User" by its primary key, newest first by
 *     the VendorProfile primary key, PAGE_SIZE + 1 rows (the extra row only says "there is a next page", no COUNT);
 *  2. store names of those sellers ("Store" by "vendorId": index Store(vendorId, cityId));
 *  3. open devices + newest recorded activity of those users, one GROUP BY over "AuthSession" by "userId"
 *     (indexes AuthSession(userId, revokedAt) / (userId, deviceHash)).
 * The typed text is matched with ILIKE on the escaped pattern (adminLikePattern: % _ \ are literal).
 */
import { Prisma } from "@prisma/client";
import { adminLikePattern } from "@/lib/admin-list-where";
import { utcTimestamp } from "@/lib/sql-timestamp";

export const SELLER_PAGE_SIZE = 20;
export const SELLER_SEARCH_MAX = 100;
/** A seller row shows at most this many store names; the rest is "+n mağaza" (N11). */
export const SELLER_ROW_STORES = 3;

export type SellerPickerRow = {
  userId: string;
  displayName: string;
  email: string;
  isActive: boolean;
  stores: string[];
  moreStores: number;
  openDevices: number;
  lastActive: Date | null;
};
export type SellerPickerPage = { rows: SellerPickerRow[]; page: number; hasNext: boolean };

type RawDb = { $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T> };

/** The search text as typed (trimmed, at most SELLER_SEARCH_MAX characters). */
export function sellerSearchText(raw: string | undefined): string {
  return (raw ?? "").trim().slice(0, SELLER_SEARCH_MAX);
}
/** Page number from the query (1 when missing or invalid). */
export function sellerPageNumber(raw: string | undefined): number {
  const page = Math.floor(Number(raw));
  return Number.isFinite(page) && page >= 1 ? Math.min(page, 10_000) : 1;
}

/** Query 1 (exported for the EXPLAIN proof): one page of sellers, newest first. */
export function sellerPageQuery(q: string, page: number): Prisma.Sql {
  const pattern = adminLikePattern(q);
  const search = q
    ? Prisma.sql`AND (vp."displayName" ILIKE ${pattern} OR u."email" ILIKE ${pattern}
        OR EXISTS (SELECT 1 FROM "Store" s WHERE s."vendorId" = vp."id" AND s."name" ILIKE ${pattern}))`
    : Prisma.empty;
  return Prisma.sql`
    SELECT vp."id" AS "vendorId", vp."userId", vp."displayName", u."email", u."isActive"
    FROM "VendorProfile" vp
    JOIN "User" u ON u."id" = vp."userId"
    WHERE u."role" = 'VENDOR' ${search}
    ORDER BY vp."id" DESC
    LIMIT ${SELLER_PAGE_SIZE + 1} OFFSET ${(page - 1) * SELLER_PAGE_SIZE}`;
}

/** Query 3 (exported for the EXPLAIN proof): open devices and newest recorded activity per user. */
export function sellerSessionStatsQuery(userIds: string[], now: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT "userId",
      COUNT(DISTINCT COALESCE("deviceHash", "id")) FILTER (WHERE "revokedAt" IS NULL AND "expiresAt" > ${utcTimestamp(now)})::int AS "openDevices",
      MAX("lastSeenAt") AS "lastActive"
    FROM "AuthSession"
    WHERE "userId" = ANY(${userIds}::text[])
    GROUP BY "userId"`;
}

export async function loadSellerPage(db: RawDb, input: { q: string; page: number; now: Date }): Promise<SellerPickerPage> {
  const found = await db.$queryRaw<Array<{ vendorId: string; userId: string; displayName: string; email: string; isActive: boolean }>>(sellerPageQuery(input.q, input.page));
  const hasNext = found.length > SELLER_PAGE_SIZE;
  const sellers = found.slice(0, SELLER_PAGE_SIZE);
  if (!sellers.length) return { rows: [], page: input.page, hasNext: false };
  const [stores, stats] = await Promise.all([
    db.$queryRaw<Array<{ vendorId: string; name: string }>>(Prisma.sql`
      SELECT "vendorId", "name" FROM "Store"
      WHERE "vendorId" = ANY(${sellers.map((seller) => seller.vendorId)}::text[])
      ORDER BY "createdAt" ASC, "id" ASC`),
    db.$queryRaw<Array<{ userId: string; openDevices: number; lastActive: Date | null }>>(sellerSessionStatsQuery(sellers.map((seller) => seller.userId), input.now)),
  ]);
  const storesBy = new Map<string, string[]>();
  for (const store of stores) storesBy.set(store.vendorId, [...(storesBy.get(store.vendorId) ?? []), store.name]);
  const statsBy = new Map(stats.map((row) => [row.userId, row]));
  return {
    page: input.page,
    hasNext,
    rows: sellers.map((seller) => {
      const names = storesBy.get(seller.vendorId) ?? [];
      const stat = statsBy.get(seller.userId);
      return {
        userId: seller.userId, displayName: seller.displayName, email: seller.email, isActive: seller.isActive,
        stores: names.slice(0, SELLER_ROW_STORES), moreStores: Math.max(0, names.length - SELLER_ROW_STORES),
        openDevices: stat?.openDevices ?? 0, lastActive: stat?.lastActive ? new Date(stat.lastActive) : null,
      };
    }),
  };
}

/** A full e-mail address typed into the search: the page then opens that account (any role), as before DEVICES-2. */
export function looksLikeFullEmail(q: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q);
}
