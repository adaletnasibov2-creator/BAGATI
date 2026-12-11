/**
 * SELLER-API-1: the per-store seller API (pure tests, no database). Commit 1: the migration is additive and can run twice,
 * and the Prisma schema matches it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const MIGRATION = "prisma/migrations/20261211120000_seller_api/migration.sql";
const model = (name: string) => {
  const match = read("prisma/schema.prisma").match(new RegExp(`\\nmodel ${name} \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `model ${name}`);
  return match[1];
};
/** The SQL without comments, one statement per item ($$ … $$ bodies stay whole). */
const statements = () => {
  const sql = read(MIGRATION).replace(/--[^\n]*/g, "");
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < sql.length; index += 1) {
    if (sql.startsWith("$$", index)) { quoted = !quoted; current += "$$"; index += 1; continue; }
    if (sql[index] === ";" && !quoted) { out.push(current.trim()); current = ""; continue; }
    current += sql[index];
  }
  if (current.trim()) out.push(current.trim());
  return out.filter(Boolean);
};

test("migration: LF line endings (CLEANUP-1 rule for SQL files)", () => {
  assert.equal(read(MIGRATION).includes("\r"), false);
});

test("migration: additive only: no DROP of data, no UPDATE/DELETE/TRUNCATE, no column type change, no backfill", () => {
  const sql = read(MIGRATION).replace(/--[^\n]*/g, "");
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT|FUNCTION|TYPE|SCHEMA)\b/i);
  assert.doesNotMatch(sql, /\b(DELETE\s+FROM|TRUNCATE|INSERT\s+INTO)\b/i);
  assert.doesNotMatch(sql, /^\s*UPDATE\s+"/im);
  assert.doesNotMatch(sql, /ALTER\s+COLUMN/i);
  assert.doesNotMatch(sql, /RENAME/i);
  // The only DROP is the guard that lets the new trigger be created again.
  assert.deepEqual(sql.match(/\bDROP\s+\w+[^;]*/gi), ['DROP TRIGGER IF EXISTS "StoreOrder_updatedAt_trigger" ON "StoreOrder"']);
});

test("migration: every statement can run twice (IF NOT EXISTS / OR REPLACE / guarded constraints)", () => {
  for (const statement of statements()) {
    if (/^CREATE\s+(UNIQUE\s+)?INDEX/i.test(statement)) assert.match(statement, /INDEX IF NOT EXISTS/i, statement);
    else if (/^CREATE\s+TABLE/i.test(statement)) assert.match(statement, /TABLE IF NOT EXISTS/i, statement);
    else if (/^ALTER\s+TABLE[^;]*ADD\s+COLUMN/i.test(statement)) assert.match(statement, /ADD COLUMN IF NOT EXISTS/i, statement);
    else if (/^CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i.test(statement)) assert.match(statement, /CREATE OR REPLACE FUNCTION/i, statement);
    else if (/^CREATE\s+TRIGGER/i.test(statement)) assert.ok(true);
    else if (/^DROP\s+TRIGGER/i.test(statement)) assert.match(statement, /IF EXISTS/i, statement);
    else if (/^DO\s+\$\$/i.test(statement)) {
      const adds = statement.match(/ADD CONSTRAINT "([^"]+)"/g) ?? [];
      const guards = statement.match(/c\.conname = '([^']+)'/g) ?? [];
      assert.equal(adds.length, guards.length, "each constraint has its own pg_constraint guard");
      for (const add of adds) assert.ok(statement.includes(`c.conname = '${add.slice(16, -1)}'`), add);
    } else assert.fail(`unexpected statement: ${statement.slice(0, 80)}`);
  }
});

test("migration: new columns on existing tables are nullable without default (instant, old rows untouched)", () => {
  const columns = read(MIGRATION).match(/ALTER TABLE "\w+" ADD COLUMN IF NOT EXISTS "\w+" [^;]+;/g) ?? [];
  assert.deepEqual(columns, [
    'ALTER TABLE "Inventory" ADD COLUMN IF NOT EXISTS "apiStockAsOf" TIMESTAMP(3);',
    'ALTER TABLE "InventoryAdjustment" ADD COLUMN IF NOT EXISTS "sellerApiKeyId" TEXT;',
    'ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "apiPriceAt" TIMESTAMP(3);',
    'ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "apiPriceAsOf" TIMESTAMP(3);',
    'ALTER TABLE "ProductVariant" ADD COLUMN IF NOT EXISTS "apiPriceAt" TIMESTAMP(3);',
    'ALTER TABLE "ProductVariant" ADD COLUMN IF NOT EXISTS "apiPriceAsOf" TIMESTAMP(3);',
    'ALTER TABLE "StoreOrder" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3);',
  ]);
  assert.match(read(MIGRATION), /FOREIGN KEY \("sellerApiKeyId"\)[^;]*NOT VALID;/, "the history table is not scanned");
});

test("migration: the store-order trigger sets only the new updatedAt column, in UTC like every Prisma DateTime", () => {
  const fn = read(MIGRATION).match(/FUNCTION bagati_store_order_updated_at\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)![1];
  assert.deepEqual(fn.match(/NEW\."\w+"/g), ['NEW."updatedAt"']);
  assert.match(fn, /clock_timestamp\(\) AT TIME ZONE 'UTC'/);
  assert.match(read(MIGRATION), /BEFORE INSERT OR UPDATE ON "StoreOrder"\s+FOR EACH ROW EXECUTE FUNCTION bagati_store_order_updated_at\(\)/);
});

test("schema: the new fields are optional and never set by Prisma itself", () => {
  assert.match(model("Product"), /\n\s+apiPriceAt\s+DateTime\?\s*\r?\n\s+apiPriceAsOf\s+DateTime\?/);
  assert.match(model("ProductVariant"), /\n\s+apiPriceAt\s+DateTime\?\s*\r?\n\s+apiPriceAsOf\s+DateTime\?/);
  assert.match(model("Inventory"), /\n\s+apiStockAsOf\s+DateTime\?\s*\r?\n/);
  assert.match(model("InventoryAdjustment"), /\n\s+sellerApiKeyId\s+String\?\s*\r?\n/);
  // Kept by the database trigger: a plain optional field, NOT @updatedAt (Prisma would then write it on every update).
  assert.match(model("StoreOrder"), /\n\s+updatedAt\s+DateTime\?\s*\r?\n/);
  assert.doesNotMatch(model("StoreOrder"), /updatedAt[^\n]*@updatedAt/);
});

test("schema: the three new models match the migration's tables", () => {
  const sql = read(MIGRATION);
  for (const name of ["SellerApiKey", "SellerApiRequest", "SellerApiLog"]) {
    const table = sql.match(new RegExp(`CREATE TABLE IF NOT EXISTS "${name}" \\(([\\s\\S]*?)\\n\\);`))![1];
    const sqlColumns = [...table.matchAll(/^\s+"(\w+)"/gm)].map((match) => match[1]).sort();
    const prismaColumns = [...model(name).matchAll(/^\s+(\w+)\s+(String|Int|DateTime|Json)\b/gm)].map((match) => match[1]).sort();
    assert.deepEqual(prismaColumns, sqlColumns, name);
  }
  assert.match(model("SellerApiKey"), /prefix\s+String\s+@unique/);
  assert.match(model("SellerApiRequest"), /@@unique\(\[keyId, idempotencyKey\]\)/);
});
