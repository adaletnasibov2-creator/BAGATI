import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { catalogTableWithCells, readCatalogImportFile, type ImportTableCells } from "@/lib/catalog-import-file";
import { guessImportMapping, IMPORT_FIELD_HEADERS, IMPORT_FIELD_KEYS, mappingIsExact } from "@/lib/catalog-import-mapping";
import { buildCatalogTemplateCsv, buildCatalogTemplateXlsx, CATALOG_TEMPLATE_HEADERS, CATALOG_TEMPLATE_HELP_LINES, CATALOG_TEMPLATE_TEXT_COLUMNS } from "@/lib/catalog-import-template";
import { IMPORT_MERGED_CELL_ERROR, IMPORT_SAMPLE_ROW_ERROR } from "@/lib/catalog-import-values";
import { groupImportRows, hasGroupColumns, importChoicesText, IMPORT_GROUP_TEXT, IMPORT_VARIANTS_COLUMN, matchCatalogImagesToGroups, serverImportMapping, sourceRowFailures } from "@/lib/import-variant-groups";
import { buildImportErrorReport } from "@/lib/catalog-import-wizard";
import { CELL_MARK, prepareImportRows } from "@/lib/import-cell-marks";
import { checkImportRows, parseImportVariants, VARIANT_SAME_OPTION_KEYS_ERROR, type ImportMode } from "@/lib/product-import";
import { sizePublicationBlockers, SIZE_1_TEXT } from "@/lib/size-requirement";
import { parseVariants } from "@/lib/variant-matrix";
import { FIXTURE_MARK, OLD_IMPORT_CHECK, OLD_IMPORT_FILES, OLD_IMPORT_MODES } from "./size-2-s7a-3-old-files";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const chosen = (mapping: Record<string, string>) => Object.fromEntries(Object.entries(mapping).filter(([, column]) => column));

/** What the wizard sends (components/vendor-import.tsx sendRows). */
function send(headers: string[], rows: Record<string, string>[], cells: ImportTableCells | null) {
  const mapping = { ...guessImportMapping(headers) } as Record<string, string>;
  const prepared = prepareImportRows(rows, cells, chosen(mapping));
  const groups = hasGroupColumns(mapping) ? groupImportRows(prepared, mapping) : null;
  return { mapping, groups, sent: groups ?? { rows: prepared, mapping: serverImportMapping(mapping) } };
}

// ---------------------------------------------------------------------------------------------- old files: no change

/** Recorded with the code BEFORE S7a-3 (commit 5372d45): the request body, the job request and the server's answers. */
const BEFORE: Record<string, { exact: boolean; request: string; job: string } & Record<ImportMode, string>> = {
  // SMALL-FIXES-2 E4 / E5 (owner-approved plain words): the two template files' update / mixed answers re-recorded; the only
  // difference is "Yeniləmək üçün məhsul kodu yazın." and "Məhsul kodu yazılmayıb, yeni məhsul yaradılacaq." (checked old vs new).
  "template-without-cells": { exact: true, request: "f6cc4b1b5351cdc2", job: "dd3e6238cfa019f4", create: "bdd151f61bb24a3b", update: "4c6ae7a30b06005d", mixed: "eaf2702385fad0a9" },
  "template-with-cells": { exact: true, request: "2f45a85f4fa4146d", job: "04771640af7da7d6", create: "f90851b636f504b9", update: "ab1b23959d22bce9", mixed: "30e3812083dcdc2a" },
  // SMALL-FIXES-2 D (owner decision): an import no longer changes the stock of an existing product. Re-recorded update / mixed:
  // the only difference to before is the existing product of this file (stock 0 below its reserved count): it was refused
  // ("Yeni stok miqdarı rezerv edilmiş stokdan az ola bilməz") and is now valid with quantity null (= kept). Checked old vs new.
  "own-headers": { exact: false, request: "4342e3d4f85d8d9b", job: "2fc45559b4af1d82", create: "234eeadee3cfba53", update: "264ae41881058599", mixed: "775dab9fb016cd03" },
};

test("REGRESSION: files without the new columns send the same request and get the same answer, byte for byte", () => {
  assert.equal(FIXTURE_MARK, CELL_MARK);
  assert.equal(OLD_IMPORT_FILES.length, Object.keys(BEFORE).length);
  for (const file of OLD_IMPORT_FILES) {
    const want = BEFORE[file.name];
    const { mapping, groups, sent } = send(file.headers, file.rows, file.cells);
    assert.equal(groups, null, `${file.name}: no grouping`);
    assert.deepEqual([mapping.groupCode, mapping.colour, mapping.size], ["", "", ""], `${file.name}: nothing guessed for the new fields`);
    assert.equal(mappingIsExact(file.headers, mapping), want.exact, `${file.name}: column step`);
    assert.equal(sha({ mapping: sent.mapping, rows: sent.rows }), want.request, `${file.name}: preview request`);
    assert.equal(sha({ job: chosen(sent.mapping), rows: sent.rows }), want.job, `${file.name}: job request`);
    for (const mode of OLD_IMPORT_MODES) assert.equal(sha(checkImportRows({ ...OLD_IMPORT_CHECK, rows: sent.rows, mapping: sent.mapping, mode })), want[mode], `${file.name}: ${mode}`);
  }
});

test("the JSON variants cell (D2) is read as before; other JSON objects stay refused", () => {
  const array = parseImportVariants(JSON.stringify([{ name: "A", options: { Ölçü: " m " }, sku: "X-1" }]));
  assert.equal(array.group, undefined);
  assert.deepEqual(array.variants[0], { name: "A", options: { Ölçü: "m" }, sku: "x-1", quantity: 0, lowStockThreshold: 5, price: null, discountPrice: null, images: [] });
  for (const odd of ["{}", '{"group":1}', '{"group":1,"rows":[]}', '{"group":2,"rows":[[]]}']) assert.deepEqual(parseImportVariants(odd), { variants: [], error: "Variant məlumatları JSON massivi olmalıdır" });
});

// ------------------------------------------------------------------------------------------------------------ mapping

test("column guess: template headers and plain words; unit of measure, size table and product group are never taken", () => {
  const guess = (...headers: string[]) => { const m = guessImportMapping(headers); return [m.groupCode, m.colour, m.size, m.sku]; };
  assert.deepEqual(guess(...CATALOG_TEMPLATE_HEADERS), ["Qrup kodu (istəyə bağlı)", "Rəng (istəyə bağlı)", "Ölçü (istəyə bağlı)", "Məhsul kodu (istəyə bağlı)"]);
  assert.deepEqual(guess("Kod", "Qrup kodu", "RƏNG", "Ölçüsü"), ["Qrup kodu", "RƏNG", "Ölçüsü", "Kod"]);
  assert.deepEqual(guess("Size", "Color", "Group code"), ["Group code", "Color", "Size", ""]);
  assert.deepEqual(guess("Ayaqqabı ölçüsü"), ["", "", "Ayaqqabı ölçüsü", ""]);
  assert.deepEqual(guess("Ölçü vahidi", "Ölçü cədvəli", "Məhsul qrupu", "Qrup", "Rəng kodu"), ["", "", "", "Rəng kodu"]);
  assert.deepEqual(IMPORT_FIELD_KEYS.map((key) => IMPORT_FIELD_HEADERS[key]), [...CATALOG_TEMPLATE_HEADERS]);
});

// ------------------------------------------------------------------------------------------------------------- groups

const H = ["Məhsulun adı", "Məhsul kodu", "Qiymət", "Kateqoriya", "Qrup kodu", "Rəng", "Ölçü", "Stok", "Az stok xəbərdarlığı", "Təsvir"];
const CHECK = OLD_IMPORT_CHECK;
/** Rows as arrays -> the sent rows and the server's answer. Excel facts (dates, merged cells, hidden rows) are optional. */
function run(rows: string[][], options: { mode?: ImportMode; headers?: string[]; merged?: ReadonlySet<string>; dates?: ReadonlyMap<string, string>; hidden?: number[] } = {}) {
  const headers = options.headers ?? H;
  const { table, cells } = catalogTableWithCells([headers, ...rows.map((row) => headers.map((_, index) => row[index] ?? ""))], false, {});
  for (const key of options.merged ?? []) { const [index, header] = key.split("|"); cells.merged[Number(index)] = [...(cells.merged[Number(index)] ?? []), header]; }
  for (const [key, text] of options.dates ?? []) { const [index, header] = key.split("|"); cells.dates[Number(index)] = { ...cells.dates[Number(index)], [header]: text }; }
  if (options.hidden) cells.hidden = table.rows.map((_, index) => options.hidden!.includes(index));
  const { groups, sent, mapping } = send(table.headers, table.rows, cells);
  return { groups: groups!, sent, mapping, table, checks: checkImportRows({ ...CHECK, rows: sent.rows, mapping: sent.mapping, mode: options.mode ?? "create" }) };
}

test("3 colours x sizes: one product, first row's fields, own stock / level / code per size, proper Rəng / Ölçü options", () => {
  const { checks, groups } = run([
    ["Köynək", "K-1", "20,50", "Geyim > Kişi", "Q1", "qara", "s", "3", "1", "Pambıq"],
    ["", "K-2", "", "", "q1 ", "QARA", "2xl", "0", "", ""],
    ["Köynək", "", "20.50", "geyim > kişi", "Q1", "qirmizi", "s", "7", "", ""],
    ["", "", "", "", "Q1", "Qırmızı", "XXL", "4", "", ""],
  ]);
  assert.equal(checks.length, 1);
  assert.deepEqual(groups.sources, [[0, 1, 2, 3]]);
  const [row] = checks;
  assert.deepEqual([row.status, row.errors, row.warnings, row.excelRow], ["VALID", [], [], 2]);
  assert.deepEqual([row.product.name, row.product.price, row.product.description, row.product.sku, row.product.quantity, row.product.categoryId], ["Köynək", 20.5, "Pambıq", null, 0, "c2"]);
  assert.deepEqual(row.product.variants.map((v) => [v.name, v.options, v.sku, v.quantity, v.lowStockThreshold, v.price]), [
    ["Qara / S", { Rəng: "Qara", Ölçü: "S" }, "k-1", 3, 1, null],
    ["Qara / XXL", { Rəng: "Qara", Ölçü: "XXL" }, "k-2", 0, 5, null],
    ["Qırmızı / S", { Rəng: "Qırmızı", Ölçü: "S" }, null, 7, 5, null],
    ["Qırmızı / XXL", { Rəng: "Qırmızı", Ölçü: "XXL" }, null, 4, 5, null],
  ]);
});

test("the imported sizes open in the product editor's simple grid and satisfy the size rule at publishing", () => {
  const { checks } = run([["Köynək", "", "20", "Geyim > Kişi", "Q1", "Qara", "38", "3"], ["", "", "", "", "Q1", "Qara", "40", "1"]]);
  const variants = checks[0].product.variants.map((variant) => ({ ...variant, isActive: true }));
  const parsed = parseVariants(variants);
  assert.equal(parsed.mode, "simple");
  if (parsed.mode === "simple") assert.deepEqual([parsed.colourKey, parsed.sizeKey, parsed.colours, parsed.sizes], ["Rəng", "Ölçü", ["Qara"], ["38", "40"]]);
  assert.equal(typeof checks[0].product.variants[0].options["Ölçü"], "string");
  assert.equal(checks[0].warnings.includes(SIZE_1_TEXT.importWarning), false, "Z7 only without a size");
  assert.deepEqual(sizePublicationBlockers({ requiresSize: true, variants }), [], "publishing needs nothing more for the sizes");
});

test("rows of a group may be anywhere in the file; plain rows between them stay plain and keep their own place", () => {
  const { checks, groups, sent } = run([
    ["Köynək", "", "20", "Kitablar", "A", "", "S", "1"],
    ["Kitab", "B-1", "5", "Kitablar", "", "", "", "9"],
    ["Papaq", "", "7", "Kitablar", "", "", "Tek olcu", "2"],
    ["", "", "", "", "A", "", "M", "1"],
    ["Fincan", "F-1", "3", "Kitablar", "TEK", "", "", "4"],
  ]);
  assert.deepEqual(groups.sources, [[0, 3], [1], [2], [4]]);
  assert.deepEqual(checks.map((row) => [row.product.name, row.product.variants.length, row.product.quantity, row.product.sku]), [["Köynək", 2, 0, null], ["Kitab", 0, 9, "b-1"], ["Papaq", 1, 0, null], ["Fincan", 0, 4, "f-1"]]);
  assert.equal(checks[2].product.variants[0].name, "Tək ölçü", "a size without a partner: a product with one size");
  assert.equal(IMPORT_VARIANTS_COLUMN in sent.rows[1], false);
  assert.ok(checks.every((row) => row.status === "VALID"), JSON.stringify(checks.map((row) => row.errors)));
});

test("a dash in colour or size means none", () => {
  const { checks } = run([["Kitab", "", "5", "Kitablar", "-", "-", "—", "9"]]);
  assert.deepEqual([checks[0].product.variants.length, checks[0].product.quantity], [0, 9]);
});

const only = (rows: string[][], options?: Parameters<typeof run>[1]) => run(rows, options).checks[0];
const first = ["Köynək", "", "20", "Kitablar", "A", "Qara", "S", "1"];

test("I6: the same size and colour twice, also in another spelling, with the cell", () => {
  const row = only([first, ["", "", "", "", "A", "QARA", "s", "2"]]);
  assert.deepEqual([row.status, row.errors], ["INVALID", ["G3 xanası, “Ölçü”: Bu qrupda eyni ölçü və rəng iki dəfə yazılıb: Qara / S."]]);
});

test("I7: another name, price, discount, category ... on a later row is refused; empty or the same value is fine", () => {
  const row = only([first, ["Şalvar", "", "25", "Geyim", "A", "Qara", "M", "2"]]);
  assert.deepEqual(row.errors, [
    "A3 xanası, “Məhsulun adı”: Qrupun sətirlərində Məhsulun adı fərqlidir. Birinci sətirdəki ilə eyni yazın və ya boş saxlayın.",
    "C3 xanası, “Qiymət”: Qrupun sətirlərində Qiymət (AZN) fərqlidir. Birinci sətirdəki ilə eyni yazın və ya boş saxlayın.",
    "D3 xanası, “Kateqoriya”: Qrupun sətirlərində Kateqoriya fərqlidir. Birinci sətirdəki ilə eyni yazın və ya boş saxlayın.",
  ]);
  assert.deepEqual(only([first, [" köynək", "", "20,00 ₼", "KITABLAR".replace("I", "İ"), "A", "Qara", "M", "2"]]).errors, []);
  // The price always comes from the first row (owner decision): no own price per size from a file.
  assert.equal(row.product.variants.every((variant) => variant.price === null), true);
});

test("I8: an unknown size is kept as written with a warning, once per value; the product is still imported", () => {
  const row = only([["Köynək", "", "20", "Kitablar", "A", "Qara", "42-44", "1"], ["", "", "", "", "A", "Ağ", "42-44", "2"]]);
  assert.deepEqual([row.status, row.errors, row.warnings], ["WARNING", [], ["Ölçü siyahıda yoxdur: 42-44. Yazıldığı kimi saxlanılacaq."]]);
  assert.equal(row.product.variants[0].options["Ölçü"], "42-44");
});

test("I9 / D4: an empty stock on a size row is refused, 0 is accepted; also when no stock column exists", () => {
  const row = only([first, ["", "", "", "", "A", "Qara", "M", ""], ["", "", "", "", "A", "Qara", "L", "0"]]);
  assert.deepEqual(row.errors, [`H3 xanası, “Stok”: ${IMPORT_GROUP_TEXT.stockMissing}`]);
  assert.deepEqual(only([["Köynək", "20", "Kitablar", "S"]], { headers: ["Ad", "Qiymət", "Kateqoriya", "Ölçü"] }).errors, [IMPORT_GROUP_TEXT.stockMissing]);
});

test("stock and warning level of a size row: same strict formats as plain rows, never NaN", () => {
  const errors = only([first, ["", "", "", "", "A", "Qara", "M", "1.000", "abc"], ["", "", "", "", "A", "Qara", "L", "12.05.2026"], ["", "", "", "", "A", "Qara", "XL", "2000000"]]).errors;
  assert.deepEqual(errors.map((error) => error.split(": ")[1].slice(0, 24)), ["Stoku tam ədədlə yazın, ", "Az stok həddi mənfi olma", "Excel bu rəqəmi tarixə ç", "Stok sıfır və ya müsbət "]);
});

test("a member without size and colour, or with other option names, is refused with the existing texts", () => {
  assert.deepEqual(only([first, ["", "", "", "", "A", "", "", "2"]]).errors, ["Variant 2: parametrlər yoxdur", VARIANT_SAME_OPTION_KEYS_ERROR]);
  assert.deepEqual(only([first, ["", "", "", "", "A", "", "M", "2"]]).errors, [VARIANT_SAME_OPTION_KEYS_ERROR]);
});

test("D14: at most 50 sizes; 51 and 300 are refused with the existing text, and the sent row stays small", () => {
  const make = (n: number) => Array.from({ length: n }, (_, i) => [i ? "" : "Ayaqqabı", `KOD-${i}`, i ? "" : "20", i ? "" : "Kitablar", "A", "Qara", String(i + 1), "12"]);
  assert.deepEqual(only(make(50)).errors, []);
  assert.equal(only(make(50)).product.variants.length, 50);
  for (const n of [51, 300]) assert.deepEqual(only(make(n)).errors, ["Bir məhsul üçün maksimum 50 variant qəbul edilir"]);
  const bytes = Buffer.byteLength(JSON.stringify(run(make(300)).sent.rows[0]), "utf8");
  assert.ok(bytes < 5 * 1024, `${bytes} bytes (cap 8 KB)`);
});

test("D5: an import never changes existing variants; existing codes are never copied into a second product", () => {
  const refused = "Mövcud məhsul variantları idxalla yenilənmir; məhsulun redaktə səhifəsindən istifadə edin";
  const rows = [["Kitab", "OLD-1", "12", "Kitablar", "A", "", "S", "1"], ["", "", "", "", "A", "", "M", "1"]];
  assert.deepEqual(only(rows, { mode: "update" }).errors, [refused]);
  assert.deepEqual(only(rows, { mode: "mixed" }).errors, [`B2 xanası, “Məhsul kodu”: ${refused}`]);
  assert.deepEqual(only(rows, { mode: "create" }).errors, ["B2 xanası, “Məhsul kodu”: Məhsul kodu artıq mövcuddur: old-1"]);
});

test("codes repeated in the file are found in both directions (size <-> size, size <-> plain row) and reported once", () => {
  const repeated = "Faylda məhsul kodu təkrarlanır: k-1";
  assert.deepEqual(only([["Köynək", "K-1", "20", "Kitablar", "A", "", "S", "1"], ["", "k-1", "", "", "A", "", "M", "1"]]).errors, [`B3 xanası, “Məhsul kodu”: ${repeated}`]);
  const plainAfter = run([["Köynək", "K-1", "20", "Kitablar", "A", "", "S", "1"], ["Kitab", "K-1", "5", "Kitablar", "", "", "", "1"]]).checks;
  assert.deepEqual(plainAfter.map((row) => row.errors), [[], [`B3 xanası, “Məhsul kodu”: ${repeated}`]]);
  const { sent } = run([["Köynək", "K-1", "20", "Kitablar", "A", "", "S", "1"]]);
  const inStore = checkImportRows({ ...CHECK, rows: sent.rows, mapping: sent.mapping, mode: "create", existingVariantSkuKeys: new Set(["k-1"]) });
  assert.deepEqual(inStore[0].errors, ["Variant 1: məhsul kodu artıq mövcuddur və ya faylda təkrarlanır"]);
});

test("Excel facts: dates, merged cells and hidden rows of any member are refused with their cell; a merged name is fine", () => {
  const second = ["", "", "", "", "A", "Qara", "M", "1"];
  assert.match(only([first, second], { dates: new Map([["1|Ölçü", "10.12.2026"]]) }).errors.join(), /^G3 xanası, “Ölçü”: Excel bu rəqəmi tarixə çevirib \(10\.12\.2026\)/);
  assert.deepEqual(only([first, ["", "", "", "", "A", "", "M", "1"]], { merged: new Set(["1|Rəng"]) }).errors, [`F3 xanası, “Rəng”: ${IMPORT_MERGED_CELL_ERROR}`, VARIANT_SAME_OPTION_KEYS_ERROR]);
  assert.match(only([first, second], { hidden: [1] }).errors.join(), /^A3 xanası, “Məhsulun adı”: /);
  // Name, price and category merged over the group's rows: exactly "the first row's value applies".
  assert.deepEqual(only([first, second], { merged: new Set(["1|Məhsulun adı", "1|Qiymət", "1|Kateqoriya"]) }).errors, []);
  // A merged GROUP CODE cell: the row cannot know its group, so it is refused instead of becoming its own product.
  const { checks } = run([first, ["", "", "", "", "", "Qara", "M", "1"]], { merged: new Set(["1|Qrup kodu"]) });
  assert.equal(checks.length, 2);
  assert.ok(checks[1].errors.includes(`E3 xanası, “Qrup kodu”: ${IMPORT_MERGED_CELL_ERROR}`));
});

test("size category: Z7 stays for a group with colours only, and is gone with sizes", () => {
  const colours = [["Köynək", "", "20", "Geyim > Kişi", "A", "Qara", "", "1"], ["", "", "", "", "A", "Ağ", "", "1"]];
  assert.deepEqual(only(colours).warnings, [SIZE_1_TEXT.importWarning]);
});

test("a broken or hostile group cell never throws and never becomes a product", () => {
  const mapping = { name: "n", price: "p", category: "c", variants: "v" };
  for (const rows of [[null], ["x"], [[]], [[{}, {}, {}]], [[-1, "Qara", "S", "\u0000", "1"]], [[1, "a".repeat(500), "S", "", "1"]]]) {
    const [row] = checkImportRows({ ...CHECK, mapping, mode: "create", rows: [{ n: "A", p: "5", c: "Kitablar", v: JSON.stringify({ group: 1, cols: { size: ["<b>", 5] }, rows }) }] });
    assert.equal(row.status, "INVALID", JSON.stringify(rows));
  }
});

// ------------------------------------------------------------------------------------------- photos, report, preview

const photo = (sku: string, order = 1) => ({ filename: `${sku}__${order}.jpg`, sku, order, file: null }) as never;

test("photo ZIP: a size's code or the product name finds the product; a name repeated on the group's rows is not ambiguous", () => {
  const { groups, table, mapping } = run([["Köynək", "K-1", "20", "Kitablar", "A", "", "S", "1"], ["Köynək", "K-2", "", "", "A", "", "M", "1"], ["Kitab", "B-1", "5", "Kitablar", "", "", "", "1"]]);
  const match = (...skus: string[]) => { const r = matchCatalogImagesToGroups(skus.map((sku) => photo(sku)), table.rows, groups.sources, mapping.sku, mapping.name); return [r.matches.map((m) => m.rowIndex), r.unmatched.length, r.duplicates.length]; };
  assert.deepEqual(match("k-1", "k-2", "b-1", "köynək"), [[0, 0, 1, 0], 0, 0]);
  assert.deepEqual(match("yoxdur"), [[], 1, 0]);
  assert.deepEqual(match(), [[], 0, 0]);
});

test("error report: every row of a failed group, with the seller's own columns, ready to fix and upload again", async () => {
  const { groups, table } = run([["Kitab", "", "5", "Kitablar", "", "", "", "1"], ["Köynək", "", "20", "Kitablar", "A", "", "S", "1"], ["", "", "", "", "A", "", "M", ""]]);
  const failures = sourceRowFailures([{ rowNumber: 2, errors: ["X"] }], groups.sources);
  assert.deepEqual(failures.map((failure) => failure.rowNumber), [2, 3]);
  const { bytes, withSourceColumns } = buildImportErrorReport(failures, { headers: table.headers, rows: table.rows });
  assert.equal(withSourceColumns, true);
  const again = await readCatalogImportFile(new File([bytes as BlobPart], "x.xlsx"));
  assert.deepEqual(again.rows.map((row) => [row["Qrup kodu"], row["Ölçü"], row["Xəta"]]), [["A", "S", "X"], ["A", "M", "X"]]);
  assert.deepEqual(sourceRowFailures([{ rowNumber: 7, errors: [] }], null), [{ rowNumber: 7, errors: [] }], "no groups: unchanged");
  const old = buildImportErrorReport([{ rowNumber: 2, errors: ["X"], excelRow: 9 }, { rowNumber: 1, errors: ["Y"] }], null);
  assert.deepEqual((await readCatalogImportFile(new File([old.bytes as BlobPart], "r.xlsx"))).rows.map((row) => row["Sətir"]), ["2", "9"]);
});

test("I10 preview text: sizes and colours, at most 6 values, nothing without options", () => {
  const variant = (Rəng: string, Ölçü: string) => ({ options: { ...(Rəng ? { Rəng } : {}), ...(Ölçü ? { Ölçü } : {}) } });
  assert.equal(importChoicesText([variant("Qara", "S"), variant("Qara", "M"), variant("Ağ", "S")]), "Ölçülər: S, M · Rənglər: Qara, Ağ");
  assert.equal(importChoicesText([variant("", "S")]), "Ölçülər: S");
  assert.equal(importChoicesText(Array.from({ length: 9 }, (_, i) => variant("", String(36 + i)))), "Ölçülər: 36, 37, 38, 39, 40, 41…");
  assert.equal(importChoicesText([]), "");
  assert.equal(importChoicesText(undefined), "");
});

// ----------------------------------------------------------------------------------------------------------- template

test("template: I1-I3 after the category, Text columns, two sample rows of one product, I4 and I5 in the help sheet", async () => {
  assert.deepEqual(CATALOG_TEMPLATE_HEADERS.slice(5, 9), ["Kateqoriya", "Qrup kodu (istəyə bağlı)", "Rəng (istəyə bağlı)", "Ölçü (istəyə bağlı)"]);
  for (const header of CATALOG_TEMPLATE_HEADERS.slice(6, 9)) assert.ok((CATALOG_TEMPLATE_TEXT_COLUMNS as readonly string[]).includes(header));
  assert.equal(CATALOG_TEMPLATE_HELP_LINES[1], "Məhsulun bir neçə ölçüsü və ya rəngi varsa, hər biri üçün ayrıca sətir yazın və bu sətirlərə eyni “Qrup kodu” verin. Ad, qiymət və kateqoriya qrupun birinci sətirindən götürülür.");
  assert.equal(CATALOG_TEMPLATE_HELP_LINES[2], "Hər ölçünün stokunu öz sətirində “Anbar qalığı” sütununda yazın. Stok yoxdursa 0 yazın.");
  for (const file of [new File([buildCatalogTemplateXlsx(["Kitablar"]) as BlobPart], "t.xlsx"), new File([buildCatalogTemplateCsv()], "t.csv")]) {
    const parsed = await readCatalogImportFile(file);
    const { mapping, groups, sent } = send(parsed.headers, parsed.rows, parsed.cells);
    assert.equal(mappingIsExact(parsed.headers, mapping), true, "the column step is collapsed");
    assert.deepEqual(groups!.sources, [[0, 1]]);
    const [row] = checkImportRows({ ...CHECK, rows: sent.rows, mapping: sent.mapping, mode: "create" });
    assert.deepEqual(row.product.variants.map((variant) => variant.name), ["Qara / S", "Qara / M"]);
    assert.ok(row.errors.some((error) => error.endsWith(IMPORT_SAMPLE_ROW_ERROR)), "E8: the samples are never imported");
    // The second sample row left alone is refused as a sample too.
    const alone = send(parsed.headers, [parsed.rows[1]], null).sent;
    assert.ok(checkImportRows({ ...CHECK, rows: alone.rows, mapping: alone.mapping, mode: "create" })[0].errors.some((error) => error.endsWith(IMPORT_SAMPLE_ROW_ERROR)));
  }
});

test("D17: the sample group code has no digit and does not end in a number (Excel counts such a code up when dragged)", async () => {
  const column = "Qrup kodu (istəyə bağlı)";
  for (const file of [new File([buildCatalogTemplateXlsx(["Kitablar"]) as BlobPart], "t.xlsx"), new File([buildCatalogTemplateCsv()], "t.csv")]) {
    const codes = (await readCatalogImportFile(file)).rows.map((row) => row[column]);
    assert.equal(codes.length, 2);
    assert.equal(codes[0], codes[1], "both sample rows belong to one product");
    assert.match(codes[0], /^[A-Z]{3,}$/, "letters only");
    assert.doesNotMatch(codes[0], /\p{N}/u, "no digit anywhere");
    assert.doesNotMatch(codes[0], /\p{N}\s*$/u, "does not end in a number");
  }
  assert.doesNotMatch(CATALOG_TEMPLATE_HELP_LINES.join("\n"), /Q-\d/, "the help sheet shows no counting group code either");
});

test("wizard: field labels = template headers (I11), approved sentences, all requests go through sendRows", () => {
  const wizard = read("components/vendor-import.tsx");
  for (const key of IMPORT_FIELD_KEYS) assert.ok(wizard.includes(`${key}: "${IMPORT_FIELD_HEADERS[key]}"`), key);
  assert.match(wizard, /Şablonda iki nümunə sətri var: onları öz məlumatlarınızla əvəz edin\./);
  assert.match(wizard, /\{CATALOG_TEMPLATE_GROUP_HELP\}/);
  assert.doesNotMatch(wizard, /redaktə səhifəsində əlavə olunur|bir nümunə sətri/);
  assert.equal(wizard.split("= sendRows();").length - 1, 3, "preview, job, admin import");
  assert.match(wizard, /mapping: sentMapping, rows: prepared\.slice/);
  assert.doesNotMatch(wizard, /mapping, rows: prepared/);
  assert.match(wizard, /importMapping = \{ \.\.\.sent\.mapping, images: imageColumn \}/);
  assert.match(wizard, /data-import-choices=""/);
});

test("job routes: size codes are found as existing products and block later plain rows; only grouped jobs read Excel rows", () => {
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts"), /\}\), \.\.\.variantSkuValues\]\)\];\n\s+const productMatches/);
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/rows/route.ts"), /for \(const \{ code \} of codes\) if \(!firstBySku\.has\(code\)\) firstBySku\.set\(code, row\.rowNumber\);/);
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/route.ts"), /mapping: \{ path: \["variants"\], equals: IMPORT_VARIANTS_COLUMN \}/);
});
