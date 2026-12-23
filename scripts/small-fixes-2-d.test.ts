/**
 * SMALL-FIXES-2 (D, owner decision): the import never changes the stock of an EXISTING product (modes "update" and
 * "mixed"); the stock column is used only for new products. Stock changes go through "Stok və qiymət yenilə". The
 * check, the seller job, the older seller route and the admin import all take the stock from checkImportRows, and each
 * of them skips a null quantity, so one rule covers all writers. Note D1 is shown under the mode choice.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { checkImportRows, type ImportCategory, type ImportExistingProduct } from "../lib/product-import";
import { SMALL_FIXES_2_TEXT } from "../lib/small-fixes-2-text";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const CATEGORIES: ImportCategory[] = [{ id: "c-top", name: "Geyim", slug: "geyim", parentId: null }, { id: "c-sub", name: "Köynək", slug: "koynek", parentId: "c-top" }];
const MAPPING = { name: "Ad", sku: "Kod", price: "Qiymət", category: "Kateqoriya", quantity: "Stok" };
const EXISTING: ImportExistingProduct[] = [{ id: "p1", sku: "K-1", name: "Köynək", inventory: { quantity: 7, reserved: 5 } }];
const row = (sku: string, stock: string) => ({ Ad: "Köynək", Kod: sku, Qiymət: "10", Kateqoriya: "Geyim > Köynək", Stok: stock });
const check = (mode: "create" | "update" | "mixed", rows: Record<string, unknown>[]) => checkImportRows({ rows, mapping: MAPPING, mode, categories: CATEGORIES, brands: [], existing: EXISTING });

test("(D) update mode: an existing product's stock is never taken from the file (empty, 0, a number, below reserved, junk)", () => {
  for (const stock of ["", "0", "15", "2", "10 ədəd", "-3", "15,5", "2 000 000"]) {
    const [result] = check("update", [row("K-1", stock)]);
    assert.equal(result.action, "update", stock);
    assert.equal(result.product.quantity, null, `stock "${stock}" is not used`);
    assert.deepEqual(result.errors, [], `stock "${stock}" gives no error for an existing product`);
  }
});

test("(D) mixed mode: existing products keep their stock; NEW products still get the file's stock (and its checks)", () => {
  const results = check("mixed", [row("K-1", "2"), row("K-NEW", "12"), row("K-NEW2", ""), row("K-BAD", "10 ədəd")]);
  assert.equal(results[0].action, "update");
  assert.equal(results[0].product.quantity, null);
  assert.deepEqual(results[0].errors, []);
  assert.equal(results[1].action, "create");
  assert.equal(results[1].product.quantity, 12);
  assert.equal(results[2].product.quantity, 0);
  assert.equal(results[3].action, "create");
  assert.ok(results[3].errors.some((message) => message.includes("Stoku tam ədədlə yazın")), "a new product's stock cell is still checked");
});

test("(D) create mode is unchanged: the file's stock, 0 when empty", () => {
  const [a, b] = check("create", [row("K-2", "4"), row("K-3", "")]);
  assert.equal(a.product.quantity, 4);
  assert.equal(b.product.quantity, 0);
});

test("(D) every writer skips a null quantity (no stock write, no stock history row)", () => {
  const persistence = read("lib/catalog-import-persistence.ts");
  assert.match(persistence, /if \(!inventory \|\| \(row\.product\.quantity === null && row\.product\.lowStockThreshold === null\)\) return \[\];/);
  assert.match(persistence, /const quantity = row\.product\.quantity \?\? inventory\.quantity;/);
  assert.match(persistence, /const stockAdjustments = quantityUpdates\.filter\(\(\{ delta \}\) => delta !== 0\);/);
  const admin = read("app/api/admin/stores/[storeId]/imports/route.ts");
  assert.match(admin, /if \(typeof value\.quantity === "number" && inventory\) \{/);
  assert.match(admin, /\} else if \(typeof value\.quantity === "number"\) \{/);
  assert.match(read("app/api/vendor/[storeId]/[section]/route.ts"), /if\(inv&&typeof value\.quantity==="number"\)\{const delta=value\.quantity-inv\.quantity;/);
  // The rule lives in one place.
  const lib = read("lib/product-import.ts");
  assert.match(lib, /quantity: action === "update" \? null : \(parsedQuantity \?\? 0\),/);
  assert.doesNotMatch(lib, /parsedQuantity < match\.inventory\.reserved/);
});

test("(D) note D1 word for word, shown under the mode choice in both update modes", () => {
  assert.equal(SMALL_FIXES_2_TEXT.stockNotChanged, "Mövcud məhsulların stoku idxalla dəyişmir. Stoku dəyişmək üçün “Stok və qiymət yenilə” səhifəsindən istifadə edin.");
  assert.match(read("components/vendor-import.tsx"), /\{mode !== "create" && <span data-import-stock-note="" className="text-xs text-slate-600">\{SMALL_FIXES_2_TEXT\.stockNotChanged\}<\/span>\}/);
  assert.match(read("lib/stock-price-text.ts"), /title: "Stok və qiymət yenilə",/);
});
