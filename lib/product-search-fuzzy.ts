/**
 * SEARCH-QUALITY-1 (D3): "similar products" when a search finds nothing ("Koynak", "kynek"). Needs the pg_trgm
 * extension (release-output/search-quality-1/trgm.sql, optional). Without it this returns no ids and the page shows
 * the normal "Məhsul tapılmadı"; nothing else depends on the extension.
 *
 * Only ids come from raw SQL (ACTIVE products whose folded name is similar to the folded search); the page then reads
 * them through the normal public catalog filter (lib/public-product-catalog.ts, `onlyIds`), so store eligibility,
 * city, category, store, price and stock rules are exactly the same as for every other list.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { searchTokens } from "@/lib/search-fold";

/** pg_trgm word_similarity threshold (the extension's default for similarity() is 0.3). */
export const FUZZY_SIMILARITY_THRESHOLD = 0.3;
/** At most this many similar ids are read; the page shows at most 48 of them (one page, no paging). */
export const FUZZY_MAX_IDS = 200;
/** A folded search shorter than this gets no similar products (too few trigrams). */
export const FUZZY_MIN_LENGTH = 3;
/** How long one process trusts its "is pg_trgm installed?" answer. */
export const PG_TRGM_CHECK_TTL_MS = 5 * 60_000;

type FuzzyClient = Pick<PrismaClient, "$queryRaw" | "$executeRaw" | "$transaction">;

let trgmCheck: { at: number; value: boolean } | null = null;
let trgmOverride: boolean | null = null;

/**
 * Whether word_similarity(text, text) resolves on this connection's search_path (pg_trgm installed and visible).
 * A failed check answers false and is not kept.
 */
export async function pgTrgmAvailable(db: Pick<PrismaClient, "$queryRaw">, now = Date.now()): Promise<boolean> {
  if (trgmOverride !== null) return trgmOverride;
  if (trgmCheck && now - trgmCheck.at < PG_TRGM_CHECK_TTL_MS) return trgmCheck.value;
  try {
    const rows = await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regprocedure('word_similarity(text,text)') IS NOT NULL AS ok`;
    const value = rows[0]?.ok === true;
    trgmCheck = { at: now, value };
    return value;
  } catch (error) {
    console.warn(JSON.stringify({ event: "product_search.trgm_check_failed", code: errorCode(error) }));
    return false;
  }
}

/** Tests only: force the pg_trgm answer (true / false) or go back to the real check (null); clears the cache. */
export function setPgTrgmAvailableForTests(value: boolean | null): void {
  trgmOverride = value;
  trgmCheck = null;
}

function errorCode(error: unknown): string {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
}

/**
 * Ids of ACTIVE products with a similar folded name: best matching word first, then the closest whole name ("Köynək"
 * before "Pambıq köynək 1" for "Koynak"), then newest. [] without pg_trgm, for a
 * search without words, or on any database error (the fallback must never break the page).
 */
export async function findSimilarProductIds(db: FuzzyClient, raw: string | null | undefined): Promise<string[]> {
  const needle = searchTokens(raw).stemmed;
  if (needle.length < FUZZY_MIN_LENGTH) return [];
  if (!(await pgTrgmAvailable(db))) return [];
  try {
    // SET LOCAL-style threshold for the `<%` operator (it can use the optional GIN index), in one short transaction.
    const [, rows] = await db.$transaction([
      db.$executeRaw`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(FUZZY_SIMILARITY_THRESHOLD)}, true)`,
      db.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Product"
        WHERE "status" = 'ACTIVE' AND "searchName" IS NOT NULL AND ${needle} <% "searchName"
        ORDER BY word_similarity(${needle}, "searchName") DESC, similarity(${needle}, "searchName") DESC, "createdAt" DESC, "id" DESC
        LIMIT ${FUZZY_MAX_IDS}`,
    ]);
    return rows.map((row) => row.id);
  } catch (error) {
    console.warn(JSON.stringify({ event: "product_search.similar_failed", code: errorCode(error) }));
    return [];
  }
}
