/**
 * STOCK-PRICE-EXCEL-1 unit tests: texts, file reading (xlsx, CSV, encodings, macros, formulas), export and back, the row
 * rules, apply and undo plans (with a random round trip), who may use it, and the hard rule that existing flows are
 * untouched. No database: lib/prisma is a fake, loaded dynamically. The database part runs on a 5433 scratch schema in
 * scripts/stock-price-excel-1.integration.test.ts.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Prisma } from "@prisma/client";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { buildXlsxWorkbook, unzipEntry, zipStore } from "../lib/xlsx-lite";
import {
  duplicateColumn, foldHeader, FORMULA_CELL, guessStockPriceMapping, mappingProblem, readStockPriceCsv, readStockPriceFile, STOCK_PRICE_MAX_FILE_BYTES,
  STOCK_PRICE_MAX_ROWS, stockPriceRows, stockPriceTable, type StockPriceFileRow, type StockPriceTable,
} from "../lib/stock-price-file";
import {
  buyerPair, decideRow, isRefusal, pairChanged, parseRowValues, planApply, planUndo, sameMoney, variantPriceScope, variantPriceWrite,
  type ProductPlan, type ProductState, type SavedRow,
} from "../lib/stock-price-rules";
import { STOCK_PRICE_AUDIT, STOCK_PRICE_EXISTING_TEXT, STOCK_PRICE_REASONS, STOCK_PRICE_TEXT as T, stockPriceReasonText } from "../lib/stock-price-text";
import { auditActionLabel } from "../lib/audit-action-labels";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
(globalThis as { React?: unknown }).React = React;
const dec = (value: number | string) => new Prisma.Decimal(value);
const fakePrisma = new Proxy({}, { get: (_target, name) => { throw new Error(`database used: ${String(name)}`); } });
(globalThis as { prisma?: unknown }).prisma = fakePrisma;
const server = async () => {
  assert.equal((await import("../lib/prisma")).prisma as unknown, fakePrisma);
  return { batch: await import("../lib/stock-price-batch"), exporter: await import("../lib/stock-price-export"), route: await import("../lib/stock-price-route") };
};

const file = (name: string, content: Uint8Array | string) => {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return { name, size: bytes.length, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer };
};
/** A workbook with a hand-written sheet (and optional extra parts). */
async function workbook(sheetData: string, extra: { name: string; data: Uint8Array }[] = []) {
  const draft = buildXlsxWorkbook({ sheetName: "S", columns: [{ header: "x", width: 10 }], rows: [] });
  const names = ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml"];
  const parts = await Promise.all(names.map(async (name) => ({ name, data: new TextEncoder().encode((await unzipEntry(draft.slice().buffer as ArrayBuffer, name))!) })));
  return zipStore([...parts, { name: "xl/worksheets/sheet1.xml", data: new TextEncoder().encode(`<worksheet><sheetData>${sheetData}</sheetData></worksheet>`) }, ...extra]);
}
const text = (ref: string, value: string) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
const rowsOf = (table: StockPriceTable) => stockPriceRows(table, table.mapping);

// ---- Texts -----------------------------------------------------------------------------------------------------------

test("texts: exactly the owner-approved list (a changed word changes this hash and needs a new approval)", () => {
  const flat = (value: unknown): string[] => typeof value === "string" ? [value] : typeof value === "function" ? [String((value as (...args: string[]) => string)("{1}", "{2}"))] : Object.values(value as object).flatMap(flat);
  const approved = [...flat(T), ...flat(STOCK_PRICE_REASONS)];
  for (const line of [
    "Stok və qiymət yenilə", "Boş xana heç nəyi dəyişmir. Stok üçün 0 yazsanız, məhsul stokda olmayacaq.", "Endirimi silmək üçün endirim xanasına 0 yazın.",
    "Dəyişiklikləri tətbiq et ({1})", "{1} sətir dəyişəcək. Davam edilsin?", "Hazırdır. Dəyişdi: {1}. Toxunulmadı: {2}.", "Son yeniləməni geri qaytar", "Faylla yeniləndi (№ {1})",
    "Yoxlamadan sonra bu məhsul dəyişib (məsələn, satılıb). Ona toxunulmadı.", "Yeniləmədən sonra bu məhsul dəyişib. Ona toxunulmadı.",
    "Bu faylla dəyişən qiymət və stok əvvəlki halına qayıdacaq. Onlar sonradan yenə dəyişibsə, toxunulmayacaq. Davam edilsin?",
  ]) assert.ok(approved.includes(line), line);
  assert.equal(createHash("sha256").update(approved.join("\n")).digest("hex").slice(0, 16), "09c4c867b2883268");
  for (const line of approved) { assert.ok(line.trim(), "no empty text"); assert.doesNotMatch(line, /undefined|\[object/); }
  assert.deepEqual([...T.headers], ["Məhsul kodu", "Məhsulun adı", "Ölçü / rəng", "Qiymət (AZN)", "Endirimli qiymət (AZN)", "Anbar qalığı", "BAGATI ID (dəyişməyin)"]);
  assert.ok(T.ownFile.includes("15 000") && T.tooManyRows.includes("15 000") && STOCK_PRICE_MAX_ROWS === 15_000 && STOCK_PRICE_MAX_FILE_BYTES === 10 * 1024 * 1024);
});

test("texts: the reused ones are word for word in their source; audit codes have the approved labels; unknown reason = empty", () => {
  const route = read("app/api/vendor/[storeId]/[section]/route.ts"), wizard = read("components/vendor-import.tsx");
  assert.ok(wizard.includes(STOCK_PRICE_EXISTING_TEXT.fileTooBig) && wizard.includes(STOCK_PRICE_EXISTING_TEXT.failed));
  assert.ok(route.includes(STOCK_PRICE_EXISTING_TEXT.stockReserved) && read("lib/product-import.ts").includes(STOCK_PRICE_EXISTING_TEXT.discountNotLower) && read("lib/stock-quantity.ts").includes(STOCK_PRICE_EXISTING_TEXT.stockRange));
  assert.equal(auditActionLabel(STOCK_PRICE_AUDIT.applied), T.auditApplied);
  assert.equal(auditActionLabel(STOCK_PRICE_AUDIT.undone), T.auditUndone);
  assert.equal(stockPriceReasonText("EXCEL_DATE:12.05.2026").startsWith("Excel bu rəqəmi tarixə çevirib (12.05.2026)."), true);
  assert.equal(stockPriceReasonText("SOMETHING"), ""); assert.equal(stockPriceReasonText(null), "");
  for (const code of Object.keys(STOCK_PRICE_REASONS)) assert.ok(code.length <= 40);
});

// ---- Columns ---------------------------------------------------------------------------------------------------------

test("columns: Azerbaijani, Russian and English headers; lost letters; purchase price, percent and warning level never guessed", () => {
  const guess = (...headers: string[]) => { const m = guessStockPriceMapping(headers); return Object.fromEntries(Object.entries(m).filter(([, i]) => i !== null).map(([field, i]) => [field, headers[i!]])); };
  assert.deepEqual(guess("Barkod", "Malın adı", "Satış qiyməti", "Qalıq"), { code: "Barkod", price: "Satış qiyməti", stock: "Qalıq" });
  assert.deepEqual(guess("Артикул", "Наименование", "Цена", "Цена со скидкой", "Остаток"), { code: "Артикул", price: "Цена", discount: "Цена со скидкой", stock: "Остаток" });
  assert.deepEqual(guess("SKU", "Name", "Sale price", "Price", "Qty"), { code: "SKU", discount: "Sale price", price: "Price", stock: "Qty" });
  assert.deepEqual(guess("Kod", "Qiym?t (AZN)", "Anbar qal?g?"), { code: "Kod", price: "Qiym?t (AZN)", stock: "Anbar qal?g?" });
  assert.deepEqual(guess("Kod", "Alış qiyməti", "Endirim %", "Minimum stok"), { code: "Kod" });
  assert.deepEqual(guess("Kod", "Закупочная цена", "Цена продажи"), { code: "Kod", price: "Цена продажи" });
  assert.equal(foldHeader("  QİYMƏT  (AZN) "), "qiymet (azn)");
});

test("columns: A19 without a code, A20 without a value, the same column twice", () => {
  const none = { id: null, code: null, price: null, discount: null, stock: null };
  assert.equal(mappingProblem({ ...none, price: 1 }), T.noCodeColumn);
  assert.equal(mappingProblem({ ...none, code: 0 }), T.noValueColumn);
  assert.equal(mappingProblem({ ...none, id: 0, stock: 1 }), null);
  assert.equal(duplicateColumn({ ...none, code: 2, price: 2 }), 2);
  assert.equal(duplicateColumn({ ...none, code: 0, price: 2 }), null);
});

// ---- Files -----------------------------------------------------------------------------------------------------------

test("csv: title rows, semicolon/comma/tab, sep= line, quotes, row numbers as in Excel, empty rows left out", async () => {
  const table = await readStockPriceFile(file("a.csv", "﻿Qiymət siyahısı\r\n\r\nKod;Qiymət;Qalıq\r\nA-1;12,50;5\r\n;;\r\n\"B;2\";\"1 250,00\";\r\n"));
  assert.equal(table.exact, false);
  assert.deepEqual(rowsOf(table), [{ n: 4, code: "A-1", price: "12,50", stock: "5" }, { n: 6, code: "B;2", price: "1 250,00" }]);
  assert.deepEqual(rowsOf(await readStockPriceFile(file("a.csv", "sku,price\nA,10.5"))), [{ n: 2, code: "A", price: "10.5" }]);
  assert.deepEqual(rowsOf(await readStockPriceFile(file("a.tsv", "sku\tqty\nA\t3"))), [{ n: 2, code: "A", stock: "3" }]);
  assert.deepEqual(rowsOf(await readStockPriceFile(file("a.csv", "sep=;\nkod;say\nA;3"))).map(({ code, stock }) => [code, stock]), [["A", "3"]]);
});

test("csv: ANSI files (Windows-1254, Windows-1251) and Excel's Unicode text are read", async () => {
  // "Kod;Qiym?t;Anbar qalığı" as Excel writes it in Windows-1254: ı = 0xFD, ğ = 0xF0.
  const turkish = Uint8Array.from([..."Kod;Qiym?t;Anbar qal"].map((c) => c.charCodeAt(0)).concat([0xfd, 0xf0, 0xfd], [..."\r\nA1;5,5;7\r\n"].map((c) => c.charCodeAt(0))));
  assert.deepEqual(rowsOf(await readStockPriceFile(file("a.csv", turkish))), [{ n: 2, code: "A1", price: "5,5", stock: "7" }]);
  const cyrillic = (value: string) => [...value].map((c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : c.charCodeAt(0) - 0x410 + 0xc0));
  assert.deepEqual(rowsOf(await readStockPriceFile(file("a.csv", Uint8Array.from(cyrillic("Код;Цена;Остаток\r\nA1;5;7\r\n"))))), [{ n: 2, code: "A1", price: "5", stock: "7" }]);
  const utf16 = new Uint8Array(2 + 2 * 15); utf16.set([0xff, 0xfe]);
  [..."kod\tqiymət\nA1\t5"].forEach((c, i) => { utf16[2 + i * 2] = c.charCodeAt(0) & 255; utf16[3 + i * 2] = c.charCodeAt(0) >> 8; });
  assert.deepEqual(readStockPriceCsv(utf16), [["kod", "qiymət"], ["A1", "5"]]);
});

test("xlsx: numbers, long numeric codes, the number Excel saved for a formula; a formula without one becomes FORMULA", async () => {
  const bytes = await workbook(`<row r="1">${text("A1", "Barkod")}${text("B1", "Qiymət")}${text("C1", "Stok")}</row>`
    + `<row r="2"><c r="A2"><v>4.760123456789E12</v></c><c r="B2"><f>D2*1.1</f><v>13.750000000000002</v></c><c r="C2"><v>4</v></c></row>`
    + `<row r="3">${text("A3", "X")}<c r="B3"><f>D3*1.1</f></c><c r="C3" t="str"><f>""</f><v></v></c></row>`);
  const rows = rowsOf(await readStockPriceFile(file("a.xlsx", bytes)));
  assert.deepEqual(rows, [{ n: 2, code: "4760123456789", price: "13.750000000000002", stock: "4", num: ["price", "stock"] }, { n: 3, code: "X", price: FORMULA_CELL, stock: FORMULA_CELL }]);
  const [first, second] = rows.map(parseRowValues);
  assert.ok(!isRefusal(first) && first.price!.eq("13.75") && first.stock === 4);
  assert.deepEqual(second, { reason: "FORMULA" });
});

test("xlsx: macros refused whatever the name is; .xls, other types, too many rows and empty files refused with the approved texts", async () => {
  const sheet = `<row r="1">${text("A1", "Kod")}${text("B1", "Stok")}</row><row r="2">${text("A2", "A")}${text("B2", "1")}</row>`;
  const macro = await workbook(sheet, [{ name: "xl/vbaProject.bin", data: new Uint8Array([1, 2, 3]) }]);
  const fails = (name: string, content: Uint8Array | string, message: string) => assert.rejects(readStockPriceFile(file(name, content)), (error: Error) => error.message === message, name);
  await fails("a.xlsx", macro, T.macroFile);
  await fails("a.csv", macro, T.macroFile);
  await fails("a.xlsm", await workbook(sheet), T.macroFile);
  await fails("a.pdf", "x", T.wrongType);
  await fails("a.xlsx", "Kod;Stok\nA;1", T.wrongType);
  await fails("a.xls", "x", "Köhnə Excel (.xls) faylı oxunmur. Faylı Excel-də “.xlsx” formatında saxlayın.");
  await fails("a.csv", "Kod;Stok\n", T.noRows);
  await fails("a.csv", "", T.noRows);
  await fails("a.csv", `Kod;Stok\n${"A;1\n".repeat(STOCK_PRICE_MAX_ROWS + 1)}`, T.tooManyRows);
  await assert.rejects(readStockPriceFile({ name: "a.csv", size: STOCK_PRICE_MAX_FILE_BYTES + 1, arrayBuffer: async () => { throw new Error("read"); } }), { message: STOCK_PRICE_EXISTING_TEXT.fileTooBig });
  assert.equal((await readStockPriceFile(file("a.csv", `Kod;Stok\n${"A;1\n".repeat(STOCK_PRICE_MAX_ROWS)}`))).rows.length, STOCK_PRICE_MAX_ROWS);
});

test("a file without a usable header still opens, so the seller can choose the columns", () => {
  const table = stockPriceTable([["Nə", "Neçə", ""], ["A", "5", "x"]]);
  assert.deepEqual(table.columns, ["Nə", "Neçə", "C"]);
  assert.equal(mappingProblem(table.mapping), T.noCodeColumn);
  assert.deepEqual(stockPriceRows(table, { ...table.mapping, code: 0, stock: 1 }), [{ n: 2, code: "A", stock: "5" }]);
});

// ---- Export ----------------------------------------------------------------------------------------------------------

const exported = [
  { code: "0012", name: "Köynək; \"yay\"", options: "Rəng: Qara · Ölçü: M", price: "42.90", discount: "35.00", quantity: 7, id: "v1" },
  { code: "=1+1", name: "@SUM(A1)", options: "", price: "5.00", discount: null, quantity: 0, id: "p1" },
];

test("export: our own file comes back exactly, without a column check and without any change (xlsx and csv)", async () => {
  const { exporter } = await server();
  const xlsx = await exporter.buildStockPriceXlsx(exported);
  const fromXlsx = await readStockPriceFile(file("a.xlsx", xlsx!));
  assert.equal(fromXlsx.exact, true);
  assert.deepEqual(rowsOf(fromXlsx), [
    { n: 2, id: "v1", code: "0012", price: "42.9", discount: "35", stock: "7", num: ["price", "discount", "stock"] },
    { n: 3, id: "p1", code: "=1+1", price: "5", stock: "0", num: ["price", "stock"] },
  ]);
  const csv = exporter.buildStockPriceCsv(exported);
  assert.ok(csv.startsWith("﻿Məhsul kodu;"));
  assert.ok(csv.includes("'=1+1;'@SUM(A1);"), "a text can never start a formula in Excel");
  const fromCsv = await readStockPriceFile(file("a.csv", csv));
  assert.equal(fromCsv.exact, true);
  assert.deepEqual(rowsOf(fromCsv), [
    { n: 2, id: "v1", code: "0012", price: "42,90", discount: "35,00", stock: "7" },
    { n: 3, id: "p1", code: "=1+1", price: "5,00", stock: "0" },
  ]);
});

test("export: prices are numbers in Text-formatted cells, the code stays text; a full store fits; above the limit = null (A25)", async () => {
  const { exporter } = await server();
  const sheet = (await unzipEntry((await exporter.buildStockPriceXlsx(exported))!.slice().buffer as ArrayBuffer, "xl/worksheets/sheet1.xml"))!;
  assert.ok(sheet.includes('<c r="D2" s="2"><v>42.9</v></c>') && sheet.includes('<c r="F3" s="2"><v>0</v></c>'));
  assert.ok(sheet.includes('<c r="A2" t="inlineStr" s="2"><is><t xml:space="preserve">0012</t></is></c>'));
  const many = (length: number) => Array.from({ length }, (_, i) => ({ ...exported[0], name: "Qadın üçün uzunqollu pambıq köynək, yay kolleksiyası", code: `KOD-${i}`, id: `cmf${String(i).padStart(22, "0")}` }));
  const full = await exporter.buildStockPriceXlsx(many(13_000));
  assert.ok(full, "3 000 products with 10 000 sizes");
  assert.equal((await readStockPriceFile(file("a.xlsx", full!))).rows.length, 13_000);
  assert.equal(await exporter.buildStockPriceXlsx(many(STOCK_PRICE_MAX_ROWS + 1)), null);
});

test("export: one row per number buyers see; archived products and switched-off sizes are not asked for; the buyer's price pair", async () => {
  const { exporter } = await server();
  let where: unknown;
  const rows = await exporter.loadStockPriceExport({ product: { findMany: async (args: { where: unknown; select: { variants: { where: unknown } } }) => {
    where = [args.where, args.select.variants.where];
    return [
      { id: "p1", sku: "P1", name: "Sadə", price: dec(10), discountPrice: null, inventory: [{ quantity: 3 }], variants: [] },
      { id: "p2", sku: "P2", name: "Köynək", price: dec(40), discountPrice: dec(35), inventory: [{ quantity: 99 }], variants: [
        { id: "v1", sku: null, name: "M", options: { "Ölçü": "M" }, price: null, discountPrice: null, inventory: [{ quantity: 4 }] },
        { id: "v2", sku: "P2-L", name: "L", options: {}, price: dec(50), discountPrice: null, inventory: [{ quantity: 5 }] },
      ] },
    ];
  } } } as never, "s1");
  assert.deepEqual(where, [{ storeId: "s1", status: { not: "ARCHIVED" } }, { isActive: true }]);
  assert.deepEqual(rows.map((row) => [row.id, row.code, row.options, row.price, row.discount, row.quantity]), [
    ["p1", "P1", "", "10.00", null, 3], ["v1", "P2", "Ölçü: M", "40.00", "35.00", 4], ["v2", "P2-L", "L", "50.00", null, 5],
  ]);
});

// ---- Cells -----------------------------------------------------------------------------------------------------------

test("cells: empty keeps, 0 stock is zero, 0 or - removes the discount, refused formats with their reason", () => {
  const values = (row: Partial<StockPriceFileRow>) => parseRowValues(row) as Record<string, unknown>;
  assert.deepEqual(values({}), {});
  assert.deepEqual(values({ stock: "0" }), { stock: 0 });
  assert.deepEqual(values({ stock: "1 000" }), { stock: 1000 });
  for (const discount of ["0", "0,00", "-", "–"]) assert.deepEqual(values({ discount }), { discount: null }, discount);
  for (const [raw, wanted] of [["12,5", "12.5"], ["1.250,50 ₼", "1250.5"], ["1 250", "1250"], ["12.50 AZN", "12.5"]]) assert.ok((values({ price: raw }).price as Prisma.Decimal).eq(wanted), raw);
  assert.ok((values({ price: "17.991", num: ["price"] }).price as Prisma.Decimal).eq("17.99"), "a number cell is rounded to 2 decimals");
  for (const [row, reason] of [
    [{ price: "0" }, "PRICE_FORMAT"], [{ price: "-5" }, "PRICE_FORMAT"], [{ price: "-5", num: ["price"] }, "PRICE_FORMAT"], [{ price: "1.250" }, "PRICE_FORMAT"], [{ price: "on manat" }, "PRICE_FORMAT"], [{ price: "99999999999" }, "PRICE_FORMAT"],
    [{ stock: "-1" }, "STOCK_FORMAT"], [{ stock: "2,5" }, "STOCK_FORMAT"], [{ stock: "2.5", num: ["stock"] }, "STOCK_FORMAT"], [{ stock: "1000001" }, "STOCK_RANGE"], [{ stock: "çox" }, "STOCK_FORMAT"],
    [{ price: "12.05.2026" }, "EXCEL_DATE:12.05.2026"], [{ price: "=2+2" }, "FORMULA"], [{ discount: "#REF!" }, "PRICE_FORMAT"], [{ merged: ["price"] }, "MERGED"],
  ] as [Partial<StockPriceFileRow>, string][]) assert.deepEqual(values(row), { reason }, JSON.stringify(row));
});

// ---- Rows ------------------------------------------------------------------------------------------------------------

const simple = (over: Partial<ProductState> = {}): ProductState => ({ id: "p", status: "ACTIVE", price: dec(40), discountPrice: dec(35), variants: [], inventory: [{ id: "i", variantId: null, quantity: 5, reserved: 0 }], ...over });
const variant = (id: string, price: number | null = null, discountPrice: number | null = null, isActive = true) => ({ id, isActive, price: price === null ? null : dec(price), discountPrice: discountPrice === null ? null : dec(discountPrice) });
const sized = (...variants: ReturnType<typeof variant>[]) => simple({ variants, inventory: variants.map((row) => ({ id: `i-${row.id}`, variantId: row.id, quantity: 5, reserved: 0 })) });

test("rows: changed, unchanged and every refusal", () => {
  const status = (values: Parameters<typeof decideRow>[0], product: ProductState, id: string | null = null) => { const row = decideRow(values, product, id); return row.reason ?? row.status; };
  assert.equal(status({ stock: 5, price: dec(40), discount: dec(35) }, simple()), "UNCHANGED");
  assert.equal(status({ stock: 4 }, simple()), "CHANGE");
  assert.equal(status({ discount: null }, simple()), "CHANGE");
  assert.equal(status({ stock: 1 }, simple({ status: "ARCHIVED" })), "ARCHIVED");
  assert.equal(status({ stock: 1 }, simple({ status: "DRAFT" })), "CHANGE", "drafts may be updated");
  assert.equal(status({ price: dec(35) }, simple()), "DISCOUNT_NOT_LOWER", "the kept discount counts too");
  assert.equal(status({ price: dec(30), stock: 1 }, simple()), "DISCOUNT_NOT_LOWER", "all or nothing");
  assert.equal(status({ stock: 1 }, sized(variant("a"))), "HAS_VARIANTS");
  assert.equal(status({ price: dec(50) }, sized(variant("a"))), "CHANGE");
  assert.equal(status({ price: dec(36) }, { ...sized(variant("a", null, 38)), discountPrice: null }), "VARIANT_DISCOUNT");
  assert.equal(status({ stock: 1 }, sized(variant("a", null, null, false)), "a"), "VARIANT_OFF");
  assert.equal(status({ stock: 1 }, sized(variant("a", null, null, false))), "NOT_FOUND", "no stock row of its own: nothing is created");
  assert.equal(status({ stock: 1 }, simple({ inventory: [{ id: "i", variantId: null, quantity: 5, reserved: 2 }] })), "STOCK_RESERVED");
  assert.equal(status({ reason: "FORMULA" }, simple()), "FORMULA");
  const kept = decideRow({ stock: 9 }, simple(), null);
  assert.equal(kept.newPrice, null, "a row without price cells says nothing about the price");
});

test("a size without its own price: the buyer gets exactly the typed pair, although its own price switches the product's discount off", () => {
  const product = sized(variant("a"), variant("b"));
  const row = decideRow({ price: dec(45) }, product, "a");
  assert.ok(row.newPrice!.eq(45) && row.newDiscountPrice!.eq(35), "the product's discount stays visible in the preview and is kept");
  const own = variantPriceWrite(product, variant("a"), { price: dec(45), discountPrice: dec(35) })!;
  assert.ok(own.price!.eq(45) && own.discountPrice!.eq(35));
  assert.equal(variantPriceWrite(product, variant("a"), { price: dec(40), discountPrice: dec(35) }), null);
  const onlyDiscount = variantPriceWrite(product, variant("a"), { price: dec(40), discountPrice: dec(30) })!;
  assert.equal(onlyDiscount.price, null, "it keeps following the product's price");
  const removed = variantPriceWrite(product, variant("a"), { price: dec(40), discountPrice: null })!;
  assert.ok(removed.price!.eq(40) && removed.discountPrice === null, "only an own price hides the product's discount");
});

/** Runs the rows through decide + scope like the server does; returns the saved rows. */
type Saved = SavedRow & { id: string };
function preview(product: ProductState, rows: [string | null, Parameters<typeof decideRow>[0]][]): Saved[] {
  const decided = rows.map(([variantId, values]) => ({ id: variantId ?? "product", variantId, priceScope: null as string | null, ...decideRow(values, product, variantId) }));
  const priced = decided.filter((row) => row.variantId && row.newPrice !== null && row.status !== "REFUSED");
  if (priced.some(pairChanged) && variantPriceScope(product, priced) === "PRODUCT") for (const row of priced) row.priceScope = "PRODUCT";
  return decided.filter((row) => row.status === "CHANGE");
}
function write(product: ProductState, plan: ProductPlan<Saved>): ProductState {
  for (const stock of plan.stock) assert.equal(product.inventory.find((row) => row.id === stock.inventoryId)!.quantity, stock.from);
  return {
    ...product, ...(plan.product ?? {}),
    variants: product.variants.map((row) => ({ ...row, ...(plan.variants.find((item) => item.id === row.id) ?? {}) })),
    inventory: product.inventory.map((row) => ({ ...row, quantity: plan.stock.find((item) => item.inventoryId === row.id)?.to ?? row.quantity })),
  };
}
const snapshot = (product: ProductState) => JSON.stringify([product.price, product.discountPrice, product.variants.map((row) => [row.price, row.discountPrice]), product.inventory.map((row) => row.quantity)]);

test("all sizes moved to one new price: the PRODUCT's price moves (cards and sorting follow), sizes keep following it; undo restores both", () => {
  const before = sized(variant("a"), variant("b", 40, 35), variant("off", null, null, false));
  const rows = preview(before, [["a", { price: dec(45) }], ["b", { price: dec(45) }]]);
  assert.deepEqual(rows.map((row) => row.priceScope), ["PRODUCT", "PRODUCT"]);
  const plan = planApply(before, rows);
  assert.ok(plan.product!.price.eq(45) && plan.product!.discountPrice!.eq(35));
  assert.deepEqual(plan.variants.map((row) => row.id), ["b"], "a has no own price and needs none");
  const after = write(before, plan);
  assert.equal(snapshot(write(after, planUndo(after, rows))), snapshot(before));
  // One size missing, or another price: only the named sizes change.
  assert.deepEqual(preview(before, [["a", { price: dec(45) }]]).map((row) => row.priceScope), [null]);
  assert.deepEqual(preview(before, [["a", { price: dec(45) }], ["b", { price: dec(46) }]]).map((row) => row.priceScope), [null, null]);
});

test("changed in between: a sale, a price edit, an archive, a switched-off size: the row is skipped, nothing is written for it", () => {
  const before = simple();
  const rows = preview(before, [[null, { stock: 9, price: dec(50) }]]);
  const skipped = (product: ProductState | null) => { const plan = planApply(product, rows); assert.equal(plan.applied.length, 0); assert.equal(plan.stock.length + plan.variants.length, 0); assert.equal(plan.product, null); };
  skipped({ ...before, inventory: [{ ...before.inventory[0], quantity: 4 }] });
  skipped({ ...before, price: dec(41) });
  skipped({ ...before, discountPrice: null });
  skipped({ ...before, status: "ARCHIVED" });
  skipped(null);
  assert.equal(planApply(before, rows).applied.length, 1);
  const two = sized(variant("a"), variant("b"));
  const off = { ...two, variants: [two.variants[0], { ...two.variants[1], isActive: false }] };
  assert.deepEqual(planApply(off, preview(two, [["a", { stock: 1 }], ["b", { stock: 1 }]])).skipped.map((row) => row.variantId), ["b"]);
});

// SMALL-FOLLOWUPS-1: a row is compared only on what it changes itself.
const stockNow = (product: ProductState, quantity: number): ProductState => ({ ...product, inventory: product.inventory.map((row) => ({ ...row, quantity })) });

test("a price-only row ignores sales and never writes the stock; its own price and discount are still compared", () => {
  const before = simple();
  // The same stock number typed again is no stock change.
  for (const values of [{ price: dec(50) }, { price: dec(50), stock: 5 }]) {
    const rows = preview(before, [[null, values]]), sold = stockNow(before, 2);
    const plan = planApply(sold, rows);
    assert.deepEqual([plan.applied.length, plan.stock], [1, []]);
    const after = write(sold, plan);
    assert.ok(after.price.eq(50) && after.inventory[0].quantity === 2);
    for (const other of [{ price: dec(41) }, { discountPrice: null }]) assert.equal(planApply({ ...sold, ...other }, rows).skipped.length, 1, "the price or the discount was edited");
    const soldAgain = stockNow(after, 0);
    const undo = planUndo(soldAgain, rows);
    assert.deepEqual([undo.applied.length, undo.stock], [1, []]);
    assert.equal(snapshot(write(soldAgain, undo)), snapshot(stockNow(before, 0)), "the old price is back, the sales stay");
    for (const other of [{ price: dec(51) }, { discountPrice: null }]) assert.equal(planUndo({ ...soldAgain, ...other }, rows).skipped.length, 1, "the new price was edited");
  }
});

test("a stock-only row ignores a price edit and keeps it; a sale since the preview (or the update) still skips it", () => {
  for (const [before, id] of [[simple(), null], [sized(variant("a"), variant("b")), "a"]] as const) {
    const rows = preview(before, [[id, { stock: 9 }]]), edited = { ...before, price: dec(44), discountPrice: null };
    assert.equal(planApply(stockNow(before, 4), rows).skipped.length, 1, "sold after the preview");
    const plan = planApply(edited, rows);
    assert.deepEqual([plan.applied.length, plan.product, plan.variants], [1, null, []]);
    const after = write(edited, plan);
    assert.ok(after.price.eq(44));
    assert.equal(planUndo(stockNow(after, 8), rows).skipped.length, 1, "sold after the update");
    const repriced = { ...after, price: dec(60) };
    assert.equal(snapshot(write(repriced, planUndo(repriced, rows))), snapshot({ ...before, price: dec(60), discountPrice: null }));
  }
});

test("a row that changes both compares both, in the apply and in the undo", () => {
  const before = simple(), rows = preview(before, [[null, { stock: 9, price: dec(50) }]]);
  const after = write(before, planApply(before, rows));
  for (const other of [stockNow(after, 8), { ...after, price: dec(51) }]) {
    const undo = planUndo(other, rows);
    assert.deepEqual([undo.applied.length, undo.stock.length, undo.product], [0, 0, null]);
  }
});

test("a whole-product price of price-only rows survives sales of its sizes, in the apply and in the undo", () => {
  const before = sized(variant("a"), variant("b"));
  const rows = preview(before, [["a", { price: dec(45) }], ["b", { price: dec(45) }]]);
  assert.deepEqual(rows.map((row) => row.priceScope), ["PRODUCT", "PRODUCT"]);
  const sold = stockNow(before, 1), after = write(sold, planApply(sold, rows));
  assert.ok(after.price.eq(45) && after.inventory.every((row) => row.quantity === 1));
  const soldOut = stockNow(after, 0);
  assert.equal(snapshot(write(soldOut, planUndo(soldOut, rows))), snapshot(stockNow(before, 0)));
});

test("1 000 random products with sales before the apply and before the undo: price-only rows always go through, a sold stock is never written", () => {
  let seed = 11;
  const random = (max: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * max); };
  const sell = (product: ProductState): ProductState => ({ ...product, inventory: product.inventory.map((row) => ({ ...row, quantity: Math.max(0, row.quantity - random(2)) })) });
  const quantityOf = (product: ProductState, row: SavedRow) => product.inventory.find((item) => item.variantId === row.variantId)!.quantity;
  const changesStock = (row: SavedRow) => row.newQuantity !== null && row.newQuantity !== row.oldQuantity;
  let priceOnly = 0, refused = 0;
  for (let round = 0; round < 1000; round++) {
    const ids = [["a"], ["a", "b"], []][random(3)];
    const made = ids.length ? sized(...ids.map((id) => variant(id))) : simple();
    const before = { ...made, inventory: made.inventory.map((row) => ({ ...row, quantity: 1 + random(6) })) };
    // Every row its own price: the rows are judged one by one (no whole-product price).
    const rows = preview(before, (ids.length ? ids : [null]).map((id, at) => [id, { ...(random(3) ? { price: dec(50 + at) } : {}), ...(random(2) ? { stock: 7 + random(3) } : {}) }]));
    for (const row of rows) row.priceScope = null;
    const start = sell(before), plan = planApply(start, rows), after = write(start, plan); // write() checks that every stock write starts from today's number
    for (const row of rows) {
      const sold = changesStock(row) && quantityOf(start, row) !== row.oldQuantity;
      assert.equal(plan.skipped.includes(row), sold, `round ${round}`);
      assert.equal(quantityOf(after, row), sold || !changesStock(row) ? quantityOf(start, row) : row.newQuantity, `round ${round}`);
      if (!changesStock(row)) priceOnly++;
      if (sold) refused++;
    }
    const later = sell(after), undo = planUndo(later, plan.applied), end = write(later, undo);
    for (const row of plan.applied) {
      const sold = changesStock(row) && quantityOf(later, row) !== row.newQuantity;
      assert.equal(undo.skipped.includes(row), sold, `round ${round}`);
      assert.equal(quantityOf(end, row), sold || !changesStock(row) ? quantityOf(later, row) : row.oldQuantity, `round ${round}`);
    }
  }
  assert.ok(priceOnly > 200 && refused > 200, `${priceOnly} price-only rows, ${refused} rows stopped by a sale`);
});

test("a whole-product price is applied for all its sizes or for none", () => {
  const before = sized(variant("a"), variant("b"));
  const rows = preview(before, [["a", { price: dec(45) }], ["b", { price: dec(45), stock: 1 }]]);
  const sold = { ...before, inventory: before.inventory.map((row) => (row.variantId === "b" ? { ...row, quantity: 4 } : row)) };
  assert.equal(planApply(sold, rows).skipped.length, 2);
  const added = { ...before, variants: [...before.variants, variant("c")] };
  assert.equal(planApply(added, rows).skipped.length, 2, "a size added after the preview");
});

test("undo: what changed since is left alone, the rest goes back", () => {
  const before = sized(variant("a"), variant("b"));
  const rows = preview(before, [["a", { stock: 10 }], ["b", { stock: 20, price: dec(60) }]]);
  const after = write(before, planApply(before, rows));
  const sold = { ...after, inventory: after.inventory.map((row) => (row.variantId === "a" ? { ...row, quantity: 9 } : row)) };
  const plan = planUndo(sold, rows);
  assert.deepEqual([plan.applied.map((row) => row.variantId), plan.skipped.map((row) => row.variantId)], [["b"], ["a"]]);
  const undone = write(sold, plan);
  assert.equal(undone.inventory[0].quantity, 9, "the sale is never overwritten");
  assert.equal(undone.variants[1].price, null);
  // The product's price was edited since: "b" cannot simply go back to following it; "a" changed only its stock.
  assert.deepEqual(planUndo({ ...after, price: dec(44) }, rows).skipped.map((row) => row.variantId), ["b"]);
});

test("1 500 random products: after the apply every buyer pair and stock is the previewed one, and the undo restores the exact state", () => {
  let seed = 7;
  const random = (max: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * max); };
  const pick = <Item,>(items: readonly Item[]) => items[random(items.length)];
  let scoped = 0, changed = 0;
  for (let round = 0; round < 1500; round++) {
    const price = pick([40, 50]), discount = pick([null, 30, 35]);
    const variants = Array.from({ length: random(4) }, (_, i) => { const own = pick([null, null, 40, 60]); return variant(`v${i}`, own, pick([null, null, 20]), random(5) > 0); });
    const before: ProductState = { id: "p", status: "ACTIVE", price: dec(price), discountPrice: discount === null ? null : dec(discount), variants, inventory: [{ id: "i", variantId: null, quantity: random(9), reserved: 0 }, ...variants.map((row) => ({ id: `i-${row.id}`, variantId: row.id, quantity: random(9), reserved: 0 }))] };
    const active = variants.filter((row) => row.isActive);
    const same = { price: dec(pick([44, 70])), discount: pick([undefined, null, dec(25)]) };
    const rows = preview(before, active.length
      ? active.filter(() => random(6) > 0).map((row) => [row.id, { ...(random(3) ? same : { price: dec(pick([44, 55])) }), ...(random(2) ? { stock: random(9) } : {}) }])
      : [[null, { ...same, stock: random(9) }]]);
    const plan = planApply(before, rows);
    assert.equal(plan.skipped.length, 0);
    const after = write(before, plan);
    for (const row of before.variants) {
      const saved = rows.find((item) => item.variantId === row.id);
      const now = buyerPair(after, after.variants.find((item) => item.id === row.id)!), was = buyerPair(before, row);
      const wanted = saved && saved.newPrice ? { price: saved.newPrice, discountPrice: saved.newDiscountPrice } : was;
      // A switched-off size may follow a whole-product price; nobody can buy it.
      if (row.isActive) assert.ok(now.price.eq(wanted.price) && sameMoney(now.discountPrice, wanted.discountPrice), `round ${round}: ${JSON.stringify({ before, rows, after })}`);
    }
    for (const row of rows) if (row.newQuantity !== null) assert.equal(after.inventory.find((item) => item.id === row.inventoryId)!.quantity, row.newQuantity);
    const undo = planUndo(after, rows);
    assert.equal(undo.skipped.length, 0, `round ${round}: ${JSON.stringify({ before, rows, after })}`);
    assert.equal(snapshot(write(after, undo)), snapshot(before), `round ${round}`);
    if (rows.some((row) => row.priceScope === "PRODUCT")) scoped++;
    if (rows.length) changed++;
  }
  assert.ok(scoped > 50 && changed > 800, `${scoped} whole-product prices, ${changed} products changed`);
});

// ---- Which product a row names ---------------------------------------------------------------------------------------

test("targets: only this store; ambiguous, missing and mismatching codes; a code Excel damaged does not matter next to the ID", async () => {
  const { batch } = await server();
  const seen: unknown[] = [];
  const codes: Record<string, { product?: string; variant?: [string, string] }> = { p1: { product: "P1" }, "v1-code": { variant: ["V1", "P1"] }, p2: { product: "P2" }, both: { product: "P2", variant: ["V1", "P1"] } };
  const db = {
    product: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => { seen.push(where); return ["P1", "P2"].filter((id) => where.id.in.includes(id)).map((id) => ({ id })); } },
    productVariant: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => { seen.push(where); return where.id.in.includes("V1") ? [{ id: "V1", productId: "P1" }] : []; } },
    $queryRaw: async (sql: Prisma.Sql) => {
      assert.ok(sql.values.includes("s1"), "every lookup names the store");
      const asked = sql.values.filter((value): value is string => typeof value === "string" && value in codes);
      return asked.flatMap((code) => sql.sql.includes('JOIN "ProductVariant"') ? (codes[code].variant ? [{ id: codes[code].variant![0], productId: codes[code].variant![1], incomingSku: code }] : []) : codes[code].product ? [{ id: codes[code].product, incomingSku: code }] : []);
    },
  };
  const rows = [{ code: "P1" }, { code: "V1-CODE" }, { code: "both" }, { code: "nope" }, {}, { id: "V1", code: "P1" }, { id: "V1", code: "v1-code" }, { id: "P2", code: "p1" }, { id: "P1", code: "12" }, { id: "other-store" }, { id: "bad id!" }];
  assert.deepEqual(await batch.resolveTargets(db as never, "s1", rows), [
    { productId: "P1", variantId: null }, { productId: "P1", variantId: "V1" }, { reason: "AMBIGUOUS" }, { reason: "NOT_FOUND" }, { reason: "NO_CODE" },
    { productId: "P1", variantId: "V1" }, { productId: "P1", variantId: "V1" }, { reason: "ID_MISMATCH" }, { productId: "P1", variantId: null }, { reason: "NOT_FOUND" }, { reason: "NOT_FOUND" },
  ]);
  assert.deepEqual(seen.map((where) => JSON.stringify(where).includes('"s1"')), [true, true]);
});

// ---- Access, limits, errors ------------------------------------------------------------------------------------------

const ROUTES = ["batches/[batchId]/route.ts", "batches/[batchId]/rows/route.ts", "batches/route.ts", "export/route.ts"].map((path) => `app/api/vendor/[storeId]/stock-price/${path}`);

test("every route goes through the one gate: own store, then the bulk-import right; the database always gets the checked store", () => {
  const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
  assert.deepEqual(walk("app/api/vendor/[storeId]/stock-price").sort(), ROUTES);
  for (const path of ROUTES) {
    const source = read(path);
    const handlers = source.match(/export async function (GET|POST|PATCH|PUT|DELETE)/g)!.length;
    assert.equal(source.match(/return runStockPriceRoute\(/g)?.length, handlers, path);
    assert.doesNotMatch(source, /prisma\.\w+\./, "no query outside the module");
  }
  const gate = read("lib/stock-price-route.ts");
  assert.ok(gate.indexOf("requireStoreAccess(storeId)") < gate.indexOf("assertFeature(") && gate.indexOf("assertFeature(") < gate.indexOf("work({ storeId: access.storeId"));
  assert.match(read("app/vendor/[storeId]/stock-price/page.tsx"), /requireVendorStorePage\(storeId\);\n  if \(!hasFeature\(await getStoreEntitlements\(access\.storeId, prisma\), "BULK_IMPORT"\)\) notFound\(\);/);
});

test("refusals: status, approved text, retry mark", async () => {
  const { batch, route } = await server();
  const { EntitlementError } = await import("../lib/subscription-entitlements");
  const { JsonBodyTooLargeError } = await import("../lib/json-body");
  const answer = async (error: unknown) => { const response = route.stockPriceErrorResponse(error); const body = await response.json() as { error: string; code?: string }; return [response.status, body.error, body.code]; };
  assert.deepEqual(await answer(new batch.StockPriceError("OPEN_BATCH")), [409, T.openBatch, "OPEN_BATCH"]);
  assert.deepEqual(await answer(new batch.StockPriceError("UNDO_TOO_LATE")), [409, T.undoTooLate, "UNDO_TOO_LATE"]);
  assert.deepEqual((await answer(new batch.StockPriceError("LIMIT"))).slice(0, 2), [429, "Çox sayda cəhd edildi. Bir müddət sonra yenidən yoxlayın."]);
  assert.deepEqual(await answer(Object.assign(new Error("x"), { code: "P2010", meta: { code: "55P03" } })), [503, "Əməliyyat alınmadı.", "BUSY"]);
  assert.equal((await answer(new JsonBodyTooLargeError()))[0], 413);
  assert.equal((await answer(new EntitlementError("SUBSCRIPTION_REQUIRED", null)))[0], 409);
  const log = console.error; const lines: string[] = []; console.error = (line: string) => { lines.push(line); };
  try { assert.deepEqual(await answer(new Error("secret detail")), [500, "Əməliyyat alınmadı.", undefined]); } finally { console.error = log; }
  assert.doesNotMatch(lines.join(), /secret detail/);
});

test("limits: 15 000 rows a file, 250 a request, 20 files and 60 000 rows an hour, undo 24 hours", async () => {
  const { batch } = await server();
  assert.deepEqual([batch.STOCK_PRICE_UPLOADS_PER_HOUR, batch.STOCK_PRICE_ROWS_PER_HOUR, batch.STOCK_PRICE_UNDO_MS, batch.STOCK_PRICE_STEP_ROWS], [20, 60_000, 86_400_000, 100]);
  const now = new Date("2026-12-14T10:00:00Z");
  const create = (count: number, sum: number, totalRows: number) => batch.createStockPriceBatch({ stockPriceBatch: { aggregate: async () => ({ _count: count, _sum: { totalRows: sum } }), deleteMany: async () => { throw new Error("allowed"); } } } as never, { storeId: "s", actorUserId: "u", sourceName: "a.csv", totalRows, now });
  await assert.rejects(create(20, 0, 1), { message: "LIMIT" });
  await assert.rejects(create(3, 45_001, 15_000), { message: "LIMIT" });
  await assert.rejects(create(3, 45_000, 15_000), { message: "allowed" });
  await assert.rejects(create(0, 0, 15_001), { message: "INVALID" });
});

// ---- Menu, page ------------------------------------------------------------------------------------------------------

test("menu: the new entry only when the layout says so (an approved store with the right); page renders start, preview and no-product states", async () => {
  const { VendorNavigation } = await import("../components/vendor-navigation");
  const paths = (props: object) => [...renderToStaticMarkup(createElement(PathnameContext.Provider, { value: "/vendor/s1" }, createElement(VendorNavigation, { storeId: "s1", canUseBulkImport: true, ...props }))).matchAll(/href="\/vendor\/s1\/?([^"]*)"/g)].map(([, path]) => path);
  const without = paths({}), shown = paths({ canUseStockPrice: true });
  assert.ok(!without.includes("stock-price"));
  assert.deepEqual(shown.filter((path) => path !== "stock-price"), without);
  assert.match(read("app/vendor/[storeId]/layout.tsx"), /canUseStockPrice=\{hasFeature\(entitlement, "BULK_IMPORT"\)\} /, "no \"awaiting approval\" exception: before approval it is not shown");

  const { VendorStockPrice } = await import("../components/vendor-stock-price");
  const page = (initial: object, hasProducts = true) => renderToStaticMarkup(createElement(VendorStockPrice, { storeId: "s1", hasProducts, initial: { open: null, undo: null, recent: [], ...initial } as never }));
  const start = page({});
  for (const line of [T.step1, T.downloadExcel, T.downloadCsv, T.emptyCell, T.removeDiscount, T.step3, T.chooseFile]) assert.ok(start.includes(line), line);
  assert.ok(!start.includes(T.historyTitle) && !start.includes(T.undo));
  assert.ok(page({}, false).includes(T.noProducts) && !page({}, false).includes(T.chooseFile));
  const open = { id: "b", state: "READY", sourceName: "a.xlsx", createdAt: "2026-12-14T10:00:00.000Z", appliedAt: null, changeRows: 12, unchangedRows: 3, notFoundRows: 1, refusedRows: 2, appliedRows: 0, skippedRows: 0, undoneRows: 0, undoSkippedRows: 0 };
  const preview = page({ open });
  for (const line of [T.previewTitle, T.nothingYet, T.apply(12), T.cancel, "Eyni qalır", "Problemlilər"]) assert.ok(preview.includes(line), line);
  assert.ok(!page({ open: { ...open, changeRows: 0 } }).includes("Dəyişiklikləri tətbiq et"), "nothing to apply: no button");
  assert.ok(page({ open: { ...open, state: "APPLYING" } }).includes(T.unfinished));
  const done = page({ undo: { id: "b", rows: 12, until: "2026-12-15T10:00:00.000Z" }, recent: [{ ...open, state: "APPLIED", appliedRows: 12 }] });
  assert.ok(done.includes(T.undo) && done.includes("15.12.2026, 14:00") && done.includes(T.historyTitle) && done.includes(T.states.applied));
});

test("page: the two writing buttons ask first; no text of its own in the component", () => {
  const source = read("components/vendor-stock-price.tsx");
  assert.match(source, /if \(await confirm\(\{ message: T\.applyConfirm\(batch\.changeRows\)[^\n]*run\("apply"/);
  assert.match(source, /if \(await confirm\(\{ message: T\.undoConfirm[^\n]*run\("undo"/);
  assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""), /[əƏıİşŞğĞçÇöÖüÜ]/, "every Azerbaijani word comes from lib/stock-price-text.ts");
});

// ---- Migration -------------------------------------------------------------------------------------------------------

const MIGRATION = "20261215120000_stock_price_batch";
test("migration: two new tables only, every statement repeatable, columns = Prisma models; one unfinished batch per store", () => {
  const sql = read(`prisma/migrations/${MIGRATION}/migration.sql`);
  const statements = sql.replace(/^--.*$/gm, "").split(";").map((part) => part.trim()).filter(Boolean);
  for (const statement of statements) assert.match(statement, /^(CREATE TABLE IF NOT EXISTS|CREATE (UNIQUE )?INDEX IF NOT EXISTS|ALTER TABLE "StockPriceBatch(Row)?" (DROP CONSTRAINT IF EXISTS|ADD CONSTRAINT))/);
  assert.doesNotMatch(statements.join(";"), /DROP TABLE|DELETE FROM|UPDATE "|ALTER TABLE "(?!StockPriceBatch)/);
  assert.match(sql, /"StockPriceBatch_storeId_open_key" ON "StockPriceBatch"\("storeId"\)\s+WHERE "state" IN \('PREPARING', 'READY', 'APPLYING', 'UNDOING'\)/);
  const schema = read("prisma/schema.prisma");
  for (const model of ["StockPriceBatch", "StockPriceBatchRow"]) {
    const columns = [...sql.split(`"${model}" (`)[1].split("CONSTRAINT")[0].matchAll(/^\s+"(\w+)"/gm)].map(([, name]) => name);
    const fields = Prisma.dmmf.datamodel.models.find((item) => item.name === model)!.fields.filter((field) => field.kind !== "object").map((field) => field.name);
    assert.deepEqual(columns, fields, model);
    assert.ok(schema.includes(`model ${model} {`));
  }
});

test("the owner's SQL file holds exactly this migration and its checksum (skipped where release-output is not present)", (t) => {
  const path = "release-output/stock-price-excel-1/RUN-IN-ADMINER-stock-price-batch.sql";
  if (!existsSync(join(root, path))) return t.skip("release-output is not part of the repository");
  const sql = readFileSync(join(root, `prisma/migrations/${MIGRATION}/migration.sql`), "utf8");
  assert.ok(!sql.includes("\r"));
  const run = read(path);
  assert.ok(run.includes(sql) && run.includes(createHash("sha256").update(sql).digest("hex")));
});

// ---- Hard rules ------------------------------------------------------------------------------------------------------

test("hard rule: the module can only change stock and prices; it never creates, archives, publishes or deletes a product", () => {
  const source = read("lib/stock-price-batch.ts");
  assert.deepEqual([...source.matchAll(/tx\.(product|productVariant|inventory|inventoryAdjustment|promotion|order\w*)\.(create|update|delete|upsert)\w*\([^\n]*/g)].map(([line]) => line), [
    "tx.product.update({ where: { id }, data: { price: plan.product.price, discountPrice: plan.product.discountPrice } });",
    "tx.productVariant.update({ where: { id: variant.id }, data: { price: variant.price, discountPrice: variant.discountPrice } });",
  ]);
  assert.equal(source.match(/await updateStockRow\(tx, /g)?.length, 1, "stock only through the stock page's function");
  assert.doesNotMatch(source, /executeRawUnsafe\((?!"SET LOCAL lock_timeout = '5s'"\))|UPDATE "|INSERT INTO|DELETE FROM/);
  for (const path of ["lib/stock-price-export.ts", "lib/stock-price-rules.ts", "lib/stock-price-route.ts"]) assert.doesNotMatch(read(path), /\.(create|update|delete|upsert)\w*\(/, path);
  // Nothing is written before the confirm: creating, filling and finishing the preview touch only the two batch tables.
  const before = source.slice(0, source.indexOf("// ---- Apply, undo, stop"));
  for (const [, table] of before.matchAll(/(?:tx|db)\.(\w+)\.(?:create|update|delete|upsert)\w*\(/g)) assert.match(table, /^stockPriceBatch(Row)?$/);
});

test("hard rule: existing site files changed only by added lines (menu, layout, audit labels, schema)", () => {
  const BASE = "0311841";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }).replace(/\r\n/g, "\n");
  let end = "";
  try { git("cat-file", "-e", `${BASE}^{commit}`); end = git("log", "-1", "--format=%H", "--grep=^STOCK-PRICE-EXCEL-1", `${BASE}..HEAD`).trim(); } catch { return; }
  // Until the first commit the working files are judged; afterwards this task's own commits, so later tasks never fail it.
  const range = end ? [BASE, end] : [BASE];
  const now = (path: string) => (end ? git("show", `${end}:${path}`) : read(path));
  const touched = git("diff", "--name-status", "--no-renames", ...range).split("\n").filter(Boolean).map((line) => line.split("\t")).filter(([status]) => status !== "A").map(([, path]) => path).sort();
  const allowed = ["app/vendor/[storeId]/layout.tsx", "components/vendor-navigation.tsx", "lib/audit-action-labels.ts", "prisma/schema.prisma"];
  // Older guard tests that keep a list of seller routes, pages, flood caps or store relations.
  const lists = ["admin-actions-fix-1", "multi-process", "reviews-1", "role-authorization", "seller-design"].map((name) => `scripts/${name}.test.ts`);
  assert.deepEqual(touched, [...allowed, ...lists]);
  const added: Record<string, string[]> = {
    "app/vendor/[storeId]/layout.tsx": [' canUseStockPrice={hasFeature(entitlement, "BULK_IMPORT")}'],
    "components/vendor-navigation.tsx": [
      'import { STOCK_PRICE_TEXT } from "@/lib/stock-price-text";\n', " RefreshCw,", " canUseStockPrice = false,", " canUseStockPrice?: boolean;", ' (path !== "stock-price" || canUseStockPrice) &&',
      "    // STOCK-PRICE-EXCEL-1 (A1): an approved store with the bulk-import right only (layout's canUseStockPrice prop).\n    { path: \"stock-price\", label: STOCK_PRICE_TEXT.title, Icon: RefreshCw },\n",
    ],
  };
  for (const [path, parts] of Object.entries(added)) {
    let source = now(path);
    for (const part of parts) { assert.equal(source.split(part).length, 2, `${path}: ${part}`); source = source.replace(part, ""); }
    assert.equal(source, git("show", `${BASE}:${path}`), `${path} without the added parts is the old file`);
  }
  for (const path of allowed.filter((item) => !(item in added))) {
    const removed = git("diff", "--ignore-space-at-eol", ...range, "--", path).split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
    assert.deepEqual(removed, [], path);
  }
});
