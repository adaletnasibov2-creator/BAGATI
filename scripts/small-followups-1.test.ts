/**
 * SMALL-FOLLOWUPS-1 part A: a file without a category column gets ONE category, chosen by the seller (or the admin) in the
 * import wizard. The choice, the rows that are sent, the server's own check, the wizard, and the hard rule that everything
 * that checks, limits or writes the import is the old file. Part B (stock and price) is in stock-price-excel-1.test.ts.
 * No database.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ImportFileCategory } from "../components/import-category-choices";
import { readCatalogImportFile } from "../lib/catalog-import-file";
import { guessImportMapping } from "../lib/catalog-import-mapping";
import { IMPORT_FILE_CATEGORY_COLUMN, needsFileCategory, withFileCategory } from "../lib/import-category-choice";
import { prepareImportRows, ROW_CELLS_KEY } from "../lib/import-cell-marks";
import { IMPORT_FILE_CATEGORY_TEXT as T } from "../lib/import-easy-text";
import { groupImportRows, hasGroupColumns, serverImportMapping } from "../lib/import-variant-groups";
import { checkImportRows } from "../lib/product-import";

(globalThis as { React?: unknown }).React = React;
const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const categories = [
  { id: "qadin", name: "Qadın", slug: "qadin" }, { id: "qc", name: "Çantalar", slug: "cantalar", parentId: "qadin" },
  { id: "kitab", name: "Kitablar", slug: "kitablar" },
];

/** What the wizard sends (sendRows), and the server's own check. */
async function send(csv: string, fileCategory: string) {
  const table = await readCatalogImportFile({ name: "a.csv", text: async () => csv, arrayBuffer: async () => new TextEncoder().encode(csv).buffer as ArrayBuffer }), mapping = guessImportMapping(table.headers) as Record<string, string>;
  const prepared = prepareImportRows(table.rows, table.cells, Object.fromEntries(Object.entries(mapping).filter(([, column]) => column)));
  const own = hasGroupColumns(mapping) ? groupImportRows(prepared, mapping) : { rows: prepared, mapping: serverImportMapping(mapping) };
  return { table, mapping, own, sent: needsFileCategory(mapping, "create") ? withFileCategory(own, fileCategory) : own };
}
const check = (sent: { rows: Record<string, string>[]; mapping: Record<string, string> }) => checkImportRows({ ...sent, mode: "create", categories, brands: [], existing: [] });

test("texts: T1-T4 exactly as approved", () => {
  assert.deepEqual({ ...T }, {
    title: "Bütün məhsullar üçün kateqoriya seçin",
    help: "Kateqoriya sütunu seçilməyib. Fayldakı bütün məhsullar bu kateqoriyaya əlavə olunacaq.",
    missing: "Davam etmək üçün kateqoriya seçin.",
    firstStep: "Kateqoriya sütunu yoxdursa, kateqoriyanı növbəti addımda seçəcəksiniz.",
  });
});

test("when it is asked: only without a category column, and only for new products", () => {
  assert.equal(needsFileCategory({ name: "Ad" }, "create"), true);
  assert.equal(needsFileCategory({ name: "Ad", category: "" }, "create"), true);
  assert.equal(needsFileCategory({ name: "Ad", category: "Bölmə" }, "create"), false);
  for (const mode of ["update", "mixed"]) assert.equal(needsFileCategory({ name: "Ad" }, mode), false, `${mode}: existing products would be moved`);
});

const FILE = "Kod;Ad;Qiymət;Qalıq\nA-1;Roman;10;3\nA-2;Nağıl;12,50;0\nA-3;;5;1\n";

test("every row goes to the chosen category; the result is the one of a file that has the column; other errors stay", async () => {
  const { table, sent } = await send(FILE, "Qadın > Çantalar"), before = structuredClone(table.rows);
  const result = check(sent);
  assert.deepEqual(result.map((row) => [row.status, row.product.categoryId]), [["VALID", "qc"], ["VALID", "qc"], ["INVALID", "qc"]]);
  assert.deepEqual(table.rows, before, "the seller's rows stay as they are");
  assert.equal(sent.mapping.category, IMPORT_FILE_CATEGORY_COLUMN);
  const withColumn = await send(FILE.split("\n").map((line, at) => (line ? `${line};${at ? "Qadın > Çantalar" : "Kateqoriya"}` : line)).join("\n"), "ignored");
  assert.deepEqual(check(withColumn.sent), result);
});

test("rows with sizes: one product, in the chosen category", async () => {
  const { sent } = await send("Qrup kodu;Ad;Qiymət;Qalıq;Ölçü\nG1;Köynək;20;3;S\nG1;Köynək;20;4;M\n", "Kitablar");
  const [row, ...rest] = check(sent);
  assert.equal(rest.length, 0);
  assert.deepEqual([row.errors, row.product.categoryId, row.product.variants.length], [[], "kitab", 2]);
});

test("a category column in the file: exactly the same rows and columns are sent as before", async () => {
  const { own, sent } = await send("Ad;Qiymət;Kateqoriya\nRoman;10;Kitablar\nÇanta;20;\n", "Qadın > Çantalar");
  assert.equal(sent, own);
  assert.ok(!JSON.stringify(sent).includes(IMPORT_FILE_CATEGORY_COLUMN));
  assert.deepEqual(check(sent).map((row) => row.product.categoryId), ["kitab", null], "an empty cell is not filled with a category");
});

test("no category is created or guessed: without a choice, or with a name that is not in the list, every row is refused", async () => {
  for (const path of ["", "Yeni kateqoriya"]) assert.ok(check((await send(FILE, path)).sent).every((row) => row.status === "INVALID" && row.product.categoryId === null), path);
  const { sent } = await send("Ad;Qiymət\nRoman;10\n", "Kitablar");
  assert.ok(Object.keys(sent.rows[0]).every((key) => ["Ad", "Qiymət", ROW_CELLS_KEY, IMPORT_FILE_CATEGORY_COLUMN].includes(key)));
});

test("panel: nothing is pre-selected, the whole list is offered, the choice is shown and can be changed", () => {
  const html = (value: string) => renderToStaticMarkup(createElement(ImportFileCategory, { paths: ["Qadın > Çantalar", "Kitablar"], value, onValue: () => undefined }));
  const open = html(""), chosen = html("Kitablar");
  assert.match(open, /<option value="" selected="">Seçin<\/option><option value="Qadın &gt; Çantalar">/);
  assert.equal(open.match(/<option/g)?.length, 3);
  assert.ok(open.includes(T.title) && open.includes(T.help) && open.includes('for="import-file-category"'));
  assert.ok(chosen.includes("Seçildi: Kitablar") && chosen.includes("Dəyiş") && !chosen.includes("<select"));
  const source = read("components/import-category-choices.tsx");
  const panel = source.slice(source.indexOf("export function ImportFileCategory"));
  assert.equal(panel.match(/onValue\(/g)?.length, 2, "only the list and \"Dəyiş\" change it");
  assert.doesNotMatch(panel, /useEffect|fetch\(/);
});

test("wizard: the button waits for the choice and says why; all three requests carry it; a new file forgets it", () => {
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /const wholeFileCategory = needsFileCategory\(mapping, mode\);\n  const sendRows = \(\) => wholeFileCategory \? withFileCategory\(sendFileRows\(\), fileCategory\) : sendFileRows\(\);/);
  assert.equal(wizard.split("sendFileRows()").length - 1, 2, "nothing is sent around it");
  assert.match(wizard, /const categoryMissing = wholeFileCategory && !fileCategory;/);
  assert.match(wizard, /disabled=\{busy \|\| Boolean\(duplicateColumn\) \|\| categoryMissing\} aria-describedby=\{duplicateColumn \? "import-duplicate-column" : categoryMissing \? "import-category-missing" : undefined\} onClick=\{\(\) => void validate\(\)\}/);
  assert.match(wizard, /\{categoryMissing && <p id="import-category-missing" role="status"[^>]*>\{IMPORT_FILE_CATEGORY_TEXT\.missing\}<\/p>\}/);
  assert.match(wizard, /\{wholeFileCategory && <ImportFileCategory paths=\{categoryPaths\} value=\{fileCategory\} onValue=\{setFileCategory\}\/>\}/);
  assert.deepEqual(wizard.match(/setFileCategory\([^)]*\)/g), ['setFileCategory("")', 'setFileCategory("")'], "a new file and the reset; the only other writer is the panel");
});

test("hard rule: everything that checks, limits or writes the import is the old file; new products are drafts", () => {
  for (const path of ["lib/catalog-import-persistence.ts", "app/api/admin/stores/[storeId]/imports/route.ts"]) assert.match(read(path), /status: "DRAFT"/, path);
  const BASE = "15e60f3";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  let end = "";
  try { git("cat-file", "-e", `${BASE}^{commit}`); end = git("log", "-1", "--format=%H", "--grep=^SMALL-FOLLOWUPS-1", `${BASE}..HEAD`).trim(); } catch { return; }
  // The working files until the first commit; afterwards this task's own commits, so a later task never fails it.
  const changed = git("diff", "--name-only", "--no-renames", ...(end ? [BASE, end] : [BASE])).split("\n").filter((path) => path && !path.startsWith("scripts/"));
  const allowed = ["components/import-category-choices.tsx", "components/vendor-import.tsx", "lib/import-category-choice.ts", "lib/import-easy-text.ts", "lib/stock-price-batch.ts", "lib/stock-price-rules.ts", "lib/stock-price-text.ts"];
  assert.deepEqual(changed.filter((path) => !allowed.includes(path)), []);
  // Named for the reader: none of these is in the list above.
  for (const path of ["lib/product-import.ts", "lib/catalog-import-persistence.ts", "lib/catalog-import-jobs.ts", "lib/catalog-import-job-route.ts", "lib/catalog-import-undo.ts", "lib/import-variant-groups.ts", "lib/import-variant-limit.ts",
    "lib/subscription-entitlements.ts", "lib/vendor-stock-update.ts", "app/api/catalog-import/categories/route.ts", "app/api/vendor/[storeId]/[section]/route.ts", "app/api/vendor/[storeId]/imports/jobs/route.ts",
    "app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts", "app/api/admin/stores/[storeId]/imports/route.ts", "app/api/orders/route.ts", "prisma/schema.prisma", "package.json"]) {
    assert.ok(!changed.includes(path) && read(path).length > 0, path);
  }
});
