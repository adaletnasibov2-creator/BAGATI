/**
 * Reading a seller's bulk-import file in the browser (IMPORT-TEMPLATE-1). Pure: runs in Node unit tests too.
 *
 * CSV: comma, semicolon or tab (auto-detected from the header row, outside quotes), UTF-8 with or without BOM,
 * quoted fields with "" escapes and line breaks, CRLF / LF, and an optional first line `sep=;` (Excel's own hint),
 * which sets the delimiter and is not a data row. Prices with a decimal comma ("10,50") stay one cell in a
 * semicolon file; the server already reads them as 10.50 (lib/product-import.ts parseNumber).
 *
 * Files saved by Excel as "CSV (Comma delimited)" on an Azerbaijani / Turkish Windows are ANSI (Windows-1254):
 * "ə" is lost as "?" and ı ş ğ ö ü ç İ become U+FFFD when read as UTF-8. Such text is refused with a clear
 * message instead of importing broken names.
 */
import { detectDelimiter, parseDelimitedMatrix, stripBom } from "@/lib/import-parsers";
import { guessImportMapping } from "@/lib/catalog-import-mapping";
import { columnName, readXlsxSheet, sheetCellKey, type SheetTable } from "@/lib/xlsx-lite";

export const LEGACY_ENCODING_MESSAGE = "Fayldakı hərflər düzgün oxunmadı (ə, ı, ş kimi hərflər pozulub). Excel-də faylı \"CSV UTF-8\" formatında saxlayın və ya Excel (.xlsx) şablonundan istifadə edin.";
/** SELLER-UPLOAD-CHECK-1 N8: a column without a header that holds data. */
export const EMPTY_HEADER_WITH_DATA_MESSAGE = "Başlığı boş olan sütunda məlumat var. Birinci sətirdə həmin sütuna ad yazın.";
/** SELLER-UPLOAD-CHECK-1 N9: the first row is not the header row (a title row above the headers). */
export const HEADER_ROW_MESSAGE = "Birinci sətirdə sütun adları olmalıdır (məsələn “Məhsulun adı”, “Qiymət (AZN)”). Yuxarıdakı başlıq sətirlərini silin.";
/** SELLER-UPLOAD-CHECK-1 N14: the old binary Excel format. */
export const LEGACY_XLS_MESSAGE = "Köhnə Excel (.xls) faylı oxunmur. Faylı Excel-də “.xlsx” formatında saxlayın.";
/** PRODUCT-ENTRY-P1 E13 (owner-approved): the first sheet is empty and the data is on a later sheet. */
export const DATA_NOT_ON_FIRST_SHEET_MESSAGE = "Məhsullar faylın birinci vərəqində olmalıdır.";

/**
 * PRODUCT-ENTRY-P1: what the import needs to know about each data row besides its text, by the row's header names.
 * - `rowNumbers[i]`: the row number of rows[i] as Excel shows it (CSV: the record number, header = 1);
 * - `letters`: the Excel column letter of each header;
 * - `dates[i]`: headers whose cell is a NUMBER shown as a date (xlsx only) -> the date text ("12.05.2026");
 * - `numeric[i]`: headers whose cell is stored as a number (xlsx only; text "12.5" is Excel's own: dot, no thousands);
 * - `merged[i]`: headers whose cell is empty because it is covered by a merged range (xlsx only).
 * - `hidden[i]` (PRODUCT-ENTRY-P2): rows[i] is hidden in Excel (xlsx only; present only when a data row is hidden).
 */
export type ImportTableCells = {
  rowNumbers: number[];
  letters: Record<string, string>;
  dates: Record<string, string>[];
  numeric: string[][];
  merged: string[][];
  hidden?: boolean[];
};
type MatrixInfo = { rowNumbers?: readonly number[]; dates?: ReadonlyMap<string, string>; numeric?: ReadonlySet<string>; merged?: ReadonlySet<string>; hiddenRows?: ReadonlySet<number> };

/** PRODUCT-ENTRY-P1: the header row is looked for in the first 10 rows (title rows above it are skipped). */
export const HEADER_SEARCH_ROWS = 10;

/** Index of the header row: the first of the first 10 rows whose cells are recognised as the name AND price columns. */
export function findHeaderRowIndex(matrix: readonly string[][]): number {
  for (let index = 0; index < Math.min(HEADER_SEARCH_ROWS, matrix.length); index++) {
    const cells = (matrix[index] ?? []).map((cell) => (cell || "").trim()).filter(Boolean);
    if (!cells.length) continue;
    const guess = guessImportMapping(cells);
    if (guess.name && guess.price) return index;
  }
  return 0;
}

/**
 * SELLER-UPLOAD-CHECK-1 S7: the import table from a raw matrix. A column whose header is empty is dropped when it holds
 * no data (Excel writes formatted empty cells), and refused with N8 when it does. Rows whose cells are all empty are
 * dropped. `trim` keeps each format's previous cell handling (CSV trimmed, XLSX as read).
 * PRODUCT-ENTRY-P1: the header row is the first of the first 10 rows that holds the name and price columns
 * (findHeaderRowIndex); rows above it (titles) are skipped. When no such row exists the first row is the header row as
 * before: a typical title row ("Qiymət siyahısı" in A1 only, the rest empty) then gives N9 instead of N8.
 */
export function catalogTableWithCells(matrix: readonly string[][], trim: boolean, info: MatrixInfo = {}): { table: SheetTable; cells: ImportTableCells } {
  const empty = { table: { headers: [], rows: [] }, cells: { rowNumbers: [], letters: {}, dates: [], numeric: [], merged: [] } };
  if (!matrix.length) return empty;
  const headerIndex = findHeaderRowIndex(matrix);
  const headerRow = matrix[headerIndex].map((header) => (header || "").trim());
  const data = matrix.map((values, index) => ({ values, index }))
    .slice(headerIndex + 1)
    .filter(({ values }) => values.some((cell) => (cell || "").trim()));
  const width = Math.max(headerRow.length, ...data.map(({ values }) => values.length));
  const kept: number[] = [];
  for (let column = 0; column < width; column++) {
    const header = headerRow[column] ?? "";
    if (header) { kept.push(column); continue; }
    if (data.some(({ values }) => (values[column] || "").trim())) throw new Error(headerRow.filter(Boolean).length <= 1 ? HEADER_ROW_MESSAGE : EMPTY_HEADER_WITH_DATA_MESSAGE);
  }
  const headers = kept.map((column) => headerRow[column]);
  const rows = data.map(({ values }) => Object.fromEntries(kept.map((column) => {
    const cell = values[column] ?? "";
    return [headerRow[column], trim ? cell.trim() : cell];
  })));
  const rowNumbers = data.map(({ index }) => info.rowNumbers?.[index] ?? index + 1);
  const letters = Object.fromEntries(kept.map((column) => [headerRow[column], columnName(column + 1)]));
  const dates = data.map((_, i) => Object.fromEntries(kept.flatMap((column) => {
    const date = info.dates?.get(sheetCellKey(rowNumbers[i], column + 1));
    return date ? [[headerRow[column], date]] : [];
  })));
  const numeric = data.map((_, i) => kept.filter((column) => info.numeric?.has(sheetCellKey(rowNumbers[i], column + 1))).map((column) => headerRow[column]));
  const merged = data.map(({ values }, i) => kept.filter((column) => !(values[column] || "").trim() && info.merged?.has(sheetCellKey(rowNumbers[i], column + 1))).map((column) => headerRow[column]));
  const hidden = rowNumbers.map((rowNumber) => Boolean(info.hiddenRows?.has(rowNumber)));
  return { table: { headers, rows }, cells: { rowNumbers, letters, dates, numeric, merged, ...(hidden.some(Boolean) ? { hidden } : {}) } };
}

/** The table only (same shape as before PRODUCT-ENTRY-P1). */
export function catalogTableFromMatrix(matrix: readonly string[][], trim: boolean): SheetTable {
  return catalogTableWithCells(matrix, trim).table;
}

/** The OLE2 signature of an old binary .xls file (D0 CF 11 E0 A1 B1 1A E1). */
function isLegacyXls(bytes: Uint8Array): boolean {
  const signature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  return bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);
}

/** Typical UTF-8 text that was read as Windows-1252/1254 and saved again ("É™" for ə, "Ä±" for ı, "ÅŸ" for ş …). */
const MOJIBAKE = /É™|Ä[±°Ÿž]|Å[Ÿž]|Ã[¶¼§‡–œ]/;

/** True when the text looks like it was not saved as UTF-8 (see the module comment). */
export function looksLikeLegacyEncoding(text: string, headers: readonly string[] = []): boolean {
  if (text.includes("�") || text.includes("\u0000")) return true;
  return headers.some((header) => MOJIBAKE.test(header) || /\p{L}\?\p{L}/u.test(header));
}

const SEP_LINE = /^"?sep=(.)"?[ \t]*(?:\r\n|\n|\r|$)/i;

/** Delimiter and text after an optional leading `sep=` line (BOM already removed). */
export function splitSepLine(text: string): { delimiter: string | null; body: string } {
  const match = SEP_LINE.exec(text);
  if (!match) return { delimiter: null, body: text };
  const delimiter = match[1];
  return { delimiter: [",", ";", "\t", "|"].includes(delimiter) ? delimiter : null, body: text.slice(match[0].length) };
}

/** CSV / TSV text -> table with its cell information (PRODUCT-ENTRY-P1: record numbers and column letters). */
export function parseCatalogCsvWithCells(text: string): { table: SheetTable; cells: ImportTableCells } {
  const { delimiter, body } = splitSepLine(stripBom(text));
  const matrix = parseDelimitedMatrix(body, delimiter ?? detectDelimiter(body));
  // The encoding check first: a broken file must get the encoding text, not a column message.
  if (looksLikeLegacyEncoding(text, (matrix[0] ?? []).map((header) => header.trim()))) throw new Error(LEGACY_ENCODING_MESSAGE);
  // The "sep=" line is not a row Excel shows.
  const result = catalogTableWithCells(matrix, true);
  // As before: without a header row and at least one data row the wizard shows its own message.
  return result.table.headers.length && result.table.rows.length ? result : catalogTableWithCells([], true);
}

/** CSV / TSV text -> table. Empty input gives an empty table (the wizard shows its own message). */
export function parseCatalogCsv(text: string): SheetTable {
  return parseCatalogCsvWithCells(text).table;
}

/**
 * The wizard's file reader: .xlsx through the XLSX reader (first sheet in tab order; E13 when that sheet is empty and a
 * later one has data), an old .xls refused (N14), anything else as CSV text (UTF-8, like File.text()).
 * PRODUCT-ENTRY-P1: `cells` carries row numbers, column letters, date / number / merged cells (ImportTableCells).
 */
export async function readCatalogImportFile(file: { name: string; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }): Promise<SheetTable & { format: "csv" | "xlsx"; cells: ImportTableCells }> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) {
    const sheet = await readXlsxSheet(await file.arrayBuffer());
    if (sheet.dataOnLaterSheet) throw new Error(DATA_NOT_ON_FIRST_SHEET_MESSAGE);
    const { table, cells } = catalogTableWithCells(sheet.matrix, false, sheet);
    return { ...table, format: "xlsx", cells };
  }
  if (name.endsWith(".xls")) throw new Error(LEGACY_XLS_MESSAGE);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isLegacyXls(bytes)) throw new Error(LEGACY_XLS_MESSAGE);
  const { table, cells } = parseCatalogCsvWithCells(new TextDecoder().decode(bytes));
  return { ...table, format: "csv", cells };
}
