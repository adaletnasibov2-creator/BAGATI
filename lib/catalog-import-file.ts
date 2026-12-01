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
import { readXlsxMatrix, type SheetTable } from "@/lib/xlsx-lite";

export const LEGACY_ENCODING_MESSAGE = "Fayldakı hərflər düzgün oxunmadı (ə, ı, ş kimi hərflər pozulub). Excel-də faylı \"CSV UTF-8\" formatında saxlayın və ya Excel (.xlsx) şablonundan istifadə edin.";
/** SELLER-UPLOAD-CHECK-1 N8: a column without a header that holds data. */
export const EMPTY_HEADER_WITH_DATA_MESSAGE = "Başlığı boş olan sütunda məlumat var. Birinci sətirdə həmin sütuna ad yazın.";
/** SELLER-UPLOAD-CHECK-1 N9: the first row is not the header row (a title row above the headers). */
export const HEADER_ROW_MESSAGE = "Birinci sətirdə sütun adları olmalıdır (məsələn “Məhsulun adı”, “Qiymət (AZN)”). Yuxarıdakı başlıq sətirlərini silin.";
/** SELLER-UPLOAD-CHECK-1 N14: the old binary Excel format. */
export const LEGACY_XLS_MESSAGE = "Köhnə Excel (.xls) faylı oxunmur. Faylı Excel-də “.xlsx” formatında saxlayın.";

/**
 * SELLER-UPLOAD-CHECK-1 S7: the import table from a raw matrix (header row first). A column whose header is empty is
 * dropped when it holds no data (Excel writes formatted empty cells), and refused with N8 when it does. Rows whose
 * cells are all empty are dropped. `trim` keeps each format's previous cell handling (CSV trimmed, XLSX as read).
 * A typical title row ("Qiymət siyahısı" in A1 only, the rest empty) makes every other column header-less: when the
 * first row has at most one filled cell, the message is N9 (the first row must hold the column names; delete the
 * title rows) instead of N8.
 */
export function catalogTableFromMatrix(matrix: readonly string[][], trim: boolean): SheetTable {
  if (!matrix.length) return { headers: [], rows: [] };
  const headerRow = matrix[0].map((header) => (header || "").trim());
  const data = matrix.slice(1).filter((values) => values.some((cell) => (cell || "").trim()));
  const width = Math.max(headerRow.length, ...data.map((values) => values.length));
  const kept: number[] = [];
  for (let column = 0; column < width; column++) {
    const header = headerRow[column] ?? "";
    if (header) { kept.push(column); continue; }
    if (data.some((values) => (values[column] || "").trim())) throw new Error(headerRow.filter(Boolean).length <= 1 ? HEADER_ROW_MESSAGE : EMPTY_HEADER_WITH_DATA_MESSAGE);
  }
  const headers = kept.map((column) => headerRow[column]);
  const rows = data.map((values) => Object.fromEntries(kept.map((column) => {
    const cell = values[column] ?? "";
    return [headerRow[column], trim ? cell.trim() : cell];
  })));
  return { headers, rows };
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

/** CSV / TSV text -> table. Empty input gives an empty table (the wizard shows its own message). */
export function parseCatalogCsv(text: string): SheetTable {
  const { delimiter, body } = splitSepLine(stripBom(text));
  const matrix = parseDelimitedMatrix(body, delimiter ?? detectDelimiter(body));
  // The encoding check first: a broken file must get the encoding text, not a column message.
  if (looksLikeLegacyEncoding(text, (matrix[0] ?? []).map((header) => header.trim()))) throw new Error(LEGACY_ENCODING_MESSAGE);
  const table = catalogTableFromMatrix(matrix, true);
  // As before: without a header row and at least one data row the wizard shows its own message.
  return table.headers.length && table.rows.length ? table : { headers: [], rows: [] };
}

/**
 * The wizard's file reader: .xlsx through the XLSX reader (first sheet in tab order), an old .xls refused (N14),
 * anything else as CSV text (UTF-8, like File.text()).
 */
export async function readCatalogImportFile(file: { name: string; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }): Promise<SheetTable & { format: "csv" | "xlsx" }> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return { ...catalogTableFromMatrix(await readXlsxMatrix(await file.arrayBuffer()), false), format: "xlsx" };
  if (name.endsWith(".xls")) throw new Error(LEGACY_XLS_MESSAGE);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isLegacyXls(bytes)) throw new Error(LEGACY_XLS_MESSAGE);
  return { ...parseCatalogCsv(new TextDecoder().decode(bytes)), format: "csv" };
}
