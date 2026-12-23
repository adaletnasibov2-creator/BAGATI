/**
 * PRODUCT-ENTRY-P1: safe numbers and dates, the new template, clear errors with the cell named (seller AND admin import:
 * both use components/vendor-import.tsx and lib/product-import.ts).
 *
 * The fixtures in scripts/fixtures/product-entry/ are REAL files: made by Microsoft Excel 16 on Windows with the
 * Azerbaijani regional format (decimal ",", thousands ".", dates dd.MM.yyyy), by typing values like a seller
 * (release-output/product-entry-audit-1 and product-entry-p1 tools). Only the document author in docProps/core.xml was
 * replaced by "BAGATI"; no cell was changed.
 *   excel-typed-template.xlsx      old template, price column General: "12.5" became the date 12 May (46154)
 *   excel-typed-code-general.xlsx  same, code column General too: "05-12", "1.2", "2.10" became dates
 *   excel-typed-price-text.xlsx    old template with the price column set to Text by hand: nothing became a date
 *   excel-typed-template-utf8.csv  the first file saved by Excel as "CSV UTF-8": dates as "12.may", "yan.15"
 *   excel-typed-template-ansi.csv  the first file saved by Excel as plain "CSV" (Windows-1254): refused (encoding)
 *   new-template-typed.xlsx        the NEW template (this task) with 12.5, 12.05, 1.15, 31.12, 12,5 typed in Excel
 *   seller-own.xlsx                a seller's own list: other headers, merged category cell, formula, repeated code
 *   seller-title-row.xlsx          the same with a merged title row above the headers
 *   seller-second-tab.xlsx         the same on the 2nd tab, the 1st tab empty
 *   csv-150-dup-across-chunks.csv  150 rows, the same code on rows 11 and 121 (two preview chunks of 100)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { DATA_NOT_ON_FIRST_SHEET_MESSAGE, findHeaderRowIndex, HEADER_ROW_MESSAGE, LEGACY_ENCODING_MESSAGE, readCatalogImportFile } from "../lib/catalog-import-file";
import { guessImportMapping } from "../lib/catalog-import-mapping";
import {
  buildCatalogTemplateXlsx,
  CATALOG_TEMPLATE_HEADERS,
  CATALOG_TEMPLATE_HELP_LINES,
  CATALOG_TEMPLATE_HELP_SHEET,
  CATALOG_TEMPLATE_PRICE_HINT,
  CATALOG_TEMPLATE_SAMPLE_NAME,
  CATALOG_TEMPLATE_TEXT_COLUMNS,
} from "../lib/catalog-import-template";
import {
  IMPORT_HIGH_PRICE_FROM,
  IMPORT_MERGED_CELL_ERROR,
  IMPORT_PRICE_FORMAT_ERROR,
  IMPORT_SAMPLE_ROW_ERROR,
  IMPORT_STOCK_FORMAT_ERROR,
  importCellPrefix,
  importExcelDateError,
  importFileDuplicateCodeError,
  importHighPriceWarning,
  importRoundedWarning,
  looksLikeDateText,
  parseImportNumberCell,
  parseImportPrice,
} from "../lib/catalog-import-values";
import { IMPORT_PUBLISH_HINT } from "../lib/catalog-import-wizard";
import { CELL_MARK, decodeRowCells, encodeRowCells, markDate, markNumber, MERGED_MARK, prepareImportRows, readCellMark, repeatedCodeRows, ROW_CELLS_KEY } from "../lib/import-cell-marks";
import { checkImportRows, type ImportCategory, type ImportRowCheck } from "../lib/product-import";
import { buildXlsxWorkbookSheets, excelSerialToDateText, isDateNumberFormat, readDateStyles, readSheetMatrix, unzipEntry } from "../lib/xlsx-lite";

const BASE = "a5f16a9";
const read = (path: string) => readFileSync(path, "utf8");
const bufferOf = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const fixture = (name: string) => readFileSync(join(process.cwd(), "scripts", "fixtures", "product-entry", name));

/** The approved texts, exactly as in release-output/product-entry-audit-1-phase0.md section F. */
const APPROVED = {
  E1: "Excel bu rəqəmi tarixə çevirib ({tarix}). Rəqəmi vergüllə yazın, məsələn 12,50, və ya yeni şablonu yükləyin.",
  E3: "{xana} xanası, “{sütun}”: ",
  E4: "Qiymət çox yüksəkdir: {qiymət}. Düzdürsə, belə saxlayın.",
  E5: "{dəyər} yuvarlaqlaşdırıldı: {qiymət}.",
  E7: "Qiyməti rəqəmlə yazın, məsələn 12,50 və ya 1250.",
  E8: "Bu nümunə sətirdir. Silin və ya öz məhsulunuzla əvəz edin.",
  E10: ["Necə doldurmalı",
    "Hər sətir bir məhsuldur. Birinci sətirdəki sütun adlarını dəyişməyin.",
    // SIZE-2 I4, I5 (owner-approved, 2026-12-06).
    "Məhsulun bir neçə ölçüsü və ya rəngi varsa, hər biri üçün ayrıca sətir yazın və bu sətirlərə eyni “Qrup kodu” verin. Ad, qiymət və kateqoriya qrupun birinci sətirindən götürülür.",
    "Hər ölçünün stokunu öz sətirində “Anbar qalığı” sütununda yazın. Stok yoxdursa 0 yazın.",
    "Qiyməti belə yazın: 12,50 və ya 1250.",
    "Qiymət və stok sütunları mətn formatındadır ki, Excel rəqəmi tarixə çevirməsin. Formatı dəyişməyin.",
    "Kateqoriyanı “Kateqoriyalar” vərəqindən kopyalayın, məsələn “Qadın > Ayaqqabı”.",
    "Məhsul kodunu boş saxlasanız, sistem özü yaradacaq.",
    "Şəkilləri ZIP arxivi ilə yükləyin: fayl adı məhsul kodu olsun, məsələn K-1.jpg, K-1__2.jpg."],
  E11: "Məsələn: 12,50",
  E12: "Qaralamalar saytda görünmür. “Məhsullarım” bölməsində statusu “Qaralama” seçin, məhsulları işarələyin və “Aktiv et” düyməsini basın.",
  E13: "Məhsullar faylın birinci vərəqində olmalıdır.",
  E14: "Bu xana birləşdirilib və boşdur. Birləşdirməni ləğv edin və hər sətirdə dəyəri yazın.",
} as const;

/** The production gender tree (same child name under several parents) plus one plain branch. */
const CATEGORIES: ImportCategory[] = [
  { id: "t-qadin", name: "Qadın", slug: "qadin", parentId: null },
  { id: "t-kisi", name: "Kişi", slug: "kisi", parentId: null },
  { id: "t-usaq", name: "Uşaq", slug: "usaq", parentId: null },
  { id: "c-qadin-ayaq", name: "Ayaqqabı", slug: "ayaqqabi", parentId: "t-qadin" },
  { id: "c-kisi-ayaq", name: "Ayaqqabı", slug: "kisi-ayaqqabi", parentId: "t-kisi" },
  { id: "c-usaq-ayaq", name: "Ayaqqabı", slug: "usaq-ayaqqabi", parentId: "t-usaq" },
  { id: "c-qadin-gey", name: "Geyim", slug: "qadin-geyim", parentId: "t-qadin" },
  { id: "c-kisi-gey", name: "Geyim", slug: "kisi-geyim", parentId: "t-kisi" },
];

/** What the wizard and the server do with a file: read, guess columns, mark the sent rows, check them. */
async function runFile(name: string, mode: "create" | "update" | "mixed" = "create") {
  const bytes = fixture(name);
  const table = await readCatalogImportFile({ name, text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bufferOf(bytes) });
  const mapping = Object.fromEntries(Object.entries(guessImportMapping(table.headers)).filter(([, column]) => column));
  const sent = prepareImportRows(table.rows, table.cells, mapping);
  const checked = checkImportRows({ rows: sent, mapping, mode, categories: CATEGORIES, brands: [], existing: [] });
  const byName = (productName: string) => {
    const row = checked.find((item) => item.product.name === productName);
    assert.ok(row, `row ${productName}`);
    return row;
  };
  return { table, mapping, sent, checked, byName };
}
const dateError = (cell: string, column: string, date: string) => `${importCellPrefix(cell, column)}${importExcelDateError(date)}`;
const PRICE = "Qiymət (AZN)";
const STOCK = "Anbar qalığı";
const CODE = "Məhsul kodu (istəyə bağlı)";

// ------------------------------------------------------------------ texts

test("the approved texts are used exactly (E1, E3, E4, E5, E7, E8, E10, E11, E12, E13, E14)", () => {
  assert.equal(importExcelDateError("12.05.2026"), APPROVED.E1.replace("{tarix}", "12.05.2026"));
  assert.equal(importCellPrefix("D5", PRICE), APPROVED.E3.replace("{xana}", "D5").replace("{sütun}", PRICE));
  assert.equal(importHighPriceWarning("10000.00 ₼"), APPROVED.E4.replace("{qiymət}", "10000.00 ₼"));
  assert.equal(importRoundedWarning("17.991", "17.99 ₼"), APPROVED.E5.replace("{dəyər}", "17.991").replace("{qiymət}", "17.99 ₼"));
  assert.equal(IMPORT_PRICE_FORMAT_ERROR, APPROVED.E7);
  assert.equal(IMPORT_SAMPLE_ROW_ERROR, APPROVED.E8);
  assert.deepEqual([CATALOG_TEMPLATE_HELP_SHEET, ...CATALOG_TEMPLATE_HELP_LINES], APPROVED.E10);
  assert.equal(CATALOG_TEMPLATE_PRICE_HINT, APPROVED.E11);
  assert.equal(IMPORT_PUBLISH_HINT, APPROVED.E12);
  assert.equal(DATA_NOT_ON_FIRST_SHEET_MESSAGE, APPROVED.E13);
  assert.equal(IMPORT_MERGED_CELL_ERROR, APPROVED.E14);
  // Existing texts reused as they are.
  assert.equal(importFileDuplicateCodeError("a-1"), "Faylda məhsul kodu təkrarlanır: a-1");
  assert.equal(IMPORT_STOCK_FORMAT_ERROR, "Stoku tam ədədlə yazın, məsələn 1000.");
  assert.equal(CATALOG_TEMPLATE_SAMPLE_NAME, "Nümunə məhsul");
});

// ------------------------------------------------------------------ real Excel files

test("NEW template typed in real Excel: 12.5, 12.05, 1.15, 31.12 and 12,5 give the right prices; the sample row gets E8", async () => {
  const { checked, byName } = await runFile("new-template-typed.xlsx");
  const expected: Array<[string, number]> = [["Qiymət 12.5", 12.5], ["Qiymət 12.05", 12.05], ["Qiymət 1.15", 1.15], ["Qiymət 31.12", 31.12], ["Qiymət 12,5", 12.5]];
  for (const [name, price] of expected) {
    const row = byName(name);
    assert.equal(row.status, "VALID", name);
    assert.equal(row.product.price, price, name);
  }
  assert.equal(byName("Qiymət 31.12").product.discountPrice, 29.99);
  assert.equal(byName("Qiymət 12,5").product.discountPrice, 10.5);
  assert.equal(byName("Kod 00123").product.sku, "00123");
  const sample = byName(CATALOG_TEMPLATE_SAMPLE_NAME);
  assert.deepEqual(sample.errors, [`${importCellPrefix("A2", "Məhsulun adı")}${APPROVED.E8}`]);
  // Stock is a Text column too: "12.5" stays text and is refused as a whole number (not a date of 46154 pieces).
  assert.deepEqual(byName("Stok 12.5").errors, [`${importCellPrefix("H8", STOCK)}${IMPORT_STOCK_FORMAT_ERROR}`]);
  assert.deepEqual(checked.map((row) => row.excelRow), [2, 3, 4, 5, 6, 7, 8, 9]);
});

test("OLD template with date cells: every date in price / stock is refused with E1, the cell named; never 46154", async () => {
  const { checked, byName } = await runFile("excel-typed-template.xlsx");
  const dates: Array<[string, string, string]> = [
    ["Qiymət 12.5", "D2", "12.05.2026"], ["Qiymət 12.05", "D4", "12.05.2026"], ["Qiymət 1.15", "D6", "01.01.2015"],
    ["Qiymət 12.05.2026", "D22", "12.05.2026"], ["Qiymət 05-12", "D23", "05.12.2026"], ["Qiymət 3/4", "D24", "03.04.2026"],
    ["Qiymət 31.12", "D28", "31.12.2026"], ["Qiymət 13.12", "D29", "13.12.2026"],
  ];
  for (const [name, cell, date] of dates) {
    const row = byName(name);
    assert.equal(row.status, "INVALID", name);
    assert.deepEqual(row.errors, [dateError(cell, PRICE, date)], name);
  }
  assert.deepEqual(byName("Stok 12.5").errors, [dateError("H38", STOCK, "12.05.2026")]);
  // No row is accepted with a date serial as its price or stock.
  for (const row of checked) {
    if (row.status === "INVALID") continue;
    assert.ok(!(row.product.price >= 40_000 && row.product.price <= 50_000) || row.product.name === "Qiymət 45424", `${row.product.name}: ${row.product.price}`);
    assert.ok((row.product.quantity ?? 0) < 40_000, `${row.product.name}: stock`);
  }
  // Comma prices stay correct; Excel's own number cells read exactly.
  assert.equal(byName("Qiymət 12,5").product.price, 12.5);
  assert.equal(byName("Qiymət 1.250,50").product.price, 1250.5);
  assert.equal(byName("Qiymət 12 ₼").product.price, 12);
  assert.equal(byName("Qiymət ₼12").product.price, 12);
  // A number cell with 3 decimals (a formula) is rounded with E5; 10 000 ₼ and more is a warning (E4); both import.
  assert.deepEqual(byName("Qiymət =19,99*0,9").warnings, [importRoundedWarning("17.991", "17.99 ₼")]);
  assert.equal(byName("Qiymət =19,99*0,9").status, "WARNING");
  assert.deepEqual(byName("Qiymət 99999999").warnings, [importHighPriceWarning("99999999.00 ₼")]);
  assert.equal(byName("Qiymət 1,250.50").errors[0], `${importCellPrefix("D11", PRICE)}${APPROVED.E7}`);
});

test("codes Excel turned into dates (General code column) are refused with E1; numbers keep what Excel kept", async () => {
  const { byName } = await runFile("excel-typed-code-general.xlsx");
  assert.deepEqual(byName("Kod 05-12").errors, [dateError("B41", CODE, "05.12.2026")]);
  assert.deepEqual(byName("Kod 1.2").errors, [dateError("B46", CODE, "01.02.2026")]);
  assert.deepEqual(byName("Kod 2.10").errors, [dateError("B47", CODE, "02.10.2026")]);
  assert.equal(byName("Kod 05-12").product.sku, null, "a date is never saved as a code");
  assert.equal(byName("Kod ABC-001").product.sku, "abc-001");
});

test("a price column set to Text in Excel keeps every typed value: dots are read as decimals", async () => {
  const { byName } = await runFile("excel-typed-price-text.xlsx");
  assert.equal(byName("Qiymət 12.5").product.price, 12.5);
  assert.equal(byName("Qiymət 1.15").product.price, 1.15);
  assert.equal(byName("Qiymət 31.12").product.price, 31.12);
  // Text that IS a date is still refused with E1 (with the text as typed).
  assert.deepEqual(byName("Qiymət 12.05.2026").errors, [dateError("D22", PRICE, "12.05.2026")]);
});

test("Excel 'CSV UTF-8': date texts (12.may, yan.15, 31.dek) are refused with E1 and the cell; plain 'CSV' is refused", async () => {
  const { byName } = await runFile("excel-typed-template-utf8.csv");
  assert.deepEqual(byName("Qiymət 12.5").errors, [dateError("D2", PRICE, "12.may")]);
  assert.deepEqual(byName("Qiymət 1.15").errors, [dateError("D6", PRICE, "yan.15")]);
  assert.deepEqual(byName("Qiymət 31.12").errors, [dateError("D28", PRICE, "31.dek")]);
  assert.deepEqual(byName("Stok 12.5").errors, [dateError("H38", STOCK, "12.may")]);
  assert.equal(byName("Qiymət 12,5").product.price, 12.5);
  assert.equal(byName("Kod 2.10").product.sku, "2.10", "a text code in CSV is never taken for a date");
  await assert.rejects(runFile("excel-typed-template-ansi.csv"), { message: LEGACY_ENCODING_MESSAGE });
});

test("a seller's own file: its own column names in E3, merged cell E14, formula price, repeated code", async () => {
  const { byName, checked } = await runFile("seller-own.xlsx");
  assert.deepEqual(byName("Birləşmiş kateqoriya 2").errors, [`${importCellPrefix("G8", "Kateqoriya")}${APPROVED.E14}`]);
  assert.equal(byName("Birləşmiş kateqoriya 1").status, "VALID");
  assert.equal(byName("Kişi köynəyi ğüşıöçə").product.price, 23.6, "=20*1,18 (float noise) without a warning");
  assert.deepEqual(byName("Kişi köynəyi ğüşıöçə").warnings, []);
  assert.deepEqual(byName("Təkrar kod").errors, [`${importCellPrefix("A5", "Kod")}${importFileDuplicateCodeError("a-001")}`]);
  assert.deepEqual(byName("Endirim bərabər").errors, [`${importCellPrefix("D9", "Endirim")}Endirimli qiymət əsas qiymətdən aşağı olmalıdır`]);
  assert.deepEqual(checked.map((row) => row.excelRow), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
});

test("a title row above the headers is skipped (header found in the first 10 rows); row numbers stay Excel's", async () => {
  const { table, checked, byName } = await runFile("seller-title-row.xlsx");
  assert.deepEqual(table.headers, ["Kod", "Ad", "Qiymət", "Endirim", "Say", "Kateqoriya", "Təsvir"]);
  assert.equal(checked[0].excelRow, 3);
  assert.deepEqual(byName("Birləşmiş kateqoriya 2").errors, [`${importCellPrefix("G9", "Kateqoriya")}${APPROVED.E14}`]);
});

test("the first tab empty and the data on the second tab: E13", async () => {
  await assert.rejects(runFile("seller-second-tab.xlsx"), { message: APPROVED.E13 });
});

test("a code repeated across two preview chunks of 100: the server sees one chunk only; the wizard's whole-file check finds it", async () => {
  const { table, mapping, sent } = await runFile("csv-150-dup-across-chunks.csv");
  const secondChunk = checkImportRows({ rows: sent.slice(100, 150), mapping, mode: "create", categories: CATEGORIES, brands: [], existing: [] });
  const row121 = secondChunk.find((row) => row.excelRow === 121) as ImportRowCheck;
  assert.equal(row121.status, "VALID", "the chunk alone cannot know row 11");
  const repeated = repeatedCodeRows(table.rows, mapping.sku, table.cells);
  assert.deepEqual([...repeated], [[119, "dup-1"]]);
  assert.equal(table.cells.rowNumbers[119], 121);
  assert.equal(table.cells.letters[mapping.sku], "B");
});

// ------------------------------------------------------------------ pure parts

test("Excel date serials are shown as Excel shows them (dd.mm.yyyy), incl. the 1900 leap bug and 1904 workbooks", () => {
  assert.equal(excelSerialToDateText(46154), "12.05.2026");
  assert.equal(excelSerialToDateText(42005), "01.01.2015");
  assert.equal(excelSerialToDateText(46154.75), "12.05.2026");
  assert.equal(excelSerialToDateText(1), "01.01.1900");
  assert.equal(excelSerialToDateText(59), "28.02.1900");
  assert.equal(excelSerialToDateText(60), "29.02.1900");
  assert.equal(excelSerialToDateText(61), "01.03.1900");
  assert.equal(excelSerialToDateText(0, true), "01.01.1904");
});

test("date number formats: built-in ids and custom codes; money and General are not dates", () => {
  for (const id of [14, 15, 16, 17, 22, 45, 47]) assert.equal(isDateNumberFormat(id, null), true, String(id));
  for (const id of [0, 1, 2, 3, 4, 9, 11, 49]) assert.equal(isDateNumberFormat(id, null), false, String(id));
  for (const code of ["dd.mmm", "mmm.yy", "dd.mm.yyyy", "[$-42C]dd.mm.yyyy", "h:mm", "[h]:mm", "d-mmm-yy"]) assert.equal(isDateNumberFormat(170, code), true, code);
  for (const code of ['#,##0\\ "₼";[Red]\\-#,##0\\ "₼"', "0.00", "#,##0.00", "0,00E+00", "@", "General", '0.00" ədəd"', "[Red]0.00"]) assert.equal(isDateNumberFormat(170, code), false, code);
  const styles = readDateStyles('<styleSheet><numFmts count="1"><numFmt numFmtId="170" formatCode="dd.mmm"/></numFmts><cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="170"><alignment/></xf><xf numFmtId="49"/></cellXfs></styleSheet>');
  assert.deepEqual(styles, [false, true, false], "cellStyleXfs are not cell styles");
});

test("price parser: 1.250,50 and a currency sign before the number are accepted; ambiguous forms stay refused", () => {
  const accepted: Array<[string, number]> = [["1.250,50", 1250.5], ["1.250.000,5", 1_250_000.5], ["₼12", 12], ["₼ 12,50", 12.5], ["AZN 12", 12], ["azn12", 12], ["₼12 AZN", 12], ["12,5", 12.5], ["12.5", 12.5], ["1 250,50", 1250.5]];
  for (const [input, expected] of accepted) assert.equal(parseImportPrice(input), expected, input);
  for (const input of ["1.250", "1,250", "1,250.50", "1.250,505", "1.25,50", "12,505", "1.2500,50", "₼", "AZN", "manat 12"]) assert.equal(parseImportPrice(input), null, input);
});

test("number cells (Excel's own text) and date texts", () => {
  assert.deepEqual(parseImportNumberCell("17.991"), { value: 17.99, rounded: true });
  assert.deepEqual(parseImportNumberCell("23.599999999999998"), { value: 23.6, rounded: false });
  assert.deepEqual(parseImportNumberCell("1250"), { value: 1250, rounded: false });
  assert.deepEqual(parseImportNumberCell("1.5E+3"), { value: 1500, rounded: false });
  assert.equal(parseImportNumberCell("12,5"), null);
  for (const text of ["12.05.2026", "5/12/2026", "12.may", "05.dek", "yan.15", "12-May-26", "31.dek"]) assert.equal(looksLikeDateText(text), true, text);
  for (const text of ["12.05", "12,5", "1.250,50", "12 AZN", "12.AZN", "12.manat", "1250", "abc", "1.15"]) assert.equal(looksLikeDateText(text), false, text);
});

test("E4 from 10 000 ₼; E8 only for the exact sample name; marks and cell positions are robust", () => {
  assert.equal(IMPORT_HIGH_PRICE_FROM, 10_000);
  const mapping = { name: "Ad", price: "Qiymət", category: "Kateqoriya" };
  const rows = [
    { Ad: "Az", Qiymət: "9999,99", Kateqoriya: "Qadın > Geyim" },
    { Ad: "Çox", Qiymət: "10000", Kateqoriya: "Qadın > Geyim" },
    { Ad: " nümunə MƏHSUL ", Qiymət: "10", Kateqoriya: "Qadın > Geyim" },
    { Ad: "Nümunə məhsul 2", Qiymət: "10", Kateqoriya: "Qadın > Geyim" },
  ];
  const [below, from, sample, other] = checkImportRows({ rows, mapping, mode: "create", categories: CATEGORIES, brands: [], existing: [] });
  assert.deepEqual(below.warnings, []);
  assert.deepEqual(from.warnings, [importHighPriceWarning("10000.00 ₼")]);
  assert.deepEqual(sample.errors, [APPROVED.E8], "no cell positions sent: no E3 prefix");
  assert.deepEqual(other.errors, []);
  // Marks.
  assert.equal(CELL_MARK.charCodeAt(0), 0xe000);
  assert.deepEqual(readCellMark(markDate("12.05.2026")), { kind: "date", text: "12.05.2026" });
  assert.deepEqual(readCellMark(markNumber("12.5")), { kind: "number", value: "12.5" });
  assert.deepEqual(readCellMark(MERGED_MARK), { kind: "merged" });
  assert.equal(readCellMark("12.05.2026"), null);
  assert.equal(readCellMark(`${CELL_MARK}other`), null);
  // Cell positions: only well-formed values are used.
  assert.deepEqual(decodeRowCells(encodeRowCells({ row: 5, columns: { price: "D" } })), { row: 5, columns: { price: "D" } });
  assert.deepEqual(decodeRowCells('{"row":5,"columns":{"price":"d4","name":"A","x":"B"}}'), { row: 5, columns: { name: "A" } });
  for (const bad of ["", "{", "[]", '{"row":0,"columns":{}}', '{"row":1.5,"columns":{}}', '{"row":2}', 7, null]) assert.equal(decodeRowCells(bad), null, String(bad));
  // A full set of positions is far below the 8 KB row limit.
  const all = encodeRowCells({ row: 1_048_576, columns: Object.fromEntries(["name", "sku", "description", "price", "discountPrice", "category", "brand", "quantity", "lowStockThreshold", "images"].map((field) => [field, "XFD"])) });
  assert.ok(all.length < 300, String(all.length));
  // Without cell information (an older caller) the rows go out unchanged.
  assert.deepEqual(prepareImportRows(rows, null, mapping), rows);
  // A merged price / stock / code cell and the date marks are refused, with the cell named when known.
  const marked = checkImportRows({
    rows: [{ Ad: "X", Qiymət: MERGED_MARK, Kateqoriya: "Qadın > Geyim", [ROW_CELLS_KEY]: encodeRowCells({ row: 9, columns: { price: "C" } }) }],
    mapping, mode: "create", categories: CATEGORIES, brands: [], existing: [],
  });
  assert.deepEqual(marked[0].errors, [`${importCellPrefix("C9", "Qiymət")}${APPROVED.E14}`]);
  assert.equal(marked[0].excelRow, 9);
});

test("header row search: the first 10 rows only", () => {
  const header = ["Məhsulun adı", "Qiymət (AZN)", "Kateqoriya"];
  const titled = (n: number) => [...Array.from({ length: n }, (_, i) => [`Başlıq ${i + 1}`]), header, ["Kitab", "10", "Qadın > Geyim"]];
  assert.equal(findHeaderRowIndex(titled(0)), 0);
  assert.equal(findHeaderRowIndex(titled(9)), 9);
  assert.equal(findHeaderRowIndex(titled(10)), 0, "an 11th row is not searched");
  assert.equal(findHeaderRowIndex([["Ad"], ["Kitab", "10"]]), 0, "name without price is not a header row");
  assert.equal(HEADER_ROW_MESSAGE.startsWith("Birinci sətirdə sütun adları olmalıdır"), true);
});

// ------------------------------------------------------------------ template

test("new template: Text columns (code, price, discount, stock, low stock), E11 on price and discount, E10 as the last tab", async () => {
  const bytes = buildCatalogTemplateXlsx(["Qadın > Geyim"]);
  const buffer = bufferOf(bytes);
  const workbook = (await unzipEntry(buffer, "xl/workbook.xml")) ?? "";
  assert.deepEqual([...workbook.matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1]), ["Məhsullar", "Kateqoriyalar", APPROVED.E10[0]]);
  const sheet = (await unzipEntry(buffer, "xl/worksheets/sheet1.xml")) ?? "";
  const textColumns = CATALOG_TEMPLATE_HEADERS.map((header, index) => [header, index + 1] as const).filter(([header]) => (CATALOG_TEMPLATE_TEXT_COLUMNS as readonly string[]).includes(header)).map(([, column]) => column);
  // SIZE-2 S7a-3: + group code, colour and size (7-9), so stock and low stock moved to 11 and 12.
  assert.deepEqual(textColumns, [2, 4, 5, 7, 8, 9, 11, 12]);
  for (const column of textColumns) assert.match(sheet, new RegExp(`<col min="${column}" max="${column}" [^>]*style="2"/>`));
  for (const column of [1, 3, 6, 10, 13]) assert.doesNotMatch(sheet, new RegExp(`<col min="${column}" max="${column}" [^>]*style="2"/>`));
  assert.match(sheet, /<dataValidations count="1"><dataValidation type="none" allowBlank="1" showInputMessage="1" prompt="Məsələn: 12,50" sqref="D2:D1048576 E2:E1048576"\/><\/dataValidations><\/worksheet>$/);
  assert.match(sheet, /<c r="D2" t="inlineStr" s="2"><is><t xml:space="preserve">10<\/t><\/is><\/c>/, "the sample price is text");
  const help = readSheetMatrix((await unzipEntry(buffer, "xl/worksheets/sheet3.xml")) ?? "", []);
  assert.deepEqual(help, APPROVED.E10.map((line) => [line]));
  // The data tab stays first: the reader reads it, and the sample row is refused with E8.
  const table = await readCatalogImportFile({ name: "şablon.xlsx", text: async () => "", arrayBuffer: async () => buffer });
  assert.equal(table.rows.length, 2, "SIZE-2: two sample rows");
  assert.equal(table.rows[0]["Qiymət (AZN)"], "10");
  // Without categories: data + instructions (no empty "Kateqoriyalar" tab).
  const plain = (await unzipEntry(bufferOf(buildCatalogTemplateXlsx()), "xl/workbook.xml")) ?? "";
  assert.deepEqual([...plain.matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1]), ["Məhsullar", APPROVED.E10[0]]);
});

test("E13 only when the first tab is empty and a later one has data; an empty file stays the wizard's own message", async () => {
  const empty = { sheetName: "Boş", columns: [{ header: " ", width: 10 }], rows: [] };
  const data = { sheetName: "Data", columns: [{ header: "Məhsulun adı", width: 10 }, { header: "Qiymət", width: 10 }], rows: [["Kitab", 10]] };
  const file = (bytes: Uint8Array) => ({ name: "a.xlsx", text: async () => "", arrayBuffer: async () => bufferOf(bytes) });
  await assert.rejects(readCatalogImportFile(file(buildXlsxWorkbookSheets([empty, data]))), { message: APPROVED.E13 });
  assert.equal((await readCatalogImportFile(file(buildXlsxWorkbookSheets([data, empty])))).rows.length, 1);
  assert.deepEqual((await readCatalogImportFile(file(buildXlsxWorkbookSheets([empty, empty])))).rows, []);
});

// ------------------------------------------------------------------ wizard wiring (seller and admin share it)

test("wizard: sends the marked rows in validate / seller job / admin import; Sətir = Excel row; whole-file code check", () => {
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /setRows\(parsed\.rows\); setCells\(parsed\.cells\);/);
  // SIZE-2 S7a-3: the same marked copy; grouped afterwards only when a group / colour / size column is chosen.
  assert.match(wizard, /const preparedRows = useCallback\(\(\) => withCategoryChoices\(prepareImportRows\(rows, cells, Object\.fromEntries\(Object\.entries\(mapping\)\.filter\(\(\[, column\]\) => column\)\)\), mapping\.category, categoryChoices\), \[rows, cells, mapping, categoryChoices\]\);/);
  assert.match(wizard, /if \(!groups\) return \{ rows: preparedRows\(\), mapping: serverImportMapping\(mapping\) \};/);
  assert.match(wizard, /rows: prepared\.slice\(offset, offset \+ 100\)/, "validate");
  assert.match(wizard, /const \{ rows: prepared, mapping: sentMapping \} = sendRows\(\);\s*\n\s*const chosenMapping[^]*?const jobRows = imageArchive\.length \? prepared\.map/, "seller job");
  assert.match(wizard, /const sent = sendRows\(\);\s*\n\s*let importRowsData = sent\.rows;/, "admin import");
  assert.match(wizard, /const prior = mapping\.images \? String\(rows\[sourceIndex\(index\)\]\?\.\[imageColumn\] \|\| ""\) : "";/);
  assert.match(wizard, /<td className="p-3">\{row\.excelRow \?\? row\.index\}<\/td>/);
  // SMALL-FIXES-2 (E): the result list is built from the same Excel row (or the job's failed rows) as `row.row`.
  assert.match(wizard, /checks\.filter\(row => row\.status === "INVALID"\)\.map\(row => \(\{ row: row\.excelRow \?\? row\.index, errors: row\.errors \}\)\)/);
  assert.match(wizard, /Sətir \{row\.row\}:/);
  assert.match(wizard, /const repeatedCodes = repeatedCodeRows\(rows, mapping\.sku \|\| undefined, cells\);/);
  assert.match(wizard, /setRows\(\[\]\); setCells\(null\);/, "reset clears the cell information");
  // The admin import uses the same wizard with its own endpoints.
  assert.match(read("components/admin-product-import.tsx"), /<VendorImport key=\{selected\.id\} storeId=\{selected\.id\} endpointUrl=/);
  // The three server paths check the rows they receive with checkImportRows (marks and positions travel in the row).
  for (const path of ["app/api/admin/stores/[storeId]/imports/route.ts", "app/api/vendor/[storeId]/[section]/route.ts", "app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts"]) assert.match(read(path), /checkImportRows\(/, path);
  // Row schemas keep string values of any key: the admin route allows strings up to 20 000 characters.
  assert.match(read("app/api/admin/stores/[storeId]/imports/route.ts"), /rows: z\.array\(z\.record\(z\.string\(\)\.max\(20_000\)\)\)/);
});

// ------------------------------------------------------------------ no other new visible text

/** String literals and JSX text with Azerbaijani letters or two words (comments removed). */
function visibleTexts(source: string, jsx: boolean): Set<string> {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;,{}()])\/\/[^\n]*/g, "$1");
  const found = new Set<string>();
  const add = (raw: string) => {
    const text = raw.replace(/\$\{[^}]*\}/g, "{}").replace(/\s+/g, " ").trim();
    if (!/\p{L}/u.test(text)) return;
    if (!/[əğıöüçşƏĞİÖÜÇŞ]/.test(text) && !/\p{L}{2,} \p{L}{2,}/u.test(text)) return;
    if (/^[a-z0-9:\-[\]/#.%()_ !]+$/.test(text) && /-/.test(text)) return;
    if (/<\/?[A-Za-z][^>]*>|^\{\}</.test(text)) return;
    if (/\b(?:export|const|function|return)\b|=>/.test(text)) { for (const inner of text.matchAll(/"([^"]*)"/g)) add(inner[1]); return; }
    found.add(text);
  };
  for (const match of code.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) add(match[1] ?? match[2] ?? "");
  if (jsx) for (const match of code.matchAll(/>([^<>{};=()]*\p{L}[^<>{};=()]*)</gu)) add(match[1]);
  return found;
}

test("no other new visible text: every new literal of the changed files is an approved P1 text or already existed", () => {
  const FILES = ["components/vendor-import.tsx", "lib/catalog-import-values.ts", "lib/catalog-import-file.ts", "lib/catalog-import-template.ts", "lib/catalog-import-wizard.ts", "lib/product-import.ts", "lib/xlsx-lite.ts", "lib/import-cell-marks.ts"];
  const placeholders = (text: string) => text.replace(/\{[^}]*\}/g, "{}").trim();
  const approved = [APPROVED.E1, APPROVED.E3, APPROVED.E4, APPROVED.E5, APPROVED.E7, APPROVED.E8, ...APPROVED.E10, APPROVED.E11, APPROVED.E12, APPROVED.E13, APPROVED.E14].map(placeholders);
  // SIZE-2 S7a-3: the approved column names I1-I3, and two existing texts moved into shared constants (same words).
  approved.push("Qrup kodu (istəyə bağlı)", "Rəng (istəyə bağlı)", "Ölçü (istəyə bağlı)", "Stok sıfır və ya müsbət tam ədəd olmalıdır", "Az stok həddi mənfi olmayan tam ədəd olmalıdır");
  // FIRST-DAY-1: the site's existing words instead of three English fallback messages (owner-approved audit item 9).
  approved.push("Əməliyyat alınmadı.");
  // IMPORT-PHOTOS-2 R13 (owner, 2026-12-15): the new words for a photo link to another site.
  approved.push("Başqa saytdakı şəkil linkləri (Google Drive, Instagram) qəbul edilmir. Linki silin, şəkilləri “Şəkilləri əlavə et” səhifəsində fayl kimi yükləyin.");
  const unexpected: string[] = [];
  for (const path of FILES) {
    let before = "";
    try { before = execFileSync("git", ["show", `${BASE}:${path}`], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }); } catch { before = ""; }
    const old = visibleTexts(before, path.endsWith(".tsx"));
    for (const text of visibleTexts(read(path), path.endsWith(".tsx"))) {
      if (old.has(text) || approved.includes(placeholders(text))) continue;
      unexpected.push(`${path}: ${text}`);
    }
  }
  // The existing duplicate-code text moved into a shared function (same words).
  assert.deepEqual(unexpected, ["lib/catalog-import-values.ts: Faylda məhsul kodu təkrarlanır: {}"]);
  assert.match(execFileSync("git", ["show", `${BASE}:lib/product-import.ts`], { encoding: "utf8" }), /errors\.push\(`Faylda məhsul kodu təkrarlanır: \$\{sku\}`\)/);
});
