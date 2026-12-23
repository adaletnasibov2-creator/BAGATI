/**
 * SMALL-FIXES-2 (E): a simpler import check and result for a store without programmers. Texts E1-E9 word for word
 * (owner-approved 2026-12-23): the preview counts new / updated / wrong rows; the result says only what happened;
 * wrong rows are listed with the row number Excel shows and why (also rows that failed while being written); the
 * error file gets a "Sətir" column; technical words (SKU, atomik, tranzaksiya, xəbərdarlıq statuslu) are gone.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { buildImportErrorReport, importResultLines } from "../lib/catalog-import-wizard";
import { checkImportRows } from "../lib/product-import";
import { SMALL_FIXES_2_TEXT as T } from "../lib/small-fixes-2-text";
import { readCatalogImportFile } from "../lib/catalog-import-file";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");

test("(E) texts E1-E9 word for word", () => {
  assert.equal(T.previewCounts(3, 2, 1), "3 yeni məhsul · 2 yenilənəcək · 1 xətalı");
  assert.equal(T.failedRows(4), "4 sətirdə xəta var, bu sətirlər yazılmadı.");
  assert.equal(T.failedRowsHeading, "Xətalı sətirlər (Excel-dəki sətir nömrəsi):");
  assert.equal(T.updateNeedsCode, "Yeniləmək üçün məhsul kodu yazın.");
  assert.equal(T.noCodeNewProduct, "Məhsul kodu yazılmayıb, yeni məhsul yaradılacaq.");
  assert.equal(T.chunkFailed, "Bu hissədəki sətirlərdən birində xəta oldu, ona görə bu hissənin heç bir sətri yazılmadı. Xətanı düzəldin və yenidən yükləyin.");
  assert.equal(T.importFailed, "İdxal alınmadı, heç bir məhsul dəyişmədi.");
  assert.equal(T.codeUsedElsewhere, "Bu məhsul kodu artıq başqa məhsulda var, heç bir məhsul dəyişmədi.");
  assert.equal(T.onlyValidWritten, "Yalnız “Uyğundur” və “Yoxlayın” sətirləri yazılır, “Xətalıdır” sətirləri yazılmır.");
});

test("(E) result lines: no '0 ... əlavə olundu' after an update; E2 for wrong rows", () => {
  assert.deepEqual(importResultLines({ created: 0, updated: 5, skipped: 0, failed: 2 }), ["5 məhsul yeniləndi; onların statusu dəyişmədi.", "2 sətirdə xəta var, bu sətirlər yazılmadı."]);
  assert.deepEqual(importResultLines({ created: 3, updated: 0, skipped: 0, failed: 0 }), ["3 məhsul qaralama kimi əlavə olundu."]);
  assert.deepEqual(importResultLines({ created: 0, updated: 0, skipped: 0, failed: 0 }), ["0 məhsul qaralama kimi əlavə olundu."], "nothing at all still says so");
});

test("(E) checks: E4 for an update row without a code, E5 warning in mixed mode; no SKU word", () => {
  const input = { mapping: { name: "Ad", sku: "Kod", price: "Qiymət", category: "Kateqoriya" }, categories: [{ id: "c", name: "Geyim", slug: "geyim", parentId: null }], brands: [], existing: [] };
  const row = { Ad: "Köynək", Kod: "", Qiymət: "10", Kateqoriya: "Geyim" };
  const [update] = checkImportRows({ ...input, rows: [row], mode: "update" });
  assert.ok(update.errors.some((message) => message.endsWith(T.updateNeedsCode)), update.errors.join(" | "));
  const [mixed] = checkImportRows({ ...input, rows: [row], mode: "mixed" });
  assert.deepEqual(mixed.warnings, [T.noCodeNewProduct]);
  assert.doesNotMatch(read("lib/product-import.ts"), /"Yeniləmə rejimi SKU tələb edir|"SKU qeyd edilməyib/);
});

test("(E) error file: a first 'Sətir' column with the row number Excel shows", async () => {
  const source = { headers: ["Ad", "Qiymət"], rows: [{ Ad: "A", Qiymət: "1" }, { Ad: "B", Qiymət: "x" }], rowNumbers: [4, 7] };
  const { bytes, withSourceColumns } = buildImportErrorReport([{ rowNumber: 2, errors: ["Qiymət yanlışdır"] }], source);
  assert.equal(withSourceColumns, true);
  const table = await readCatalogImportFile(new File([bytes as BlobPart], "r.xlsx"));
  assert.deepEqual(table.headers, ["Sətir", "Ad", "Qiymət", "Xəta"]);
  assert.deepEqual(table.rows, [{ Sətir: "7", Ad: "B", Qiymət: "x", Xəta: "Qiymət yanlışdır" }]);
  // Without the Excel numbers: header = 1, so data row 2 is line 3.
  const fallback = await readCatalogImportFile(new File([buildImportErrorReport([{ rowNumber: 2, errors: ["x"] }], { headers: ["Ad"], rows: [{ Ad: "A" }, { Ad: "B" }] }).bytes as BlobPart], "r.xlsx"));
  assert.equal(fallback.rows[0].Sətir, "3");
});

test("(E) wizard: E1 counts in the preview, E9 footer, E3 heading, job failures listed, Excel numbers in both reports", () => {
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /<p data-import-plan-counts="" className="text-slate-600">\{SMALL_FIXES_2_TEXT\.previewCounts\(newCount, updateCount, invalidCount\)\}<\/p>/);
  assert.match(wizard, /const newCount = checks\.filter\(row => row\.status !== "INVALID" && row\.action !== "update"\)\.length;/);
  assert.match(wizard, /const updateCount = checks\.filter\(row => row\.status !== "INVALID" && row\.action === "update"\)\.length;/);
  assert.match(wizard, /\{SMALL_FIXES_2_TEXT\.onlyValidWritten\} Mövcud variantları/);
  assert.doesNotMatch(wizard, /xəbərdarlıq statuslu/);
  assert.match(wizard, /\{resultRows\.length > 0 && <p data-import-failed-heading="" className="mt-4 text-sm font-semibold text-red-800">\{SMALL_FIXES_2_TEXT\.failedRowsHeading\}<\/p>\}/);
  assert.match(wizard, /Sətir \{row\.row\}: \{row\.errors\.join\(" · "\)\}/);
  assert.match(wizard, /setResultFailures\(job\.failedRows > checks\.filter\(row => row\.status === "INVALID"\)\.length \? await loadJobFailures\(job\.id\) : null\);/);
  assert.equal((wizard.match(/rowNumbers: cells\?\.rowNumbers/g) ?? []).length, 2);
  // E6-E8 replace the technical texts in the routes.
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts"), /const CHUNK_PERSISTENCE_FAILURE_MESSAGE = SMALL_FIXES_2_TEXT\.chunkFailed;/);
  const admin = read("app/api/admin/stores/[storeId]/imports/route.ts");
  assert.match(admin, /: SMALL_FIXES_2_TEXT\.importFailed; \/\/ E7/);
  assert.match(admin, /error: SMALL_FIXES_2_TEXT\.codeUsedElsewhere/);
  assert.doesNotMatch(admin, /tranzaksiya/);
});
