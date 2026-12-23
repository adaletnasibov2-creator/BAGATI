/**
 * SELLER-UPLOAD-CHECK-1 Phase 1: S1 S2 S3 S4 S6 S7 S8 S9 S12 S13 S16 with the owner-approved texts N1-N14.
 * Pure tests (no database): input tables, messages, the template round trip, admin and seller parity, and pins that no
 * other new visible text was added (compared with f59be32, the commit this work started from).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildImportErrorReport } from "../lib/catalog-import-wizard";
import { importJobForJson } from "../lib/catalog-import-jobs";
import { catalogTableFromMatrix, HEADER_ROW_MESSAGE, LEGACY_XLS_MESSAGE, parseCatalogCsv, readCatalogImportFile } from "../lib/catalog-import-file";
import { duplicateColumnMessage, duplicateMappedColumn, guessImportMapping, IMPORT_FIELD_KEYS, nothingGuessed } from "../lib/catalog-import-mapping";
import {
  buildCatalogTemplateXlsx,
  CATALOG_TEMPLATE_CATEGORY_HEADER,
  CATALOG_TEMPLATE_CATEGORY_SHEET,
  CATALOG_TEMPLATE_HEADERS,
  CATALOG_TEMPLATE_SHEET_NAME,
  importCategoryPaths,
} from "../lib/catalog-import-template";
import {
  ADMIN_IMPORT_IMAGE_ERROR,
  IMPORT_DUPLICATE_NAME_WARNING,
  IMPORT_PRICE_FORMAT_ERROR,
  IMPORT_STOCK_FORMAT_ERROR,
  importCategorySuggestion,
  isAdminImportImageUrl,
  letterDistance,
  parseImportInteger,
  parseImportPrice,
  repeatedNameRows,
  SELLER_IMPORT_IMAGE_ERROR,
  suggestImportCategory,
} from "../lib/catalog-import-values";
import { parseDelimited, parseDelimitedMatrix } from "../lib/import-parsers";
import { checkImportRows, resolveImportCategory, type ImportCategory } from "../lib/product-import";
import { buildXlsxWorkbook, firstSheetPartName, readSharedStrings, readSheetMatrix, readXlsxMatrix, readXlsxTable, unzipEntry, zipStore } from "../lib/xlsx-lite";

const read = (path: string) => readFileSync(path, "utf8");
const bufferOf = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const BASE = "f59be32";
const gitShow = (path: string) => {
  try { return execFileSync("git", ["show", `${BASE}:${path}`], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }); } catch { return ""; }
};

/** The approved texts, exactly as in the report (section 6). {…} marks a value filled in at run time. */
const APPROVED = {
  // PRODUCT-ENTRY-P1: N1 was replaced by the owner-approved E7 (same constant IMPORT_PRICE_FORMAT_ERROR).
  N1: "Qiyməti rəqəmlə yazın, məsələn 12,50 və ya 1250.",
  N2: "Stoku tam ədədlə yazın, məsələn 1000.",
  N3: "Eyni sütun iki sahə üçün seçilib: {sütun}. Hər sahəyə ayrı sütun seçin.",
  N4: "Kateqoriyalar",
  N5: "Kateqoriya (bu mətni kopyalayın)",
  N6: "Kateqoriya tapılmadı: {X}. Bəlkə: {Y}?",
  N7: "Kateqoriyaların düzgün adları şablonun “Kateqoriyalar” vərəqindədir.",
  N8: "Başlığı boş olan sütunda məlumat var. Birinci sətirdə həmin sütuna ad yazın.",
  N9: "Birinci sətirdə sütun adları olmalıdır (məsələn “Məhsulun adı”, “Qiymət (AZN)”). Yuxarıdakı başlıq sətirlərini silin.",
  N10: "Yalnız xətalı sətirləri göstər",
  N11: "Şəkil linki birbaşa şəkil faylına aparmalıdır (.jpg, .png, .webp). Google Drive və Instagram linkləri işləmir.",
  N12: "Başqa saytdakı şəkil linkləri (Google Drive, Instagram) qəbul edilmir. Linki silin, şəkilləri “Şəkilləri əlavə et” səhifəsində fayl kimi yükləyin.", // IMPORT-PHOTOS-2 R13
  N13: "Bu adda məhsul faylda və ya mağazada artıq var. Təkrar yaradılacaq.",
  N14: "Köhnə Excel (.xls) faylı oxunmur. Faylı Excel-də “.xlsx” formatında saxlayın.",
} as const;

const categories: ImportCategory[] = [
  { id: "el", name: "Elektronika", slug: "elektronika", parentId: null },
  { id: "tel", name: "Telefonlar", slug: "telefonlar", parentId: "el" },
  { id: "geyim", name: "Geyim", slug: "geyim", parentId: null },
  { id: "kofta", name: "Köynəklər", slug: "koynekler", parentId: "geyim" },
  { id: "kitab", name: "Kitablar", slug: "kitablar", parentId: null },
];

const check = (rows: Record<string, string>[], extra: Partial<Parameters<typeof checkImportRows>[0]> = {}) =>
  checkImportRows({ rows, mapping: { name: "Ad", sku: "Kod", price: "Qiymət", discountPrice: "Endirim", quantity: "Stok", lowStockThreshold: "Hədd", category: "Kateqoriya", images: "Şəkil" }, mode: "create", categories, brands: [], existing: [], ...extra });
const row = (values: Record<string, string>) => ({ Ad: "Kitab", Kod: "", Qiymət: "10", Endirim: "", Stok: "1", Hədd: "", Kateqoriya: "Kitablar", Şəkil: "", ...values });

// ------------------------------------------------------------------ texts

test("the approved texts are used exactly (N1-N14)", () => {
  assert.equal(IMPORT_PRICE_FORMAT_ERROR, APPROVED.N1);
  assert.equal(IMPORT_STOCK_FORMAT_ERROR, APPROVED.N2);
  assert.equal(duplicateColumnMessage("Qiymət"), APPROVED.N3.replace("{sütun}", "Qiymət"));
  assert.equal(CATALOG_TEMPLATE_CATEGORY_SHEET, APPROVED.N4);
  assert.equal(CATALOG_TEMPLATE_CATEGORY_HEADER, APPROVED.N5);
  assert.equal(importCategorySuggestion("Telefonlr", "Elektronika > Telefonlar"), APPROVED.N6.replace("{X}", "Telefonlr").replace("{Y}", "Elektronika > Telefonlar"));
  const wizard = read("components/vendor-import.tsx");
  for (const key of ["N7", "N10"] as const) assert.ok(wizard.includes(`"${APPROVED[key]}"`), key);
  assert.equal(HEADER_ROW_MESSAGE, APPROVED.N9);
  assert.match(wizard, /headerRowHint: HEADER_ROW_MESSAGE,/);
  assert.ok(!read("lib/catalog-import-file.ts").includes(APPROVED.N8)); // IMPORT-EASY-1 (owner, 2026-12-14): such a column gets its letter, N8 is gone
  assert.equal(ADMIN_IMPORT_IMAGE_ERROR, APPROVED.N11);
  assert.equal(SELLER_IMPORT_IMAGE_ERROR, APPROVED.N12);
  assert.equal(IMPORT_DUPLICATE_NAME_WARNING, APPROVED.N13);
  assert.equal(LEGACY_XLS_MESSAGE, APPROVED.N14);
});

// ------------------------------------------------------------------ S1 prices and stock (N1, N2)

test("S1: price input table (accepted values)", () => {
  const accepted: Array<[string, number]> = [
    ["1250", 1250], ["12,50", 12.5], ["12.50", 12.5], ["12,5", 12.5], ["0,99", 0.99], ["1 250", 1250], ["1 250,50", 1250.5],
    ["1 250 000", 1_250_000], ["1 250", 1250], ["1 250,50", 1250.5], ["  19.90  ", 19.9], ["10 ₼", 10], ["10₼", 10],
    ["10 AZN", 10], ["10azn", 10], ["12,50 AZN", 12.5], ["19.899999999999999", 19.9], ["5.0000001", 5],
  ];
  for (const [input, expected] of accepted) assert.equal(parseImportPrice(input), expected, JSON.stringify(input));
});

test("S1: price input table (refused values)", () => {
  // PRODUCT-ENTRY-P1 (owner-approved): "1.250,50", "₼10" and "AZN 10" are now accepted (scripts/product-entry-p1.test.ts).
  const refused = ["1,250", "1.250", "1,250.50", "12.", "12,", ",5", "12,505", "-5", "+5", "1 25", "12 50,5", "on", "10 manat", "1e3", "0x10", "12,5,0", "₼", "", "  ", "19.8999"];
  for (const input of refused) assert.equal(parseImportPrice(input), null, JSON.stringify(input));
});

test("S1: stock input table", () => {
  const accepted: Array<[string, number]> = [["0", 0], ["1000", 1000], ["1 000", 1000], ["1 000", 1000], ["5.0", 5], [" 7 ", 7]];
  for (const [input, expected] of accepted) assert.equal(parseImportInteger(input), expected, JSON.stringify(input));
  for (const input of ["1,000", "1.000", "2.500", "1.00", "1.5", "-1", "on", "10 ədəd", "1 00", ""]) assert.equal(parseImportInteger(input), null, JSON.stringify(input));
});

test("S1: the checker refuses a wrong price / discount format with N1 and a wrong stock format with N2", () => {
  const [thousands, discount, stock, fine, zero] = check([
    row({ Qiymət: "1,250" }),
    // PRODUCT-ENTRY-P1: "1.250,00" is now read as 1250; "1,250.00" is still refused.
    row({ Qiymət: "20", Endirim: "1,250.00" }),
    row({ Stok: "1,000" }),
    row({ Qiymət: "1 250,50", Endirim: "1 000", Stok: "1 000" }),
    row({ Qiymət: "0" }),
  ]);
  assert.equal(thousands.status, "INVALID");
  assert.deepEqual(thousands.errors, [APPROVED.N1]);
  assert.deepEqual(discount.errors, [APPROVED.N1]);
  assert.deepEqual(stock.errors, [APPROVED.N2]);
  assert.deepEqual(fine.errors, []);
  assert.equal(fine.product.price, 1250.5);
  assert.equal(fine.product.discountPrice, 1000);
  assert.equal(fine.product.quantity, 1000);
  // A well-formed but invalid value keeps the earlier message.
  assert.deepEqual(zero.errors, ["Qiymət müsbət və icazə verilən həddə olmalıdır"]);
});

// ------------------------------------------------------------------ S2 column guess (N3)

const field = (headers: string[]) => guessImportMapping(headers);

test("S2: the seller's own header order maps each field to its own column", () => {
  const mapping = field(["Məhsul kodu", "Məhsul adı", "Endirimli qiymət", "Qiymət", "Stok", "Kateqoriya", "Brend", "Şəkil", "Təsvir", "Az stok həddi"]);
  assert.deepEqual(mapping, {
    name: "Məhsul adı", sku: "Məhsul kodu", description: "Təsvir", price: "Qiymət", discountPrice: "Endirimli qiymət",
    category: "Kateqoriya", brand: "Brend", quantity: "Stok", lowStockThreshold: "Az stok həddi", images: "Şəkil",
    groupCode: "", colour: "", size: "", // SIZE-2 S7a-3: new fields, not in this file
  });
});

test("S2: the template headers map exactly (any order, any case)", () => {
  const shuffled = [...CATALOG_TEMPLATE_HEADERS].reverse().map((header, index) => (index % 2 ? header.toLocaleUpperCase("az-AZ") : header));
  const mapping = field(shuffled);
  IMPORT_FIELD_KEYS.forEach((key, index) => assert.equal(mapping[key].toLocaleLowerCase("az-AZ"), CATALOG_TEMPLATE_HEADERS[index].toLocaleLowerCase("az-AZ"), key));
  assert.equal(duplicateMappedColumn(mapping), null);
});

test("S2: input table of single headers", () => {
  const cases: Array<[string, string | null]> = [
    ["SKU", "sku"], ["Artikul", "sku"], ["Barkod", "sku"], ["Ad", "name"], ["Name", "name"], ["Məhsul", "name"], ["Title", "name"],
    ["Price", "price"], ["Qiyməti", "price"], ["Endirim", "discountPrice"], ["Sale price", "discountPrice"], ["Miqdar", "quantity"],
    ["Anbar qalığı", "quantity"], ["Qty", "quantity"], ["Az stok xəbərdarlığı", "lowStockThreshold"], ["Category", "category"],
    ["Marka", "brand"], ["Açıqlama", "description"], ["Foto", "images"], ["Şəkil ünvanları", "images"], ["", null],
    // SIZE-2 S7a-3: colour, size and group code are fields now; the unit of measure still is not.
    ["Rəng", "colour"], ["Ölçü", "size"], ["Qrup kodu", "groupCode"], ["Ölçü vahidi", null],
  ];
  for (const [header, expected] of cases) {
    const mapping = field([header]);
    const chosen = IMPORT_FIELD_KEYS.filter((key) => mapping[key]);
    assert.deepEqual(chosen, expected ? [expected] : [], header);
  }
});

test("S2: a header is never pre-selected for two fields, and a choice made twice is found (N3)", () => {
  for (const headers of [["Məhsul"], ["Məhsul adı və kodu"], ["Qiymət"], ["Stok"], ["Endirimli qiymət"], ["Ad", "Ad"]]) {
    assert.equal(duplicateMappedColumn(field(headers)), null, headers.join("|"));
  }
  assert.equal(duplicateMappedColumn({ name: "A", sku: "B", price: "C", discountPrice: "C" }), "C");
  assert.equal(duplicateMappedColumn({ name: "A", sku: "", price: "", discountPrice: "" }), null);
  assert.equal(duplicateColumnMessage("C"), "Eyni sütun iki sahə üçün seçilib: C. Hər sahəyə ayrı sütun seçin.");
});

test("S6: nothing guessed (a title row above the headers) shows N9; one guessed field does not", () => {
  assert.equal(nothingGuessed(field(["Mağazamızın qiymət siyahısı 2026", "", ""])), false, "a title row with a price word still guesses");
  assert.equal(nothingGuessed(field(["Sütun 1", "Sütun 2"])), true);
  assert.equal(nothingGuessed(field(["Ad", "Sütun 2"])), false);
});

// ------------------------------------------------------------------ S3 categories (N4 N5 N6 N7)

test("S3: category paths: subcategories as 'Üst > Alt', childless top levels by name", () => {
  assert.deepEqual(importCategoryPaths(categories.map(({ id, name, parentId }) => ({ id, name, parentId: parentId ?? null }))), ["Elektronika > Telefonlar", "Geyim > Köynəklər", "Kitablar"]);
});

test("S3: the template has the category sheet second; the reader still reads the data sheet; the sample uses a real category", async () => {
  const paths = ["Kitablar", "Elektronika > Telefonlar", "Geyim > Köynəklər"];
  const bytes = buildCatalogTemplateXlsx(paths);
  const buffer = bufferOf(bytes);
  const workbook = await unzipEntry(buffer, "xl/workbook.xml");
  assert.match(workbook ?? "", new RegExp(`<sheet name="${CATALOG_TEMPLATE_SHEET_NAME}"[^>]*/><sheet name="${CATALOG_TEMPLATE_CATEGORY_SHEET}"`));
  const table = await readXlsxTable(buffer);
  assert.deepEqual(table.headers, [...CATALOG_TEMPLATE_HEADERS]);
  assert.equal(table.rows.length, 2, "SIZE-2: two sample rows");
  assert.equal(table.rows[0]["Kateqoriya"], "Elektronika > Telefonlar", "first subcategory path");
  const strings = readSharedStrings((await unzipEntry(buffer, "xl/sharedStrings.xml")) ?? "");
  const list = readSheetMatrix((await unzipEntry(buffer, "xl/worksheets/sheet2.xml")) ?? "", strings);
  assert.deepEqual(list, [[CATALOG_TEMPLATE_CATEGORY_HEADER], ...paths.map((path) => [path])]);
  // The sample row matches the categories; PRODUCT-ENTRY-P1: left in the file it is refused with E8 (its only error).
  const [sample] = checkImportRows({ rows: table.rows, mapping: guessImportMapping(table.headers), mode: "create", categories, brands: [], existing: [] });
  assert.deepEqual(sample.errors, ["Bu nümunə sətirdir. Silin və ya öz məhsulunuzla əvəz edin."]);
  assert.equal(sample.product.categoryId, "tel");
  // Wizard reader (S6/S7 path) gives the same table.
  const wizard = await readCatalogImportFile({ name: "şablon.xlsx", text: async () => "", arrayBuffer: async () => buffer });
  assert.deepEqual(wizard.headers, table.headers);
  assert.deepEqual(wizard.rows, table.rows);
});

test("S3: without categories the template has no category sheet (PRODUCT-ENTRY-P1: data sheet + instructions sheet)", async () => {
  const bytes = buildCatalogTemplateXlsx();
  const again = buildCatalogTemplateXlsx([]);
  assert.deepEqual(bytes, again);
  const workbook = await unzipEntry(bufferOf(bytes), "xl/workbook.xml");
  assert.doesNotMatch(workbook ?? "", new RegExp(`name="${CATALOG_TEMPLATE_CATEGORY_SHEET}"`));
  assert.equal(new TextDecoder("latin1").decode(bytes).includes("sheet3.xml"), false);
});

test("S3: suggestion by letter distance on normalised names (N6), else the earlier text", () => {
  assert.equal(letterDistance("kitab", "kitablar"), 3);
  assert.equal(suggestImportCategory(categories, "Telefonlr"), "Elektronika > Telefonlar");
  assert.equal(suggestImportCategory(categories, "Elektronika > telefonar"), "Elektronika > Telefonlar");
  assert.equal(suggestImportCategory(categories, "KİTABLR"), "Kitablar");
  assert.equal(suggestImportCategory(categories, "Koynekler"), "Geyim > Köynəklər", "ö->o, ə->e: 3 letters on an 8+ letter name");
  assert.equal(suggestImportCategory(categories, "Mebel"), null);
  assert.equal(suggestImportCategory(categories, ""), null);
  const error = (value: string) => { const result = resolveImportCategory(categories, value); return "error" in result ? result.error : null; };
  assert.equal(error("Telefonlr"), APPROVED.N6.replace("{X}", "Telefonlr").replace("{Y}", "Elektronika > Telefonlar"));
  assert.equal(error("Mebel"), "Kateqoriya tapılmadı: Mebel");
  const [checked] = check([row({ Kateqoriya: "Kitablr" })]);
  assert.deepEqual(checked.errors, ["Kateqoriya tapılmadı: Kitablr. Bəlkə: Kitablar?"]);
});

test("S3: the categories route is read-only, for signed-in sellers and admins, active categories only, not cached", () => {
  const source = read("app/api/catalog-import/categories/route.ts");
  assert.match(source, /export async function GET\(\)/);
  assert.doesNotMatch(source, /export async function (PUT|PATCH|DELETE)/);
  assert.doesNotMatch(source, /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw|\$queryRaw|\$transaction/);
  assert.match(source, /const user = await requireRole\("VENDOR"\) \?\? await requireStaff\("products", "change"\);\r?\n  if \(!user\) return NextResponse\.json\(\{ error: "İcazə yoxdur" \}, \{ status: 403 \}\);/);
  assert.match(source, /where: \{ isActive: true, OR: \[\{ parentId: null \}, \{ parent: \{ is: \{ isActive: true \} \} \}\] \}/);
  assert.match(source, /select: \{ id: true, name: true, parentId: true \}/);
  assert.match(source, /"Cache-Control": "private, no-store"/);
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /fetch\("\/api\/catalog-import\/categories"/);
  assert.match(wizard, /catalogTemplateXlsxDataUrl\(categoryPaths\)/);
});

// ------------------------------------------------------------------ S4 no-code warning

test("S4: no 'SKU qeyd edilməyib' warning in create mode; mixed mode keeps it; update mode still needs a code", () => {
  const rows = [row({})];
  assert.deepEqual(check(rows)[0].warnings, []);
  assert.equal(check(rows)[0].status, "VALID");
  // SMALL-FIXES-2 E5 / E4 (owner-approved plain words instead of "SKU").
  assert.deepEqual(check(rows, { mode: "mixed" })[0].warnings, ["Məhsul kodu yazılmayıb, yeni məhsul yaradılacaq."]);
  assert.ok(check(rows, { mode: "update" })[0].errors.some((message) => message.endsWith("Yeniləmək üçün məhsul kodu yazın.")));
});

// ------------------------------------------------------------------ S6 first sheet in tab order

const inlineSheet = (cells: string[][]) => `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells.map((values, r) => `<row r="${r + 1}">${values.map((value, c) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${value}</t></is></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`;

function workbookWithTabs(order: string[], sheets: Record<string, string[][]>, relsPrefix = "") {
  const encoder = new TextEncoder();
  const names = Object.keys(sheets);
  const workbook = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${order.map((file, index) => `<sheet name="Vərəq ${index + 1}" sheetId="${index + 1}" r:id="rId${names.indexOf(file) + 1}"/>`).join("")}</sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((file, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${relsPrefix}worksheets/${file}"/>`).join("")}</Relationships>`;
  return bufferOf(zipStore([
    { name: "xl/workbook.xml", data: encoder.encode(workbook) },
    { name: "xl/_rels/workbook.xml.rels", data: encoder.encode(rels) },
    ...names.map((file) => ({ name: `xl/worksheets/${file}`, data: encoder.encode(inlineSheet(sheets[file])) })),
  ]));
}

test("S6: the first TAB is read even when its file is sheet2.xml (a moved sheet)", async () => {
  const buffer = workbookWithTabs(["sheet2.xml", "sheet1.xml"], { "sheet1.xml": [["Qeyd"], ["köhnə"]], "sheet2.xml": [["Ad", "Qiymət"], ["Kitab", "10"]] });
  assert.equal(await firstSheetPartName(buffer), "xl/worksheets/sheet2.xml");
  assert.deepEqual(await readXlsxMatrix(buffer), [["Ad", "Qiymət"], ["Kitab", "10"]]);
  // Absolute targets ("/xl/worksheets/…") resolve too.
  const absolute = workbookWithTabs(["sheet2.xml", "sheet1.xml"], { "sheet1.xml": [["X"]], "sheet2.xml": [["Ad"]] }, "/xl/");
  assert.equal(await firstSheetPartName(absolute), "xl/worksheets/sheet2.xml");
});

test("S6: missing or unusual workbook parts fall back to sheet1.xml; path tricks are refused", async () => {
  const encoder = new TextEncoder();
  const onlySheet = bufferOf(zipStore([{ name: "xl/worksheets/sheet1.xml", data: encoder.encode(inlineSheet([["Ad"], ["Kitab"]])) }]));
  assert.equal(await firstSheetPartName(onlySheet), "xl/worksheets/sheet1.xml");
  assert.deepEqual(await readXlsxMatrix(onlySheet), [["Ad"], ["Kitab"]]);
  const tricky = workbookWithTabs(["sheet1.xml"], { "sheet1.xml": [["Ad"]] }, "../../");
  assert.equal(await firstSheetPartName(tricky), "xl/worksheets/sheet1.xml");
  // The writer's own files: sheet1 first.
  assert.equal(await firstSheetPartName(bufferOf(buildCatalogTemplateXlsx(["Kitablar"]))), "xl/worksheets/sheet1.xml");
});

// ------------------------------------------------------------------ S7 empty header columns (N8)

test("S7: an empty-header column without data is dropped; with data it gets its Excel letter (IMPORT-EASY-1; N8 before)", async () => {
  assert.deepEqual(catalogTableFromMatrix([["Ad", "", "Qiymət", ""], ["Kitab", "", "10", " "], ["", "", "", ""]], true), { headers: ["Ad", "Qiymət"], rows: [{ Ad: "Kitab", Qiymət: "10" }] });
  assert.deepEqual(catalogTableFromMatrix([["Ad", "", "Qiymət"], ["Kitab", "qeyd", "10"]], true), { headers: ["Ad", "B", "Qiymət"], rows: [{ Ad: "Kitab", B: "qeyd", Qiymət: "10" }] });
  assert.deepEqual(catalogTableFromMatrix([["b", "", "Qiymət"], ["Kitab", "qeyd", "10"]], true).headers, ["b", "B*", "Qiymət"], "never the name of another column");
  assert.deepEqual(parseCatalogCsv("Ad;Qiymət\nKitab;10;artıq\n"), { headers: ["Ad", "Qiymət", "C"], rows: [{ Ad: "Kitab", Qiymət: "10", C: "artıq" }] });
  assert.deepEqual(parseCatalogCsv("Ad;;Qiymət;\nKitab;;10;\n"), { headers: ["Ad", "Qiymət"], rows: [{ Ad: "Kitab", Qiymət: "10" }] });
  const xlsx = buildXlsxWorkbook({ sheetName: "A", columns: [{ header: "Ad", width: 10 }, { header: "", width: 10 }, { header: "Qiymət", width: 10 }], rows: [["Kitab", "qeyd", 10]] });
  assert.deepEqual((await readCatalogImportFile({ name: "a.xlsx", text: async () => "", arrayBuffer: async () => bufferOf(xlsx) })).headers, ["Ad", "B", "Qiymət"]);
});

test("S6/S7: a title row above the headers: PRODUCT-ENTRY-P1 finds the header row; N9 when no header row is found", async () => {
  // PRODUCT-ENTRY-P1 (owner-approved): the header row is looked for in the first 10 rows, title rows are skipped.
  const titled = [["Mağazanın qiymət siyahısı 2026"], ["Məhsulun adı", "Qiymət (AZN)", "Kateqoriya"], ["Kitab", "10", "Kitablar"]];
  assert.deepEqual(catalogTableFromMatrix(titled, true), { headers: ["Məhsulun adı", "Qiymət (AZN)", "Kateqoriya"], rows: [{ "Məhsulun adı": "Kitab", "Qiymət (AZN)": "10", Kateqoriya: "Kitablar" }] });
  assert.deepEqual(parseCatalogCsv("Qiymət siyahısı;;\nMəhsulun adı;Qiymət (AZN);Kateqoriya\nKitab;10;Kitablar\n").rows, [{ "Məhsulun adı": "Kitab", "Qiymət (AZN)": "10", Kateqoriya: "Kitablar" }]);
  const xlsx = buildXlsxWorkbook({ sheetName: "A", columns: [{ header: "Yay kolleksiyası", width: 10 }, { header: "", width: 10 }], rows: [["Məhsulun adı", "Qiymət"], ["Kitab", 10]] });
  assert.deepEqual((await readCatalogImportFile({ name: "a.xlsx", text: async () => "", arrayBuffer: async () => bufferOf(xlsx) })).rows, [{ "Məhsulun adı": "Kitab", Qiymət: "10" }]);
  // A title row with no recognisable header row below it: N9 as before.
  assert.throws(() => catalogTableFromMatrix([["Qiymət siyahısı"], ["Kitab", "10"]], true), { message: APPROVED.N9 });
  // One filled cell is N9 even when it is a column name: the other columns still need names in row 1.
  assert.throws(() => catalogTableFromMatrix([["Ad"], ["Kitab", "10"]], true), { message: APPROVED.N9 });
  // Two or more filled header cells: the third column gets its letter.
  assert.deepEqual(catalogTableFromMatrix([["Rəng", "Çəki", ""], ["Qırmızı", "1", "x"]], true).headers, ["Rəng", "Çəki", "C"]);
});

test("S7: parseDelimited (server parsers) is unchanged on top of the new matrix reader", () => {
  const text = "Ad,Qiymət\r\n\"Kitab, böyük\",10\r\n\r\nQələm,\"2,5\"\r\n";
  assert.deepEqual(parseDelimitedMatrix(text, ","), [["Ad", "Qiymət"], ["Kitab, böyük", "10"], [""], ["Qələm", "2,5"]]);
  assert.deepEqual(parseDelimited(text, ","), { headers: ["Ad", "Qiymət"], rows: [{ Ad: "Kitab, böyük", Qiymət: "10" }, { Ad: "Qələm", Qiymət: "2,5" }] });
});

// ------------------------------------------------------------------ S8/S9 preview filter and pre-import report (N10)

test("S8/S9: 'only errors' filter and the report of failed rows before importing", async () => {
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /const shownChecks = onlyErrors \? checks\.filter\(row => row\.status === "INVALID"\) : checks;/);
  assert.match(wizard, /<tbody>\{shownChecks\.slice\(0, 200\)\.map\(row =>/);
  assert.doesNotMatch(wizard, /checks\.slice\(0, 200\)\.map/, "the preview uses the filtered list");
  assert.match(wizard, /\{invalidCount > 0 && <div[^>]*><label[^>]*><input type="checkbox" checked=\{onlyErrors\} onChange=\{event => setOnlyErrors\(event\.target\.checked\)\}[^>]*\/>\{UPLOAD_CHECK_TEXT\.onlyErrors\}<\/label><button type="button" onClick=\{downloadValidationReport\}[^>]*>Xətalı sətirlərin hesabatını yüklə<\/button><\/div>\}/);
  assert.match(wizard, /failures = checks\.filter\(row => row\.status === "INVALID"\)\.map\(row => \(\{ rowNumber: row\.index - 1, errors: row\.errors \}\)\)/);
  // Preview index 2 = first data row = report row 1: the report holds the failed row's own cells.
  const headers = ["Ad", "Qiymət"];
  const rows = [{ Ad: "Kitab", Qiymət: "10" }, { Ad: "Qələm", Qiymət: "1,250" }];
  const report = buildImportErrorReport([{ rowNumber: 3 - 1, errors: [APPROVED.N1] }], { headers, rows });
  assert.equal(report.withSourceColumns, true);
  const table = await readXlsxTable(bufferOf(report.bytes));
  // SMALL-FIXES-2 (E): + the first column "Sətir" (header = line 1 without the Excel numbers).
  assert.deepEqual(table.rows, [{ Sətir: "3", Ad: "Qələm", Qiymət: "1,250", Xəta: APPROVED.N1 }]);
});

// ------------------------------------------------------------------ S12/S13 image links (N11, N12) and parity

test("S12: admin image rule: direct https .jpg/.jpeg/.png/.webp links or this store's uploads (N11)", () => {
  const own = (url: string) => url.startsWith("/uploads/stores/s1/");
  const allowed = ["https://cdn.example.az/a.jpg", "https://cdn.example.az/a/b.JPEG", "https://x.az/p.png?v=2", "https://x.az/p.webp#top", "/uploads/stores/s1/a.webp"];
  const refused = [
    "http://x.az/a.jpg", "https://drive.google.com/file/d/abc/view", "https://www.instagram.com/p/abc/", "https://x.az/a.gif", "https://x.az/a.svg",
    "https://x.az/a.jpg.html", "https://user:pw@x.az/a.jpg", "/uploads/stores/s2/a.jpg", "javascript:alert(1)//.jpg", "data:image/png;base64,AAAA", "a.jpg", "",
  ];
  for (const url of allowed) assert.equal(isAdminImportImageUrl(url, own), true, url);
  for (const url of refused) assert.equal(isAdminImportImageUrl(url, own), false, url);
  const [checked] = check([row({ Şəkil: "https://drive.google.com/file/d/abc/view" })], { isImageUrlAllowed: (url) => isAdminImportImageUrl(url, own), imageError: ADMIN_IMPORT_IMAGE_ERROR });
  assert.deepEqual(checked.errors, [APPROVED.N11]);
});

test("S13: the seller import refuses outside links with N12; admin and seller routes use the same checker", () => {
  const sellerAllowed = (url: string) => url.startsWith("/uploads/stores/s1/");
  const [outside, ownUpload] = check([row({ Şəkil: "https://cdn.example.az/a.jpg" }), row({ Şəkil: "/uploads/stores/s1/a.jpg" })], { isImageUrlAllowed: sellerAllowed, imageError: SELLER_IMPORT_IMAGE_ERROR });
  assert.deepEqual(outside.errors, [APPROVED.N12]);
  assert.deepEqual(ownUpload.errors, []);
  // Without a route text the earlier generic message stays (other callers).
  assert.deepEqual(check([row({ Şəkil: "http://x.az/a.jpg" })])[0].errors, ["Şəkil ünvanı təhlükəsiz deyil və ya mağazaya aid deyil"]);

  const admin = read("app/api/admin/stores/[storeId]/imports/route.ts");
  const sellerValidate = read("app/api/vendor/[storeId]/[section]/route.ts");
  const sellerJob = read("app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts");
  for (const [name, source] of [["admin", admin], ["seller validate", sellerValidate], ["seller job", sellerJob]] as const) assert.match(source, /checkImportRows\(/, name);
  assert.match(admin, /isImageUrlAllowed: \(url: string\) => adminImageForStore\(storeId, url\),/);
  assert.match(admin, /imageError: ADMIN_IMPORT_IMAGE_ERROR/);
  assert.doesNotMatch(admin, /Şəkil yalnız HTTPS və ya bu mağazaya aid yüklənmiş resurs olmalıdır/, "the separate admin post-check is gone");
  assert.ok(sellerValidate.includes("isImageUrlAllowed:(url)=>isSafeImportImageUrl(url)&&isOwnedStoreAssetUrl(storeId,url),imageError:SELLER_IMPORT_IMAGE_ERROR});"), "seller validate passes N12");
  assert.match(sellerJob, /imageError: SELLER_IMPORT_IMAGE_ERROR/);
});

test("parity: the same rows give the same S1/S3/S4/S16 results for the admin and the seller checker input", () => {
  const rows = [row({ Qiymət: "1,250" }), row({ Stok: "1.000" }), row({ Kateqoriya: "Kitablr" }), row({ Ad: "Mövcud kitab" }), row({})];
  const existing = [{ id: "p1", sku: "A1", name: "mövcud KİTAB" }];
  const strip = (list: ReturnType<typeof check>) => list.map(({ status, errors, warnings }) => ({ status, errors, warnings }));
  const admin = strip(check(rows, { existing, isImageUrlAllowed: (url) => isAdminImportImageUrl(url, () => false), imageError: ADMIN_IMPORT_IMAGE_ERROR }));
  const seller = strip(check(rows, { existing, isImageUrlAllowed: () => false, imageError: SELLER_IMPORT_IMAGE_ERROR }));
  assert.deepEqual(admin, seller);
  assert.deepEqual(admin.map((item) => item.status), ["INVALID", "INVALID", "INVALID", "WARNING", "VALID"]);
});

// ------------------------------------------------------------------ S16 repeated names (N13)

test("S16: a no-code row whose name the store already has warns with N13 (create and mixed), still imported", () => {
  const existing = [{ id: "p1", sku: "A1", name: "  Mövcud KİTAB " }];
  const rows = [row({ Ad: "mövcud kitab" }), row({ Ad: "mövcud kitab", Kod: "B2" }), row({ Ad: "Yeni kitab" })];
  const created = check(rows, { existing });
  assert.deepEqual(created[0].warnings, [APPROVED.N13]);
  assert.equal(created[0].status, "WARNING");
  assert.deepEqual(created[1].warnings, [], "a row with its own code is not a name repeat");
  assert.deepEqual(created[2].warnings, []);
  assert.ok(check(rows, { existing, mode: "mixed" })[0].warnings.includes(APPROVED.N13));
  assert.ok(!check(rows, { existing, mode: "update" })[0].warnings.includes(APPROVED.N13));
  // The job route passes no names: nothing to compare.
  assert.deepEqual(check(rows, { existing: [{ id: "p1", sku: "A1" }] })[0].warnings, []);
});

test("S16: in-file repeats: later no-code rows with an earlier name (case/space-insensitive)", () => {
  const rows = [{ Ad: "Kitab", Kod: "" }, { Ad: " KİTAB ", Kod: "" }, { Ad: "kitab", Kod: "K3" }, { Ad: "Qələm", Kod: "" }, { Ad: "", Kod: "" }, { Ad: "", Kod: "" }, { Ad: "qələm", Kod: "" }];
  assert.deepEqual([...repeatedNameRows(rows, "Ad", "Kod")], [1, 6]);
  assert.deepEqual([...repeatedNameRows(rows, "Ad", undefined)], [1, 2, 6]);
  assert.deepEqual([...repeatedNameRows(rows, undefined, "Kod")], []);
  const wizard = read("components/vendor-import.tsx");
  // SIZE-2 S7a-3: per product; without group columns the rows as before.
  assert.match(wizard, /const repeated = repeatedNameRows\(groups \? groups\.sources\.map\(\(\[first\]\) => rows\[first\]\) : rows, mapping\.name, mapping\.sku\);/);
  // The store's names are loaded only where all of the store's products are loaded.
  // PRODUCT-ENTRY-P2 H3 added discountPrice to the same select (a kept discount is checked against the new price).
  assert.ok(read("app/api/vendor/[storeId]/[section]/route.ts").includes("findMany({where:{storeId},select:{id:true,sku:true,name:true,discountPrice:true,inventory:"), "seller validate loads names");
  assert.match(read("app/api/admin/stores/[storeId]/imports/route.ts"), /select: \{ id: true, sku: true, name: true/);
});

// ------------------------------------------------------------------ S11 old .xls (N14)

test("N14: an old .xls file (by name or by its OLE signature) is refused with the approved text", async () => {
  const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
  const file = (name: string, bytes: Uint8Array) => ({ name, text: async () => "", arrayBuffer: async () => bufferOf(bytes) });
  await assert.rejects(readCatalogImportFile(file("qiymətlər.XLS", ole)), { message: APPROVED.N14 });
  await assert.rejects(readCatalogImportFile(file("qiymətlər.csv", ole)), { message: APPROVED.N14 });
  const csv = await readCatalogImportFile(file("a.csv", new TextEncoder().encode("﻿Ad;Qiymət\r\nKitab;12,50\r\n")));
  assert.deepEqual(csv.rows, [{ Ad: "Kitab", Qiymət: "12,50" }]);
});

// ------------------------------------------------------------------ wizard wiring and "no other new visible text"

test("wizard: N7 in the help text for both modes, N11 for the admin, N9 when nothing is guessed, N3 blocks 'Yoxla'", () => {
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /Məhsul kodunu boş saxlasanız, sistem özü yaradacaq\. \{UPLOAD_CHECK_TEXT\.categoriesHint\} \{CATALOG_TEMPLATE_GROUP_HELP\}/); // SIZE-2: I4 instead of the old sentence
  assert.match(wizard, /başqa saytlardakı şəkil linkləri qəbul edilmir\." : ADMIN_IMPORT_IMAGE_ERROR\}/);
  assert.match(wizard, /\{nothingGuessed\(mapping\) && <p role="status"[^>]*>\{UPLOAD_CHECK_TEXT\.headerRowHint\}<\/p>\}/);
  assert.match(wizard, /\{duplicateColumn && <p id="import-duplicate-column" role="alert"[^>]*>\{duplicateColumnMessage\(duplicateColumn\)\}<\/p>\}/);
  assert.match(wizard, /disabled=\{busy \|\| Boolean\(duplicateColumn\) \|\| categoryMissing\}[^>]*onClick=\{\(\) => void validate\(\)\}/);
  assert.match(wizard, /setMapping\(\{ \.\.\.guessImportMapping\(parsed\.headers\) \}\)/);
  assert.doesNotMatch(wizard, /function guess\(/, "the old loose guess is gone");
});

test("seller job: only chosen fields are sent (the job route refuses an empty column name); found in the browser check", () => {
  // The rule on the server side, unchanged: every mapping value must be a non-empty string.
  assert.match(read("lib/catalog-import-job-route.ts"), /mapping: z\.record\(z\.string\(\)\.trim\(\)\.min\(1\)\.max\(128\)\)/);
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /const chosenMapping = Object\.fromEntries\(Object\.entries\(sentMapping\)\.filter\(\(\[, column\]\) => column\)\);/);
  assert.match(wizard, /const jobMapping = imageArchive\.length \? \{ \.\.\.chosenMapping, images: imageColumn \} : chosenMapping;/);
  assert.match(wizard, /mode, mapping: jobMapping, chunkSize: 50/);
  // A typical seller file has fields the guess leaves empty.
  const mapping = guessImportMapping(["Məhsul kodu", "Məhsul adı", "Qiymət", "Kateqoriya"]);
  const chosen = Object.fromEntries(Object.entries(mapping).filter(([, column]) => column));
  assert.deepEqual(chosen, { name: "Məhsul adı", sku: "Məhsul kodu", price: "Qiymət", category: "Kateqoriya" });
  assert.ok(Object.values(mapping).includes(""), "without the filter the request would carry empty values");
});

test("seller job routes answer JSON even with the BigInt file size (500 'serialize a BigInt' before); found in the browser check", () => {
  const job = { id: "j1", status: "QUEUED", sourceSizeBytes: BigInt(5610) };
  assert.throws(() => JSON.stringify(job), /BigInt/);
  assert.equal(JSON.stringify(importJobForJson(job)), '{"id":"j1","status":"QUEUED","sourceSizeBytes":5610}');
  assert.equal(JSON.stringify(importJobForJson({ id: "j2", sourceSizeBytes: null })), '{"id":"j2","sourceSizeBytes":null}');
  assert.match(read("prisma/schema.prisma"), /sourceSizeBytes BigInt\?/);
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/route.ts"), /return NextResponse\.json\(\{ job: importJobForJson\(result\.job\) \}\);/);
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts"), /return NextResponse\.json\(\{ \.\.\.result, job: importJobForJson\(result\.job\) \}\);/);
  // The other job responses never carry the full row: GET selects fields without the size; the list and create
  // routes select fields; the rows route answers counts only.
  assert.doesNotMatch(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/route.ts").split("export async function PATCH")[0], /sourceSizeBytes/);
});

/** Changed and new files of this task. */
const FILES = [
  "components/vendor-import.tsx", "lib/catalog-import-values.ts", "lib/catalog-import-mapping.ts", "lib/catalog-import-file.ts", "lib/catalog-import-template.ts",
  "lib/product-import.ts", "lib/xlsx-lite.ts", "lib/import-parsers.ts", "app/api/catalog-import/categories/route.ts", "app/api/admin/stores/[storeId]/imports/route.ts",
  "app/api/vendor/[storeId]/[section]/route.ts", "app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts",
];

/** String literals and JSX text that look like words for people (Azerbaijani letters, or two words), comments removed. */
function visibleTexts(source: string, jsx: boolean): Set<string> {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;,{}()])\/\/[^\n]*/g, "$1");
  const found = new Set<string>();
  const add = (raw: string) => {
    const text = raw.replace(/\$\{[^}]*\}/g, "{}").replace(/\s+/g, " ").trim();
    if (!/\p{L}/u.test(text)) return;
    if (!/[əğıöüçşƏĞİÖÜÇŞ]/.test(text) && !/\p{L}{2,} \p{L}{2,}/u.test(text)) return;
    if (/^[a-z0-9:\-[\]/#.%()_ !]+$/.test(text) && /-/.test(text)) return; // class names
    if (/<\/?[A-Za-z][^>]*>|^\{\}</.test(text)) return; // XML parts of the .xlsx writer
    // Code between two literals (the simple quote matcher loses step after a regex literal holding a quote): the
    // double-quoted literals inside that fragment are checked instead.
    if (/\b(?:export|const|function|return)\b|=>/.test(text)) { for (const inner of text.matchAll(/"([^"]*)"/g)) add(inner[1]); return; }
    found.add(text);
  };
  for (const match of code.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) add(match[1] ?? match[2] ?? "");
  // JSX text: only in .tsx, and never code (no ; = or brackets inside).
  if (jsx) for (const match of code.matchAll(/>([^<>{};=()]*\p{L}[^<>{};=()]*)</gu)) add(match[1]);
  return found;
}

const placeholders = (text: string) => text.replace(/\{[^}]*\}/g, "{}");

test("no other new visible text: every new literal is an approved text (N1-N14) or already existed in the repo", () => {
  // Texts approved in later tasks for the same files (pinned in their own tests): IMPORT-STEP2-SIMPLE-1 T1-T3.
  const LATER = ["Sütunlar avtomatik seçildi. Davam etmək üçün “Yoxla və önbaxış” düyməsini basın.", "Sütunları dəyiş", "Sütunları gizlət",
    // PRODUCT-ENTRY-P1 E1, E3, E4, E5, E8, E10 (sheet name + 6 lines), E11, E13, E14 (pinned in scripts/product-entry-p1.test.ts);
    // E7 is N1 above. Plus the existing text "Faylda məhsul kodu təkrarlanır: {}" moved into a shared function.
    "Excel bu rəqəmi tarixə çevirib ({}). Rəqəmi vergüllə yazın, məsələn 12,50, və ya yeni şablonu yükləyin.", "{} xanası, “{}”:",
    "Qiymət çox yüksəkdir: {}. Düzdürsə, belə saxlayın.", "{} yuvarlaqlaşdırıldı: {}.", "Bu nümunə sətirdir. Silin və ya öz məhsulunuzla əvəz edin.",
    "Necə doldurmalı", "Hər sətir bir məhsuldur. Birinci sətirdəki sütun adlarını dəyişməyin.", "Qiyməti belə yazın: 12,50 və ya 1250.",
    "Qiymət və stok sütunları mətn formatındadır ki, Excel rəqəmi tarixə çevirməsin. Formatı dəyişməyin.",
    "Kateqoriyanı “Kateqoriyalar” vərəqindən kopyalayın, məsələn “Qadın > Ayaqqabı”.", "Məhsul kodunu boş saxlasanız, sistem özü yaradacaq.",
    "Şəkilləri ZIP arxivi ilə yükləyin: fayl adı məhsul kodu olsun, məsələn K-1.jpg, K-1__2.jpg.", "Məsələn: 12,50",
    "Məhsullar faylın birinci vərəqində olmalıdır.", "Bu xana birləşdirilib və boşdur. Birləşdirməni ləğv edin və hər sətirdə dəyəri yazın.",
    "Faylda məhsul kodu təkrarlanır: {}",
    // SIZE-2 I1-I5 and the approved two-sample-rows sentence (pinned in scripts/size-2-s7a-3.test.ts).
    "Qrup kodu (istəyə bağlı)", "Rəng (istəyə bağlı)", "Ölçü (istəyə bağlı)",
    "Məhsulun bir neçə ölçüsü və ya rəngi varsa, hər biri üçün ayrıca sətir yazın və bu sətirlərə eyni “Qrup kodu” verin. Ad, qiymət və kateqoriya qrupun birinci sətirindən götürülür.",
    "Hər ölçünün stokunu öz sətirində “Anbar qalığı” sütununda yazın. Stok yoxdursa 0 yazın.",
    "Şablonda iki nümunə sətri var: onları öz məlumatlarınızla əvəz edin."];
  const approved = [...Object.values(APPROVED), ...LATER].map(placeholders);
  const unexpected: string[] = [];
  const seenNew = new Set<string>();
  for (const path of FILES) {
    const jsx = path.endsWith(".tsx");
    const before = visibleTexts(gitShow(path), jsx);
    for (const text of visibleTexts(read(path), jsx)) {
      if (before.has(text)) continue;
      seenNew.add(placeholders(text));
      if (approved.some((item) => item === placeholders(text) || item.includes(text))) continue;
      unexpected.push(`${path}: ${text}`);
    }
  }
  // Left: code words (column-guess word lists, file names, the XML of the template) and texts moved or reused from
  // elsewhere in the repo; each must already exist somewhere at the starting commit.
  const notInRepo = unexpected.filter((entry) => {
    const text = entry.slice(entry.indexOf(": ") + 2);
    if (text.includes("{}")) return true;
    try { execFileSync("git", ["grep", "-q", "-F", "-e", text, BASE, "--", "*.ts", "*.tsx"]); return false; } catch { return true; }
  });
  assert.deepEqual(notInRepo.filter((entry) => !isCodeWord(entry)), []);
  // The scanner is not blind: it sees every approved text as new. Not N4: one word without Azerbaijani-only letters is
  // below the scanner's filter (it is pinned exactly in the first test).
  for (const [key, text] of Object.entries(APPROVED)) if (key !== "N4" && key !== "N8") assert.ok(seenNew.has(placeholders(text)), `${key} seen by the scanner`);
});

/** Lower-case single words of the column-guess lists (never shown), and the wizard's internal state keys. */
function isCodeWord(entry: string) {
  const text = entry.slice(entry.indexOf(": ") + 2);
  return entry.startsWith("lib/catalog-import-mapping.ts: ") && /^[\p{Ll}]+$/u.test(text);
}
