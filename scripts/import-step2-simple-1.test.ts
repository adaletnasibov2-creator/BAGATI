/**
 * IMPORT-STEP2-SIMPLE-1: the import wizard's column step is collapsed for a template file (every chosen column is its
 * exact template header). Pure helper tests, wizard wiring pins, and a pin that only T1-T3 are new text versus main
 * (b313f7a, the commit this work started from).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { duplicateMappedColumn, guessImportMapping, IMPORT_FIELD_KEYS, mappingIsExact, nothingGuessed } from "../lib/catalog-import-mapping";
import { CATALOG_TEMPLATE_HEADERS } from "../lib/catalog-import-template";

const read = (path: string) => readFileSync(path, "utf8");
const BASE = "b313f7a";
const T1 = "Sütunlar avtomatik seçildi. Davam etmək üçün “Yoxla və önbaxış” düyməsini basın.";
const T2 = "Sütunları dəyiş";
const T3 = "Sütunları gizlət";
const exact = (headers: string[]) => mappingIsExact(headers, guessImportMapping(headers));

// ------------------------------------------------------------------ helper

test("exact: the template headers, in any order and any letter case / extra spaces", () => {
  const template = [...CATALOG_TEMPLATE_HEADERS];
  assert.equal(exact(template), true);
  assert.equal(exact([...template].reverse()), true);
  const shuffled = [template[5], template[0], template[9], template[3], template[1], template[8], template[2], template[7], template[4], template[6]];
  assert.equal(exact(shuffled), true);
  assert.equal(exact(template.map((header) => header.toLocaleUpperCase("az-AZ"))), true);
  assert.equal(exact(template.map((header) => `  ${header.replace(" ", "  ")} `)), true);
});

test("exact: optional template columns may be missing (name, price, category are enough)", () => {
  assert.equal(exact(["Məhsulun adı", "Qiymət (AZN)", "Kateqoriya"]), true);
  assert.equal(exact(["Kateqoriya", "Məhsulun adı", "Anbar qalığı", "Qiymət (AZN)", "Şəkil ünvanları"]), true);
});

test("not exact: the seller's own header order / names (loose word guess)", () => {
  const own = ["Məhsul kodu", "Məhsul adı", "Endirimli qiymət", "Qiymət", "Stok", "Kateqoriya", "Şəkil"];
  assert.equal(nothingGuessed(guessImportMapping(own)), false, "the guess finds the fields");
  assert.equal(exact(own), false);
});

test("not exact: ONE loose header among template headers", () => {
  // "Stok" is not the template header "Anbar qalığı" but the word rule maps it to the stock field.
  const headers = ["Məhsulun adı", "Qiymət (AZN)", "Kateqoriya", "Stok"];
  assert.equal(guessImportMapping(headers).quantity, "Stok");
  assert.equal(exact(headers), false);
  assert.equal(exact(["Məhsulun adı", "Qiymət", "Kateqoriya"]), false, "loose price header");
});

test("not exact: a required column missing, nothing guessed, a column chosen twice, a column not in the file", () => {
  assert.equal(exact(["Məhsulun adı", "Qiymət (AZN)"]), false, "no category");
  assert.equal(exact(["Məhsulun adı", "Kateqoriya", "Brend"]), false, "no price");
  assert.equal(exact(["Sütun 1", "Sütun 2"]), false);
  const headers = ["Məhsulun adı", "Qiymət (AZN)", "Kateqoriya"];
  const twice = { ...guessImportMapping(headers), discountPrice: "Qiymət (AZN)" };
  assert.equal(duplicateMappedColumn(twice), "Qiymət (AZN)");
  assert.equal(mappingIsExact(headers, twice), false);
  assert.equal(mappingIsExact(["Məhsulun adı", "Kateqoriya"], { name: "Məhsulun adı", price: "Qiymət (AZN)", category: "Kateqoriya" }), false);
  // A template header chosen for ANOTHER field by hand is not exact either.
  assert.equal(mappingIsExact(headers, { name: "Məhsulun adı", price: "Qiymət (AZN)", category: "Kateqoriya", brand: "Kateqoriya" }), false);
  assert.equal(mappingIsExact([...CATALOG_TEMPLATE_HEADERS], { name: "Məhsulun adı", price: "Qiymət (AZN)", category: "Kateqoriya", brand: "Məhsulun təsviri" }), false);
});

test("exact keeps every field the guess found: a template file leaves no field empty that the file has", () => {
  const mapping = guessImportMapping([...CATALOG_TEMPLATE_HEADERS]);
  assert.deepEqual(IMPORT_FIELD_KEYS.filter((key) => !mapping[key]), []);
});

// ------------------------------------------------------------------ wizard wiring

const wizard = () => read("components/vendor-import.tsx");

test("wizard: T1-T3 exactly, the collapsed rule and the reset on a new file", () => {
  const source = wizard();
  assert.ok(source.includes(`autoChosen: "${T1}"`) && source.includes(`showColumns: "${T2}"`) && source.includes(`hideColumns: "${T3}"`));
  assert.match(source, /const exactMapping = mappingIsExact\(headers, mapping\);\r?\n  const columnsCollapsed = exactMapping && !columnsOpen;/);
  assert.match(source, /setOnlyErrors\(false\); setColumnsOpen\(false\); setStep\(1\);/);
});

test("wizard: one toggle button with aria-expanded / aria-controls; T1 only while collapsed; toggle only for an exact choice", () => {
  const source = wizard();
  assert.match(source, /\{exactMapping && <div className="mt-4 grid gap-2">\{!columnsOpen && <p role="status"[^>]*>\{STEP2_SIMPLE_TEXT\.autoChosen\}<\/p>\}<button type="button" aria-expanded=\{columnsOpen\} aria-controls="import-column-fields" onClick=\{\(\) => setColumnsOpen\(open => !open\)\}[^>]*>\{columnsOpen \? STEP2_SIMPLE_TEXT\.hideColumns : STEP2_SIMPLE_TEXT\.showColumns\}<\/button><\/div>\}/);
  assert.match(source, /\{!columnsCollapsed && <div id="import-column-fields" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">\{Object\.entries\(fields\)\.map\(/);
  // The file line is part of the full view only.
  assert.match(source, /\{step === 1 && <>\{!columnsCollapsed && <p className="text-sm text-slate-600"><b>\{fileName\}<\/b> · \{rows\.length\} sətir oxundu\. \{\["name", "price", "category"\]\.every\(isRecognised\) \? IMPORT_EASY_TEXT\.recognisedAll : IMPORT_EASY_TEXT\.recognisedSome\(recognisedCount\)\}<\/p>\}/); // IMPORT-EASY-1 D1, D2
});

test("wizard: kept as before: mode select, 'Tələb olunur', N9, N3 + disabled 'Yoxla', ZIP summary, buttons (outside the collapsed part)", () => {
  const source = wizard();
  const step1 = source.slice(source.indexOf("{step === 1 && <>"), source.indexOf("{step === 2 && <>"));
  assert.match(step1, /<label className="mt-4 grid max-w-xl gap-1 text-sm">İdxal rejimi<select/);
  assert.match(step1, /\{\["name", "price", "category"\]\.includes\(key\) && !\(key === "category" && wholeFileCategory && fileCategory\) && <span className="text-xs text-red-700">Tələb olunur<\/span>\}/);
  assert.match(step1, /\{nothingGuessed\(mapping\) && <p role="status"[^>]*>\{UPLOAD_CHECK_TEXT\.headerRowHint\}<\/p>\}/);
  assert.match(step1, /\{duplicateColumn && <p id="import-duplicate-column" role="alert"/);
  assert.match(step1, /disabled=\{busy \|\| Boolean\(duplicateColumn\) \|\| categoryMissing\}/); // SMALL-FOLLOWUPS-1: also without a category
  assert.match(step1, />Başqa fayl seç<\/button>/);
  // The ZIP summary sits after the (maybe hidden) field list and is not inside it.
  const fieldsEnd = step1.indexOf("</select></label>)}</div>}");
  const zip = step1.indexOf("{imageArchive.length > 0 && <div");
  assert.ok(fieldsEnd > 0 && zip > fieldsEnd, "ZIP summary outside the collapsible list");
});

// ------------------------------------------------------------------ no other new visible text

function texts(source: string, jsx: boolean): Set<string> {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;,{}()])\/\/[^\n]*/g, "$1");
  const found = new Set<string>();
  const add = (raw: string) => {
    const text = raw.replace(/\$\{[^}]*\}/g, "{}").replace(/\s+/g, " ").trim();
    if (!/\p{L}/u.test(text)) return;
    if (/^[a-z0-9:\-[\]/#.%()_ !]+$/.test(text) && /-/.test(text)) return; // class names / ids
    found.add(text);
  };
  for (const match of code.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) add(match[1] ?? match[2] ?? "");
  if (jsx) for (const match of code.matchAll(/>([^<>{};=()]*\p{L}[^<>{};=()]*)</gu)) add(match[1]);
  return found;
}

test("no other new visible text versus main: the only new literals are T1-T3 (+ code words)", () => {
  const CODE_WORDS = new Set(["button", "status", "import-column-fields", "mt-4 grid gap-2", "min-h-11 w-fit text-sm font-semibold text-[#173c40] underline", "rounded-xl bg-[#f8f7f4] p-3 text-sm text-[#173c40]",
    // PRODUCT-ENTRY-P1: an import path and a code fragment the simple scanner cuts out of a template literal (no text).
    "@/lib/import-cell-marks", "${importCellPrefix(", ", mapping.sku)}{}",
    // PRODUCT-ENTRY-P2: import paths and the undo route path (its visible texts come from lib/product-entry-p2-text.ts).
    "@/components/admin-ui/confirm-dialog", "@/lib/product-entry-p2-text", "@/lib/product-lifecycle-text", "{}/{}/drafts",
    // CLEANUP-2 (December): an import path (the photo clean-up).
    "@/lib/unused-uploads",
    // IMPORT-PHOTOS-2: an import path and the address of the photo step (its texts are pinned in scripts/import-photos-2.test.ts).
    "@/lib/photo-batch-text", "/vendor/{}/photos",
    // IMPORT-EASY-1: import paths, code words and class names (its texts D1-D13 are pinned in scripts/import-easy-1.test.ts).
    "@/lib/import-header-aliases", "@/components/import-category-choices", "@/lib/import-category-choice", "@/lib/import-easy-text",
    "w-fit rounded-full bg-[#e1ece8] px-2 py-0.5 text-xs font-semibold text-[#173c40]", "mt-3 break-words text-sm text-slate-600",
    // FIRST-DAY-1: the site's existing words instead of three English fallback messages (owner-approved audit item 9).
    "Əməliyyat alınmadı.",
    // SIZE-2 S7a-3: the approved field labels I1-I3 (I11), an import path, field keys and the column-guess words.
    "Qrup kodu (istəyə bağlı)", "Rəng (istəyə bağlı)", "Ölçü (istəyə bağlı)", "@/lib/import-variant-groups", "groupCode", "colour", "size",
    "ayaqqabı", "bağlı", "color", "geyim", "group", "istəyə", "qrup", "rəng", "rəngi", "ölçü", "ölçüsü",
    // SMALL-FIXES-2: an import path (its texts D1, E1-E9 are pinned in scripts/small-fixes-2-d/e.test.ts).
    "@/lib/small-fixes-2-text"]);
  const added: string[] = [];
  for (const [path, jsx] of [["components/vendor-import.tsx", true], ["lib/catalog-import-mapping.ts", false]] as const) {
    const before = texts(execFileSync("git", ["show", `${BASE}:${path}`], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }), jsx);
    for (const text of texts(read(path), jsx)) if (!before.has(text) && !CODE_WORDS.has(text)) added.push(text);
  }
  assert.deepEqual(added.sort(), [T1, T2, T3].sort());
});
