/**
 * SIZE-2 S7a-2: the plan's active-variant limit in the SELLER imports (the admin import already had it,
 * lib/admin-product-safety.ts). Imported variants are created active and drafts count toward the limit
 * (PRODUCT-LIFECYCLE-1 G3), so they are counted before they are written. Existing refusal text
 * (VARIANT_LIMIT_REACHED, lib/subscription-entitlements.ts). A file without variants costs no extra query.
 * Every caller holds the store lock (lockStoreEntitlement), so two imports cannot pass the check together.
 */
import { Prisma } from "@prisma/client";
import { MAX_IMPORT_VARIANTS_PER_PRODUCT, parseImportVariants } from "@/lib/product-import";
import { activeVariantLimitWhere, assertVariantLimit, EntitlementError, planEntitlements, type EntitlementPlan, type SellerWording } from "@/lib/subscription-entitlements";

type CheckedRow = { status: string; action: string; product: { variants: readonly unknown[] } };

/** The variants the checked rows will create (only rows that are written, only new products). */
export function newImportVariantCount(rows: readonly CheckedRow[]): number {
  return rows.reduce((sum, row) => sum + ((row.status === "VALID" || row.status === "WARNING") && row.action === "create" ? row.product.variants.length : 0), 0);
}

/** Refuses (EntitlementError) when the new variants do not fit. Called before any write of the same transaction. */
export async function assertImportVariantLimit(tx: unknown, storeId: string, plan: EntitlementPlan | null, newActiveVariants: number, wording?: SellerWording) {
  if (newActiveVariants <= 0) return;
  if (!plan) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null, undefined, undefined, wording);
  await assertVariantLimit(tx, storeId, plan, "", newActiveVariants, wording);
}

export const IMPORT_VARIANT_SCAN_ROWS = 200;

type JobScanClient = {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
  productVariant: { count(args: { where: ReturnType<typeof activeVariantLimitWhere> }): Promise<number> };
};

/**
 * A job writes 50 rows at a time, so the per-chunk check alone would stop in the middle of a file. This one looks at ALL
 * waiting rows when the job starts (or is resumed) and refuses the whole file before its first product is written.
 * It counts what the variant cells hold (a cell that can never be imported, broken or above the per-product maximum,
 * counts 0); a row refused later for another reason is counted too, so the check can only be stricter than needed.
 * Bounded: it reads only the variant cell, page by page, and stops as soon as the limit is passed.
 */
export async function assertImportJobVariantLimit(tx: JobScanClient, input: { jobId: string; storeId: string; plan: EntitlementPlan; variantsColumn: string; wording?: SellerWording }) {
  const limit = planEntitlements[input.plan].activeVariants;
  let current: number | null = null;
  let incoming = 0;
  for (let after = 0; ;) {
    const page: { rowNumber: number; cell: string }[] = await tx.$queryRaw(Prisma.sql`
      SELECT "rowNumber", "sourceData"->>${input.variantsColumn}::text AS "cell"
      FROM "ImportJobRow"
      WHERE "jobId" = ${input.jobId} AND "status" = 'PENDING' AND "rowNumber" > ${after}
        AND COALESCE("sourceData"->>${input.variantsColumn}::text, '') <> ''
      ORDER BY "rowNumber" ASC
      LIMIT ${IMPORT_VARIANT_SCAN_ROWS}`);
    if (!page.length) return;
    for (const row of page) {
      const { variants } = parseImportVariants(row.cell);
      if (variants.length <= MAX_IMPORT_VARIANTS_PER_PRODUCT) incoming += variants.length;
    }
    if (incoming > 0) {
      current ??= await tx.productVariant.count({ where: activeVariantLimitWhere(input.storeId) });
      if (current + incoming > limit) throw new EntitlementError("VARIANT_LIMIT_REACHED", input.plan, current, limit, input.wording);
    }
    if (page.length < IMPORT_VARIANT_SCAN_ROWS) return;
    after = page[page.length - 1].rowNumber;
  }
}
