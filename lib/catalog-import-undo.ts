/**
 * PRODUCT-ENTRY-P2 (owner Q5): the seller's "Bu idxalın qaralamalarını sil" (undo one import). Seller only: the admin
 * import keeps no product ids. No schema change: ImportJobRow already keeps the id of the product each row created.
 *
 * A product is removed only when ALL of these hold (checked again under the product lock, in the same transaction as
 * the delete):
 *   - this import's row CREATED it (row status CREATED, productId set, processedAt set), in this seller's store;
 *   - it is still a DRAFT (publishing, archiving or any edit of an active product leaves it alone);
 *   - nothing changed it after the import wrote it (product row, stock rows, variants, stock history: see
 *     undoableCondition), and no other import row (a later "update" import) points at it;
 *   - it has no order line at all (lib/product-removal.ts rule, owner rule 2).
 * The delete itself is lib/product-removal.ts "delete" (cart lines, CASCADE, one audit row per product, photo files
 * removed after the commit only when no longer used), in batches of PRODUCT_ACTION_MAX products per transaction.
 */
import { Prisma } from "@prisma/client";
import { PRODUCT_ACTION_MAX } from "@/lib/product-lifecycle-text";
import { runProductActionInTransaction, type ImageCandidate } from "@/lib/product-removal";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma transaction client or prisma itself.
type Db = any;

/**
 * "Not edited after the import", measured only with Prisma's own timestamps (one clock, UTC):
 *   - the product row was never written again: updatedAt = createdAt (the job's createMany sets both to the same
 *     instant; every later Prisma write moves updatedAt, and a raw-SQL write uses the database clock, which differs);
 *   - its stock rows, variants and stock-history rows were all written within WRITE_WINDOW of the product row. The
 *     import writes them in the SAME transaction as the product, and that transaction has Prisma's default 5 s limit
 *     (app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts), so anything later is a change made afterwards
 *     (for example the seller's stock form, which writes only the stock row and a stock-history row).
 * ImportJobRow.processedAt is NOT used: it is the application clock, not the database's, so its millisecond can even
 * come before the product's (PRODUCT-ENTRY-P2 browser check: 6 ms earlier). Rows written before CLEANUP-1B may also
 * be in the database session time zone (the route used `::timestamp`; it now writes utcTimestamp).
 * If Prisma ever stamped createdAt and updatedAt separately, untouched products would look edited: fewer deleted,
 * never more.
 */
const WRITE_WINDOW = Prisma.sql`(product."createdAt" + interval '5 seconds')`;

/** The WHERE part shared by the count and the batch (one place, so the button and the delete never disagree). */
function undoableCondition(storeId: string): Prisma.Sql {
  return Prisma.sql`
    jobRow."status" = 'CREATED'
    AND jobRow."productId" IS NOT NULL
    AND jobRow."processedAt" IS NOT NULL
    AND job."storeId" = ${storeId}
    AND product."storeId" = ${storeId}
    AND product."status" = 'DRAFT'
    AND product."updatedAt" = product."createdAt"
    AND NOT EXISTS (SELECT 1 FROM "OrderItem" AS item WHERE item."productId" = product."id")
    AND NOT EXISTS (SELECT 1 FROM "Inventory" AS stock WHERE stock."productId" = product."id" AND stock."updatedAt" > ${WRITE_WINDOW})
    AND NOT EXISTS (SELECT 1 FROM "ProductVariant" AS variant WHERE variant."productId" = product."id" AND variant."updatedAt" > ${WRITE_WINDOW})
    AND NOT EXISTS (
      SELECT 1 FROM "InventoryAdjustment" AS history JOIN "Inventory" AS stock ON stock."id" = history."inventoryId"
      WHERE stock."productId" = product."id" AND history."createdAt" > ${WRITE_WINDOW}
    )
    AND NOT EXISTS (SELECT 1 FROM "ImportJobRow" AS other WHERE other."productId" = product."id" AND other."id" <> jobRow."id")
  `;
}

const FROM = Prisma.sql`
  FROM "ImportJobRow" AS jobRow
  JOIN "ImportJob" AS job ON job."id" = jobRow."jobId"
  JOIN "Product" AS product ON product."id" = jobRow."productId"
`;

/** Per job id: how many drafts "undo" would delete now (0 for jobs without any). */
export async function countUndoableImportDrafts(db: Db, storeId: string, jobIds: readonly string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!jobIds.length) return counts;
  const rows: Array<{ jobId: string; count: number }> = await db.$queryRaw(Prisma.sql`
    SELECT jobRow."jobId" AS "jobId", count(DISTINCT product."id")::int AS "count"
    ${FROM}
    WHERE jobRow."jobId" IN (${Prisma.join([...jobIds])}) AND ${undoableCondition(storeId)}
    GROUP BY jobRow."jobId"
  `);
  for (const row of rows) counts.set(row.jobId, Number(row.count));
  return counts;
}

async function undoableIds(tx: Db, storeId: string, jobId: string, among: readonly string[] | null): Promise<string[]> {
  const rows: Array<{ id: string }> = await tx.$queryRaw(Prisma.sql`
    SELECT DISTINCT product."id" AS "id"
    ${FROM}
    WHERE jobRow."jobId" = ${jobId} AND ${undoableCondition(storeId)}
      ${among ? Prisma.sql`AND product."id" IN (${Prisma.join([...among])})` : Prisma.empty}
    ORDER BY product."id"
    LIMIT ${PRODUCT_ACTION_MAX}
  `);
  return rows.map((row) => row.id);
}

/**
 * One batch (at most PRODUCT_ACTION_MAX products) inside a caller-owned transaction. The job row is locked first, so
 * two undo requests (or an undo and a chunk of the same job) run one after the other.
 */
export async function undoImportDraftsBatch(tx: Db, input: { storeId: string; jobId: string; userId: string; now?: Date }): Promise<{ found: boolean; deleted: number; images: ImageCandidate[] }> {
  const job: Array<{ id: string }> = await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "ImportJob" WHERE "id" = ${input.jobId} AND "storeId" = ${input.storeId} FOR UPDATE`);
  if (!job.length) return { found: false, deleted: 0, images: [] };
  const candidates = await undoableIds(tx, input.storeId, input.jobId, null);
  if (!candidates.length) return { found: true, deleted: 0, images: [] };
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Product" WHERE "id" IN (${Prisma.join(candidates)}) ORDER BY "id" FOR UPDATE`);
  // Again under the lock: an edit, publish or order that committed meanwhile removes the product from the list.
  const eligible = await undoableIds(tx, input.storeId, input.jobId, candidates);
  if (!eligible.length) return { found: true, deleted: 0, images: [] };
  const { rows, images } = await runProductActionInTransaction(tx, {
    actor: { kind: "SELLER", userId: input.userId },
    action: "delete",
    ids: eligible,
    storeId: input.storeId,
    now: input.now,
  });
  return { found: true, deleted: rows.filter((row) => row.result === "DELETED").length, images };
}
