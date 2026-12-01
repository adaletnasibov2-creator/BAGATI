/**
 * PUBLISH-REHEARSAL-1 P1: the two SKU lookups of lib/catalog-import-persistence.ts repeat the WHERE condition of the
 * partial canonical SKU indexes (migration 20261106030000), so Postgres can use Product_storeId_sku_canonical_key and
 * ProductVariant_sku_canonical_key (rehearsal: per call 7.35 -> 0.23 ms and 8.61 -> 0.29 ms, same matches).
 * No database: the SQL text each function sends is captured with an in-memory $queryRaw.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { findExistingProductSkuMatches, findExistingVariantSkuKeys } from "../lib/catalog-import-persistence";

const migration = readFileSync(resolve(process.cwd(), "prisma/migrations/20261106030000_canonical_sku_uniqueness/migration.sql"), "utf8");
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The non-empty condition of the partial index, for a column reference such as `product."sku"`. */
function indexPredicate(index: string, column: string): string {
  const definition = oneLine(migration.split(`CREATE UNIQUE INDEX "${index}"`)[1].split(";")[0]);
  const match = /AND (btrim\(normalize\("sku", NFKC\), .*?\) <> '')$/.exec(definition);
  assert.ok(match, `partial index condition of ${index} not found`);
  return match[1].replace('"sku"', column);
}

function capture() {
  const sent: Array<{ text: string; values: unknown[] }> = [];
  const tx = {
    $queryRaw: async (query: { text: string; values: unknown[] }) => { sent.push({ text: oneLine(query.text), values: query.values }); return []; },
  };
  return { sent, tx: tx as unknown as Parameters<typeof findExistingProductSkuMatches>[0] };
}

test("P1: the product SKU lookup carries the Product_storeId_sku_canonical_key condition", async () => {
  const { sent, tx } = capture();
  await findExistingProductSkuMatches(tx, "store-1", [" ABC-1 ", "abc-1", "Def"]);
  assert.equal(sent.length, 1);
  const predicate = indexPredicate("Product_storeId_sku_canonical_key", 'product."sku"');
  assert.ok(sent[0].text.includes(`WHERE product."sku" IS NOT NULL AND ${predicate}`), sent[0].text);
  // Unchanged parts: store scope and canonical candidates (deduplicated, lower-case, trimmed).
  assert.ok(sent[0].text.includes('ON product."storeId" = $'));
  assert.deepEqual(sent[0].values.filter((value) => value !== "store-1"), ["abc-1", "def"]);
});

test("P1: the variant SKU lookup carries the ProductVariant_sku_canonical_key condition (also with excluded ids)", async () => {
  const predicate = indexPredicate("ProductVariant_sku_canonical_key", 'variant."sku"');
  for (const exclude of [[], ["variant-9"]]) {
    const { sent, tx } = capture();
    await findExistingVariantSkuKeys(tx, ["V-1", "v-1 "], exclude);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].text.includes(`WHERE variant."sku" IS NOT NULL AND ${predicate}`), sent[0].text);
    assert.equal(sent[0].text.includes('variant."id" NOT IN'), exclude.length > 0);
  }
});

test("P1: no query is sent when no candidate SKU is left after normalization", async () => {
  const { sent, tx } = capture();
  assert.deepEqual(await findExistingProductSkuMatches(tx, "store-1", ["", "   "]), []);
  assert.equal((await findExistingVariantSkuKeys(tx, ["  "])).size, 0);
  assert.equal(sent.length, 0);
});
