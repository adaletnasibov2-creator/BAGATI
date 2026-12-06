import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { productStockSummary, rowStockLevel, sellableStockRows, STOCK_LEVEL_TEXT, stockLevelText, stockLevelTone } from "@/lib/stock-level";
import { countProductsWithLowStock, matchesProductStockFilter } from "@/lib/vendor-inventory";
import { stockLevelOfRaw } from "@/lib/vendor-stock-summary";

const row = (quantity: number, reserved = 0, lowStockThreshold = 5, variantId: string | null = null) => ({ quantity, reserved, lowStockThreshold, variantId });
const source = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

test("SIZE-2 STOCK: approved texts K1-K4 exactly", () => {
  assert.equal(STOCK_LEVEL_TEXT.low, "Az qalıb");
  assert.equal(STOCK_LEVEL_TEXT.out, "Stokda yoxdur");
  assert.equal(STOCK_LEVEL_TEXT.someOut, "Bəzi seçimlər bitib");
  assert.equal(STOCK_LEVEL_TEXT.threshold(5), "Xəbərdarlıq həddi: 5");
  assert.equal(stockLevelText("ok"), null);
  assert.deepEqual(["out", "someOut", "low", "ok"].map((level) => stockLevelTone(level as never)), ["danger", "gold", "gold", "neutral"]);
});

test("row level: 0 -> out, at or below its own threshold -> low (5 of 5 is low, 2 of 1 is ok)", () => {
  assert.equal(rowStockLevel(row(0)), "out");
  assert.equal(rowStockLevel(row(3, 3)), "out");
  assert.equal(rowStockLevel(row(5)), "low");
  assert.equal(rowStockLevel(row(6)), "ok");
  assert.equal(rowStockLevel(row(2, 0, 1)), "ok");
  assert.equal(rowStockLevel(row(2, 0, 0)), "ok");
  assert.equal(rowStockLevel(row(1, 0, 1)), "low");
});

test("owner's screenshot: Stok 5 with the default level 5 is low; Stok 2 with a level of 0 or 1 is ok (and K4 says why)", () => {
  const five = productStockSummary({ inventory: [row(5)], variants: [] });
  assert.deepEqual([five.level, five.available, five.threshold], ["low", 5, 5]);
  const two = productStockSummary({ inventory: [row(2, 0, 1)], variants: [] });
  assert.deepEqual([two.level, two.available, two.threshold], ["ok", 2, 1]);
});

test("sellable rows follow the buyer rule: active variants, else the own row", () => {
  // Flat list (seller list route sends all rows + every variant with isActive and nested rows).
  const own = row(7, 0, 5, null);
  const m = { ...row(0, 0, 5, "m") }, l = { ...row(20, 0, 5, "l") }, off = { ...row(50, 0, 5, "x") };
  const nested = { inventory: [own, m, l, off], variants: [{ id: "m", isActive: true, inventory: [m] }, { id: "l", isActive: true, inventory: [l] }, { id: "x", isActive: false, inventory: [off] }] };
  assert.deepEqual(sellableStockRows(nested), [m, l]);
  // Same product, variants without nested rows: the flat rows are matched by id.
  const flat = { inventory: [own, m, l, off], variants: [{ id: "m", isActive: true }, { id: "l", isActive: true }, { id: "x", isActive: false }] };
  assert.deepEqual(sellableStockRows(flat), [m, l]);
  // Every variant switched off: the own row is sold (before, the list showed "Stok 0" in red).
  const allOff = { inventory: [own, off], variants: [{ id: "x", isActive: false, inventory: [off] }] };
  assert.deepEqual(sellableStockRows(allOff), [own]);
  const summary = productStockSummary(allOff);
  assert.deepEqual([summary.level, summary.available], ["ok", 7]);
});

test("one sold-out size is no longer hidden by the sum (M 0 + L 20 -> someOut, available 20)", () => {
  const product = { inventory: [], variants: [{ inventory: [row(0)] }, { inventory: [row(20)] }] };
  const summary = productStockSummary(product);
  assert.deepEqual([summary.level, summary.available, summary.quantity, summary.reserved], ["someOut", 20, 20, 0]);
  assert.equal(matchesProductStockFilter(product, "low"), true);
  assert.equal(matchesProductStockFilter(product, "out"), false);
});

test("product level order: out > someOut > low > ok; thresholds that differ give no K4", () => {
  assert.equal(productStockSummary({ inventory: [], variants: [] }).level, "out");
  assert.equal(productStockSummary({ inventory: [], variants: [{ inventory: [row(0)] }, { inventory: [row(0, 0, 2)] }] }).level, "out");
  assert.equal(productStockSummary({ inventory: [], variants: [{ inventory: [row(0)] }, { inventory: [row(3)] }] }).level, "someOut");
  assert.equal(productStockSummary({ inventory: [], variants: [{ inventory: [row(3)] }, { inventory: [row(30)] }] }).level, "low");
  const ok = productStockSummary({ inventory: [], variants: [{ inventory: [row(30, 0, 2)] }, { inventory: [row(30)] }] });
  assert.deepEqual([ok.level, ok.threshold], ["ok", null]);
  // Reserved is subtracted per row: 8-4 = 4 <= 5.
  assert.equal(productStockSummary({ inventory: [row(8, 4)], variants: [] }).level, "low");
});

test("analytics count = products needing attention (any level but ok), each once", () => {
  assert.equal(countProductsWithLowStock([
    { inventory: [row(5)], variants: [] },
    { inventory: [row(50)], variants: [] },
    { inventory: [row(0)], variants: [] },
    { inventory: [], variants: [{ inventory: [row(0)] }, { inventory: [row(1)] }, { inventory: [row(2)] }] },
  ]), 3);
});

test("dashboard SQL rule maps to the same levels as the helper", () => {
  assert.equal(stockLevelOfRaw({ allOut: true, someOut: true, someLow: false }), "out");
  assert.equal(stockLevelOfRaw({ allOut: false, someOut: true, someLow: true }), "someOut");
  assert.equal(stockLevelOfRaw({ allOut: false, someOut: false, someLow: true }), "low");
  assert.equal(stockLevelOfRaw({ allOut: false, someOut: false, someLow: false }), "ok");
});

test("dashboard SQL: ACTIVE products only, active variants else own row, per-row threshold, product-level counts", () => {
  const sql = source("lib/vendor-stock-summary.ts");
  assert.match(sql, /p\."status" = 'ACTIVE'::"ProductStatus"/);
  assert.match(sql, /WHEN EXISTS \(SELECT 1 FROM "ProductVariant" av WHERE av\."productId" = p\."id" AND av\."isActive"\)/);
  assert.match(sql, /THEN EXISTS \(SELECT 1 FROM "ProductVariant" v WHERE v\."id" = i\."variantId" AND v\."isActive"\)/);
  assert.match(sql, /ELSE i\."variantId" IS NULL/);
  assert.match(sql, /r\."available" > 0 AND r\."available" <= r\."threshold"/);
  assert.match(sql, /GROUP BY p\."id"/);
  assert.match(sql, /LIMIT \$\{limit\}/);
  const page = source("app/vendor/[storeId]/page.tsx");
  assert.match(page, /vendorStockCounts\(db, storeId\),\n\s+vendorStockWarnings\(db, storeId\),/);
  assert.doesNotMatch(page, /FROM "Inventory" i JOIN "Product" p/);
  assert.match(page, /\{stockLevelText\(item\.level\)\} · \{item\.available\} ədəd/);
});

test("screens use the shared rule: seller card (word + K4), Anbar rows, admin Stok column, seller API", () => {
  const card = source("components/vendor-section.tsx");
  assert.match(card, /const level:StockLevel=p\.stockLevel\?\?productStockSummary\(p\)\.level,word=stockLevelText\(level\)/);
  assert.match(card, /\{word&&<Badge tone=\{stockLevelTone\(level\)\} data-stock-word=""/);
  assert.match(card, /STOCK_LEVEL_TEXT\.threshold\(p\.lowStockThreshold\)/);
  assert.doesNotMatch(card, /available<=\(p\.lowStockThreshold\?\?Math\.max/);
  const anbar = source("components/vendor-inventory-panel.tsx");
  assert.match(anbar, /return rowStockLevel\(row\);/);
  assert.match(anbar, /\["low", STOCK_LEVEL_TEXT\.low, counts\.low/);
  assert.match(anbar, /level === "out" \? STOCK_LEVEL_TEXT\.out : level === "low" \? STOCK_LEVEL_TEXT\.low/);
  assert.match(anbar, /<option value="low">\{STOCK_LEVEL_TEXT\.low\}<\/option><option value="out">\{STOCK_LEVEL_TEXT\.out\}<\/option>/);
  const admin = source("app/admin/_sections/products.tsx");
  assert.match(admin, /cell:r=>productStockSummary\(r\)\.available/);
  assert.match(admin, /variants:\{select:\{id:true,isActive:true\}\}/);
  const api = source("app/api/vendor/[storeId]/products/route.ts");
  assert.match(api, /const stock = productStockSummary\(product\);/);
  assert.match(api, /stockLevel: stock\.level, lowStockThreshold: stock\.threshold/);
});
