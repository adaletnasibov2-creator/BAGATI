/**
 * STOCK-PRICE-EXCEL-1: reading the seller's stock/price file in the browser. Pure (runs in Node unit tests too); the file
 * itself never reaches the server, only the cells of the chosen columns, which the server checks again
 * (lib/stock-price-rules.ts).
 *
 *  - .xlsx through the existing reader (lib/xlsx-lite.ts, unchanged: first sheet, 10 MB per part, no entity expansion).
 *    Nothing is ever calculated: for a formula the number Excel saved is used (owner decision 2026-12-14); a formula
 *    without a saved number becomes FORMULA_CELL and is refused. A workbook with a macro part is refused, whatever its name.
 *  - CSV / TSV: UTF-8, UTF-16 (Excel "Unicode text"), else ANSI: Windows-1254, then Windows-1251 (Russian programs).
 *    "ə" does not exist in those two and arrives as "?", so a "?" next to a letter is read as "e" in the column names.
 *  - The header row: the first of the first 10 rows with a code (or our ID) column and at least one value column.
 *  - Our own downloaded file has known headers, so its columns need no check (`exact`).
 */
import { detectDelimiter, parseDelimitedMatrix } from "@/lib/import-parsers";
import { DATA_NOT_ON_FIRST_SHEET_MESSAGE, HEADER_SEARCH_ROWS, LEGACY_XLS_MESSAGE, splitSepLine } from "@/lib/catalog-import-file";
import { columnName, readXlsxSheet, sheetCellKey, sheetPartNames, unzipEntry } from "@/lib/xlsx-lite";
import { STOCK_PRICE_EXISTING_TEXT as EXISTING, STOCK_PRICE_TEXT as T } from "@/lib/stock-price-text";

/** The same file size as the bulk import. */
export const STOCK_PRICE_MAX_FILE_BYTES = 10 * 1024 * 1024;
/** A full PRO store (3 000 active products, 10 000 active variants) fits; the import allows 100 000. */
export const STOCK_PRICE_MAX_ROWS = 15_000;
/** One request carries at most this many rows (lib/json-body.ts "large" = 256 KB). */
export const STOCK_PRICE_ROWS_PER_REQUEST = 250;
/** Cells longer than this are never a code, a price or a stock number. */
export const STOCK_PRICE_MAX_CELL = 100;
/** Sent instead of an empty formula cell. */
export const FORMULA_CELL = "=";

export const STOCK_PRICE_FIELDS = ["id", "code", "price", "discount", "stock"] as const;
export type StockPriceField = (typeof STOCK_PRICE_FIELDS)[number];
export type StockPriceValueField = "price" | "discount" | "stock";
/** Field -> column index, or null. */
export type StockPriceMapping = Record<StockPriceField, number | null>;

/** One row as it is sent to the server: trimmed cell texts; `num` / `merged` name the value cells Excel stored so. */
export type StockPriceFileRow = {
  n: number; id?: string; code?: string; price?: string; discount?: string; stock?: string;
  num?: StockPriceValueField[]; merged?: StockPriceValueField[];
};

type Cell = { text: string; numeric?: boolean; merged?: boolean };
export type StockPriceTable = { columns: string[]; rows: { n: number; cells: Cell[] }[]; mapping: StockPriceMapping; exact: boolean };

/** Lower case, Azerbaijani letters as their plain Latin ones, one space. A lost letter ("qiym?t") is an "ə". */
export function foldHeader(header: string): string {
  return header.normalize("NFKC").replace(/[İI]/g, "i").toLowerCase()
    .replace(/(?<=\p{L})\?|\?(?=\p{L})/gu, "e")
    .replace(/[əıöüşçğ]/g, (letter) => ({ ə: "e", ı: "i", ö: "o", ü: "u", ş: "s", ç: "c", ğ: "g" })[letter]!)
    .replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();
}

const CODE = ["sku", "kod", "kodu", "artikul", "barkod", "barkodu", "code", "barcode", "код", "артикул", "штрихкод", "штрих"];
const PRICE = ["qiymet", "qiymeti", "price", "цена"];
const DISCOUNT = ["endirim", "endirimli", "discount", "sale", "скидка", "скидкой", "скидки"];
const STOCK = ["stok", "stoku", "anbar", "miqdar", "miqdari", "qaliq", "qaligi", "say", "sayi", "quantity", "stock", "qty", "остаток", "остатки", "количество", "кол", "склад"];
/** Never guessed: what the shop paid, percents, warning levels. The seller can still choose such a column. */
const NOT_PRICE = ["alis", "maya", "cost", "purchase", "закупочная", "закупка", "закупки", "закуп", "себестоимость", "faiz", "процент"];
const NOT_STOCK = ["xeberdarliq", "xeberdarligi", "hedd", "heddi", "minimum", "min", "qiymet", "qiymeti", "price", "цена"];

const RULES: ReadonlyArray<[StockPriceField, (words: Set<string>, header: string) => boolean]> = (() => {
  const any = (words: Set<string>, list: readonly string[]) => list.some((word) => words.has(word));
  return [
    ["id", (_words, header) => header.startsWith("bagati id")],
    ["code", (words) => any(words, CODE)],
    ["discount", (words, header) => any(words, DISCOUNT) && any(words, PRICE) && !any(words, NOT_PRICE) && !header.includes("%")],
    ["price", (words, header) => any(words, PRICE) && !any(words, DISCOUNT) && !any(words, NOT_PRICE) && !header.includes("%")],
    ["stock", (words) => any(words, STOCK) && !any(words, NOT_STOCK)],
  ];
})();
const OWN_HEADERS: Record<StockPriceField, string> = { code: T.headers[0], price: T.headers[3], discount: T.headers[4], stock: T.headers[5], id: T.headers[6] };

/** The automatic column choice; every column at most once. Our own headers win, then the words decide. */
export function guessStockPriceMapping(headers: readonly string[]): StockPriceMapping {
  const folded = headers.map(foldHeader);
  const mapping: StockPriceMapping = { id: null, code: null, price: null, discount: null, stock: null };
  const used = new Set<number>();
  const claim = (field: StockPriceField, index: number) => { if (index >= 0) { mapping[field] = index; used.add(index); } };
  for (const field of STOCK_PRICE_FIELDS) claim(field, folded.findIndex((header, index) => !used.has(index) && header === foldHeader(OWN_HEADERS[field])));
  for (const [field, rule] of RULES) {
    if (mapping[field] !== null) continue;
    claim(field, folded.findIndex((header, index) => !used.has(index) && header !== "" && rule(new Set(header.split(/[^\p{L}\p{N}]+/u).filter(Boolean)), header)));
  }
  return mapping;
}

const hasCode = (mapping: StockPriceMapping) => mapping.code !== null || mapping.id !== null;
const hasValue = (mapping: StockPriceMapping) => mapping.price !== null || mapping.discount !== null || mapping.stock !== null;

/** A19 / A20, or null when the choice can be used. */
export function mappingProblem(mapping: StockPriceMapping): string | null {
  if (!hasCode(mapping)) return T.noCodeColumn;
  return hasValue(mapping) ? null : T.noValueColumn;
}

/** The first column chosen for two fields, or null. */
export function duplicateColumn(mapping: StockPriceMapping): number | null {
  const chosen = STOCK_PRICE_FIELDS.map((field) => mapping[field]).filter((index): index is number => index !== null);
  return chosen.find((index, position) => chosen.indexOf(index) !== position) ?? null;
}

function headerRow(matrix: readonly (readonly string[])[]): number {
  const limit = Math.min(HEADER_SEARCH_ROWS, matrix.length);
  let first = -1;
  for (let index = 0; index < limit; index++) {
    const cells = Array.from(matrix[index] ?? [], (cell) => (cell ?? "").trim());
    if (!cells.some(Boolean)) continue;
    if (first < 0) first = index;
    const mapping = guessStockPriceMapping(cells);
    if (hasCode(mapping) && hasValue(mapping)) return index;
  }
  return first;
}

type MatrixInfo = { rowNumbers?: readonly number[]; numeric?: ReadonlySet<string>; merged?: ReadonlySet<string>; formulaWithoutValue?: ReadonlySet<string> };

export function stockPriceTable(matrix: readonly (readonly string[])[], info: MatrixInfo = {}): StockPriceTable {
  const at = headerRow(matrix);
  if (at < 0) throw new Error(T.noRows);
  const rows: StockPriceTable["rows"] = [];
  let width = matrix[at].length;
  for (let index = at + 1; index < matrix.length; index++) {
    const n = info.rowNumbers?.[index] ?? index + 1;
    const cells = Array.from(matrix[index], (value, column): Cell => {
      const key = sheetCellKey(n, column + 1);
      const text = (value ?? "").trim();
      if (info.formulaWithoutValue?.has(key) && !text) return { text: FORMULA_CELL };
      return { text, ...(info.numeric?.has(key) ? { numeric: true } : {}), ...(!text && info.merged?.has(key) ? { merged: true } : {}) };
    });
    if (!cells.some((cell) => cell.text)) continue;
    width = Math.max(width, cells.length);
    rows.push({ n, cells });
    if (rows.length > STOCK_PRICE_MAX_ROWS) throw new Error(T.tooManyRows);
  }
  if (!rows.length) throw new Error(T.noRows);
  const headers = Array.from({ length: width }, (_, column) => (matrix[at][column] ?? "").trim());
  const mapping = guessStockPriceMapping(headers);
  const exact = STOCK_PRICE_FIELDS.every((field) => mapping[field] !== null && foldHeader(headers[mapping[field]!]) === foldHeader(OWN_HEADERS[field]));
  return { columns: headers.map((header, column) => header || columnName(column + 1)), rows, mapping, exact };
}

/** A cell that a CSV export protected from being read as a formula ("'-A1") is the text after the apostrophe. */
export const withoutFormulaGuard = (text: string) => text.replace(/^'(?=\s*[=+\-@])/, "");

/** The rows to send: only the chosen columns. A row where all of them are empty is left out. */
export function stockPriceRows(table: StockPriceTable, mapping: StockPriceMapping): StockPriceFileRow[] {
  const rows: StockPriceFileRow[] = [];
  for (const { n, cells } of table.rows) {
    const row: StockPriceFileRow = { n };
    for (const field of STOCK_PRICE_FIELDS) {
      const cell = mapping[field] === null ? undefined : cells[mapping[field]];
      if (!cell) continue;
      if (cell.merged && field !== "id" && field !== "code") (row.merged ??= []).push(field);
      if (!cell.text) continue;
      // Excel may save a long number code as 4.760123456789E12.
      const text = field === "code" && cell.numeric && /e/i.test(cell.text) && Number.isSafeInteger(Number(cell.text)) ? String(Number(cell.text)) : cell.text;
      row[field] = withoutFormulaGuard(text).slice(0, STOCK_PRICE_MAX_CELL);
      if (cell.numeric && field !== "id" && field !== "code") (row.num ??= []).push(field);
    }
    if (STOCK_PRICE_FIELDS.some((field) => row[field])) rows.push(row);
  }
  return rows;
}

/** Cells holding a formula for which the file has no saved result (key as in lib/xlsx-lite.ts). */
export function formulaCellsWithoutValue(sheetXml: string): Set<string> {
  const found = new Set<string>();
  if (!/<(?:\w+:)?f[\s>/]/.test(sheetXml)) return found;
  for (const [, attributes, body] of sheetXml.matchAll(/<(?:\w+:)?c\s([^>]*[^>/])>([\s\S]*?)<\/(?:\w+:)?c>/g)) {
    if (!/<(?:\w+:)?f[\s>/]/.test(body) || /<(?:\w+:)?v(?:\s[^>]*)?>[^<]/.test(body)) continue;
    const reference = /\br\s*=\s*["']([A-Z]{1,3})([0-9]{1,7})["']/.exec(attributes);
    if (reference) found.add(sheetCellKey(Number(reference[2]), [...reference[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0)));
  }
  return found;
}

async function hasMacros(buffer: ArrayBuffer): Promise<boolean> {
  const types = await unzipEntry(buffer, "[Content_Types].xml");
  if (types && /macroEnabled|vbaProject/i.test(types)) return true;
  try { return (await unzipEntry(buffer, "xl/vbaProject.bin")) !== null; } catch { return true; }
}

const startsWith = (bytes: Uint8Array, signature: readonly number[]) => bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);

function csvMatrix(text: string): string[][] {
  const { delimiter, body } = splitSepLine(text);
  if (delimiter) return parseDelimitedMatrix(body, delimiter);
  // The delimiter that shows a usable header row in the first lines (a title row above it may hold no delimiter at all).
  const start = body.slice(0, 20_000);
  const usable = [";", "\t", ","].find((candidate) => {
    const mapping = guessStockPriceMapping(parseDelimitedMatrix(start, candidate)[Math.max(0, headerRow(parseDelimitedMatrix(start, candidate)))] ?? []);
    return hasCode(mapping) && hasValue(mapping);
  });
  return parseDelimitedMatrix(body, usable ?? detectDelimiter(body));
}

/** CSV bytes -> matrix (see the module comment for the encodings). */
export function readStockPriceCsv(bytes: Uint8Array): string[][] {
  if (startsWith(bytes, [0xff, 0xfe])) return csvMatrix(new TextDecoder("utf-16le").decode(bytes));
  try { return csvMatrix(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { /* not UTF-8: ANSI */ }
  const latin = csvMatrix(new TextDecoder("windows-1254").decode(bytes));
  const usable = (matrix: string[][]) => { const mapping = guessStockPriceMapping(matrix[Math.max(0, headerRow(matrix))] ?? []); return hasCode(mapping) && hasValue(mapping); };
  if (usable(latin)) return latin;
  const cyrillic = csvMatrix(new TextDecoder("windows-1251").decode(bytes));
  return usable(cyrillic) ? cyrillic : latin;
}

/** The chosen file -> table with the guessed columns; a refusal is an Error with the seller's text. */
export async function readStockPriceFile(file: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }): Promise<StockPriceTable> {
  const name = file.name.toLowerCase();
  if (file.size > STOCK_PRICE_MAX_FILE_BYTES) throw new Error(EXISTING.fileTooBig);
  if (/\.(xlsm|xlsb|xltm|xlam)$/.test(name)) throw new Error(T.macroFile);
  if (name.endsWith(".xls")) throw new Error(LEGACY_XLS_MESSAGE);
  if (!/\.(xlsx|csv|tsv|txt)$/.test(name)) throw new Error(T.wrongType);
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) throw new Error(LEGACY_XLS_MESSAGE);
  // By content, not by name: an Excel file renamed to .csv is still read as Excel.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (await hasMacros(buffer)) throw new Error(T.macroFile);
    const sheet = await readXlsxSheet(buffer);
    if (sheet.dataOnLaterSheet) throw new Error(DATA_NOT_ON_FIRST_SHEET_MESSAGE);
    const xml = await unzipEntry(buffer, (await sheetPartNames(buffer))[0]);
    return stockPriceTable(sheet.matrix, { ...sheet, formulaWithoutValue: formulaCellsWithoutValue(xml ?? "") });
  }
  if (name.endsWith(".xlsx")) throw new Error(T.wrongType);
  return stockPriceTable(readStockPriceCsv(bytes));
}
