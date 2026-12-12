import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { assertImportJobVariantLimit, assertImportVariantLimit, IMPORT_VARIANT_SCAN_ROWS, newImportVariantCount } from "@/lib/import-variant-limit";
import { EntitlementError, entitlementErrorMessage, planEntitlements } from "@/lib/subscription-entitlements";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const row = (variants: number, status = "VALID", action = "create") => ({ status, action, product: { variants: Array.from({ length: variants }) } });
const isLimit = (error: unknown) => error instanceof EntitlementError && error.code === "VARIANT_LIMIT_REACHED";

test("only rows that will be written and create a product count", () => {
  assert.equal(newImportVariantCount([row(3), row(2, "WARNING"), row(9, "INVALID"), row(9, "SKIPPED"), row(9, "VALID", "update"), row(0)]), 5);
});

test("exact check: fits at the limit, refused above it, no query without variants, a plan is required", async () => {
  const limit = planEntitlements.BASIC.activeVariants;
  let counts = 0;
  // assertVariantLimit counts the store's variants and the (new, so empty) product's own.
  const tx = (current: number) => ({ productVariant: { count: async ({ where }: { where: { productId?: string } }) => { counts += 1; return "productId" in where ? 0 : current; } } });
  await assertImportVariantLimit(tx(limit - 4), "s1", "BASIC", 4);
  await assert.rejects(assertImportVariantLimit(tx(limit - 4), "s1", "BASIC", 5), isLimit);
  counts = 0;
  await assertImportVariantLimit(tx(limit), "s1", "BASIC", 0);
  assert.equal(counts, 0);
  await assert.rejects(assertImportVariantLimit(tx(0), "s1", null, 1), (error) => error instanceof EntitlementError && error.code === "SUBSCRIPTION_REQUIRED");
});

const cell = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ name: `V${i}`, options: { Ölçü: String(i) } })));
function jobClient(cells: string[], current: number) {
  const calls = { pages: 0, counts: 0 };
  const rows = cells.map((value, index) => ({ rowNumber: index + 1, cell: value }));
  return {
    calls,
    $queryRaw: async (query: { values: unknown[]; sql: string }) => {
      calls.pages += 1;
      assert.match(query.sql, /"status" = 'PENDING'/);
      const after = query.values.find((value) => typeof value === "number") as number;
      return rows.filter((item) => item.rowNumber > after).slice(0, IMPORT_VARIANT_SCAN_ROWS) as never;
    },
    productVariant: { count: async () => { calls.counts += 1; return current; } },
  };
}
const scan = (client: ReturnType<typeof jobClient>) => assertImportJobVariantLimit(client, { jobId: "j1", storeId: "s1", plan: "BASIC", variantsColumn: "v" });

test("job start: the whole file must fit before anything is written, across several pages", async () => {
  const limit = planEntitlements.BASIC.activeVariants;
  const cells = Array.from({ length: 250 }, () => cell(2)); // 500 variants in two pages
  const fits = jobClient(cells, limit - 500);
  await scan(fits);
  assert.equal(fits.calls.pages, 2);
  assert.equal(fits.calls.counts, 1);
  await assert.rejects(scan(jobClient(cells, limit - 499)), isLimit);
});

test("job start: stops reading as soon as the limit is passed; cells that can never be imported count 0; no variants, no count", async () => {
  const limit = planEntitlements.BASIC.activeVariants;
  const huge = jobClient(Array.from({ length: 2000 }, () => cell(50)), 0);
  await assert.rejects(scan(huge), isLimit);
  assert.equal(huge.calls.pages, 1, "200 rows x 50 already pass 3000");
  await scan(jobClient(["not json", cell(51), cell(1)], limit - 1));
  const none = jobClient([], limit);
  await scan(none);
  assert.deepEqual(none.calls, { pages: 1, counts: 0 });
});

test("the existing refusal text is used (no new text)", () => {
  assert.equal(entitlementErrorMessage(new EntitlementError("VARIANT_LIMIT_REACHED", "BASIC")), "BASIC paketində maksimum 3 000 aktiv variant mümkündür. Daha çox variant üçün PRO paketinə keçin.");
});

test("both seller paths check under the store lock and before the first write; a refused job keeps its reason", () => {
  const job = read("app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts");
  const at = (part: string) => { const index = job.indexOf(part); assert.ok(index >= 0, part); return index; };
  assert.ok(at("lockStoreEntitlement(tx, access.storeId)") < at("await assertImportJobVariantLimit(tx,"));
  assert.ok(at("await assertImportVariantLimit(tx, access.storeId, entitlement.plan, newImportVariantCount(checked), sellerWording(entitlement));") < at("withImportPersistenceSavepoint(tx, () =>"));
  assert.match(job, /if \(job\.status === "QUEUED" && mapping\.variants && job\.mode !== "update" && entitlement\.plan\)/);
  assert.match(job, /error\.code === "VARIANT_LIMIT_REACHED"[^]*?status: "FAILED", lastError: entitlementErrorMessage\(error\)/);
  const legacy = read("app/api/vendor/[storeId]/[section]/route.ts");
  // FIRST-DAY-1: the locked store also gives the words of the refusal; still the lock first, then the check.
  const check = legacy.indexOf("const locked=await lockStoreEntitlement(tx,storeId);await assertImportVariantLimit(tx,storeId,locked.plan,newVariants,sellerWording(locked));");
  assert.ok(check > 0 && check < legacy.indexOf("const product=await tx.product.create({data:{id:productId,storeId"));
  assert.match(legacy, /if\(error instanceof EntitlementError\)return entitlementErrorResponse\(error\);return NextResponse/);
});
