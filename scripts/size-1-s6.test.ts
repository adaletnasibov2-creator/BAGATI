/**
 * SIZE-1 S6: import preview warning Z7 for a row that creates a product in a size category (it or its parent ticked)
 * without a size. A warning only: the row stays importable (status WARNING) and is added as a draft. A category without
 * the tick gives exactly the same result as before; update rows never get it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkImportRows, type ImportCategory } from "../lib/product-import";
import { importRowMissingSize, SIZE_1_TEXT } from "../lib/size-requirement";

const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");
const Z7 = "Ölçü göstərilməyib. Məhsul qaralama kimi əlavə olunacaq; yayımlamaq üçün ölçüləri məhsulun səhifəsində əlavə edin.";

const categories = (ticked: { geyim?: boolean; kisi?: boolean } = {}): ImportCategory[] => [
  { id: "geyim", name: "Geyim", slug: "geyim", parentId: null, ...(ticked.geyim === undefined ? {} : { requiresSize: ticked.geyim }) },
  { id: "kisi", name: "Kişi geyimi", slug: "kisi-geyimi", parentId: "geyim", ...(ticked.kisi === undefined ? {} : { requiresSize: ticked.kisi }) },
  { id: "kitab", name: "Kitablar", slug: "kitablar", parentId: null, requiresSize: false },
];
const mapping = { name: "Ad", price: "Qiymət", category: "Kateqoriya", quantity: "Stok", sku: "Kod", variants: "Variantlar" };
const row = (over: Record<string, string> = {}) => ({ Ad: "Köynək", Qiymət: "25", Kateqoriya: "Geyim > Kişi geyimi", Stok: "3", Kod: "", Variantlar: "", ...over });
const check = (rows: Record<string, string>[], cats: ImportCategory[], mode: "create" | "update" | "mixed" = "create", existing: { id: string; sku: string | null }[] = []) =>
  checkImportRows({ rows, mapping, mode, categories: cats, brands: [], existing });

test("SIZE-1 S6: Z7 is exactly the approved text", () => {
  assert.equal(SIZE_1_TEXT.importWarning, Z7);
});

test("SIZE-1 S6: a category without the tick gives exactly the same result as before", () => {
  const rows = [row(), row({ Ad: "Kitab", Kateqoriya: "Kitablar" })];
  const before = check(rows, categories());
  assert.deepEqual(check(rows, categories({ geyim: false, kisi: false })), before);
  assert.ok(before.every((item) => !item.warnings.includes(Z7)));
});

test("SIZE-1 S6: a new product in a size category without a size: warning, still importable, planned as a draft", () => {
  for (const ticked of [{ kisi: true }, { geyim: true }]) {
    const [checked] = check([row()], categories(ticked));
    assert.deepEqual(checked.errors, []);
    assert.equal(checked.status, "WARNING");
    assert.ok(checked.warnings.includes(Z7), JSON.stringify(ticked));
    assert.equal(checked.action, "create");
  }
  // Variants without a size (colour only) also get it.
  const colourOnly = JSON.stringify([{ name: "Qara", options: { Rəng: "Qara" }, quantity: 1 }]);
  assert.ok(check([row({ Variantlar: colourOnly })], categories({ geyim: true }))[0].warnings.includes(Z7));
});

test("SIZE-1 S6: rows with a size on every variant (the one-size value counts) get no warning", () => {
  const sized = JSON.stringify([{ name: "M", options: { Ölçü: "M" }, quantity: 1 }, { name: "Tək ölçü", options: { Ölçü: "Tək ölçü" }, quantity: 1 }]);
  const [checked] = check([row({ Variantlar: sized })], categories({ geyim: true }));
  assert.ok(!checked.warnings.includes(Z7));
});

test("SIZE-1 S6: update rows and rows outside a size category never get it", () => {
  const [update] = check([row({ Kod: "K-1" })], categories({ geyim: true }), "update", [{ id: "p1", sku: "K-1" }]);
  assert.equal(update.action, "update");
  assert.ok(!update.warnings.includes(Z7));
  const [book] = check([row({ Ad: "Kitab", Kateqoriya: "Kitablar" })], categories({ geyim: true }));
  assert.ok(!book.warnings.includes(Z7));
  assert.equal(importRowMissingSize({ action: "update", requiresSize: true, variants: [] }), false);
  assert.equal(importRowMissingSize({ action: "create", requiresSize: false, variants: [] }), false);
});

test("SIZE-1 S6: every import path gives the category tick to the row check", () => {
  for (const path of ["app/api/admin/stores/[storeId]/imports/route.ts", "app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts"]) {
    assert.match(read(path), /select: \{ id: true, name: true, slug: true, parentId: true, requiresSize: true \}/, path);
  }
  assert.match(read("app/api/vendor/[storeId]/[section]/route.ts"), /select:\{id:true,name:true,slug:true,parentId:true,requiresSize:true\}/);
});
