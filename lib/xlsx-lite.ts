/**
 * Minimal, dependency-free XLSX reading and writing for the bulk product import (IMPORT-TEMPLATE-1).
 *
 * Runs in the browser and in Node (unit tests): no DOMParser, only DataView / TextDecoder / Blob /
 * DecompressionStream. Reading covers what Excel, LibreOffice and Google Sheets write for a plain table:
 * the first sheet (xl/worksheets/sheet1.xml), shared strings (incl. rich-text runs; phonetic <rPh> text is
 * skipped), inline strings, numbers and formula results. The XML scanner is linear (indexOf loops, no
 * backtracking regex) and never expands entity declarations.
 *
 * Writing produces a minimal workbook (one sheet, inline strings, bold header, column widths, frozen header
 * row) zipped with the STORE method, so it needs no compression library.
 */

export type SheetTable = { headers: string[]; rows: Record<string, string>[] };

export class XlsxReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XlsxReadError";
  }
}

const MAX_PART_BYTES = 10 * 1024 * 1024;
const MAX_COLUMN = 16_384; // XFD, Excel's last column

// ---------------------------------------------------------------- CRC32 + ZIP (STORE)

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Standard ZIP / PNG CRC-32 (polynomial 0xEDB88320). */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A ZIP archive with every entry STORED (no compression). Names must be ASCII. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const DOS_DATE_1980_01_01 = 0x0021;
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    if (!/^[\x20-\x7e]+$/.test(file.name)) throw new Error("ZIP entry names must be ASCII.");
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + name.length + file.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0, true); // flags
    lv.setUint16(8, 0, true); // method: STORE
    lv.setUint16(10, 0, true); // time
    lv.setUint16(12, DOS_DATE_1980_01_01, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, file.data.length, true);
    lv.setUint32(22, file.data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(file.data, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, DOS_DATE_1980_01_01, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, file.data.length, true);
    cv.setUint32(24, file.data.length, true);
    cv.setUint16(28, name.length, true);
    // extra, comment, disk start, internal and external attributes stay 0
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) { out.set(part, at); at += part.length; }
  return out;
}

/** One entry of a ZIP archive as UTF-8 text (STORE or DEFLATE), or null when the entry is absent. */
export async function unzipEntry(buffer: ArrayBuffer, target: string): Promise<string | null> {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer); let at = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) if (view.getUint32(i, true) === 0x06054b50) { at = i; break; }
  if (at < 0) throw new XlsxReadError("Excel faylının arxivi oxunmadı.");
  const count = view.getUint16(at + 10, true); let cursor = view.getUint32(at + 16, true);
  if (count > 1024) throw new XlsxReadError("Excel faylında çox sayda arxiv elementi var.");
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true), size = view.getUint32(cursor + 20, true), uncompressedSize = view.getUint32(cursor + 24, true), nameLen = view.getUint16(cursor + 28, true), extraLen = view.getUint16(cursor + 30, true), commentLen = view.getUint16(cursor + 32, true), local = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(bytes.slice(cursor + 46, cursor + 46 + nameLen));
    if (name === target) {
      if (uncompressedSize > MAX_PART_BYTES) throw new XlsxReadError("Excel vərəqi 10 MB-dan böyük açıla bilməz.");
      const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true), raw = bytes.slice(dataAt, dataAt + size);
      if (method === 0) return new TextDecoder().decode(raw);
      if (method !== 8) throw new XlsxReadError("Excel faylının sıxılma formatı dəstəklənmir.");
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw" as CompressionFormat));
      const reader = stream.getReader(), chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_PART_BYTES) {
          await reader.cancel();
          throw new XlsxReadError("Excel vərəqi 10 MB-dan böyük açıla bilməz.");
        }
        chunks.push(value);
      }
      const expanded = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { expanded.set(chunk, offset); offset += chunk.byteLength; }
      return new TextDecoder().decode(expanded);
    }
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

// ---------------------------------------------------------------- XML scanning (linear)

type XmlToken =
  | { kind: "open"; name: string; attrs: string }
  | { kind: "self"; name: string; attrs: string }
  | { kind: "close"; name: string }
  | { kind: "text"; text: string };

const XML_INVALID = "Excel vərəqinin XML məlumatı yanlışdır.";

export function decodeXmlText(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|lt|gt|amp|quot|apos);/g, (_match, entity: string) => {
    if (entity[0] === "#") {
      const code = entity[1] === "x" || entity[1] === "X" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[entity];
  });
}

/** Element names without a namespace prefix ("x:row" -> "row"), as some generators write prefixed SpreadsheetML. */
function localName(name: string) {
  const colon = name.indexOf(":");
  return colon >= 0 ? name.slice(colon + 1) : name;
}

function* xmlTokens(xml: string): Generator<XmlToken> {
  let i = 0;
  const length = xml.length;
  while (i < length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) { yield { kind: "text", text: decodeXmlText(xml.slice(i)) }; return; }
    if (lt > i) yield { kind: "text", text: decodeXmlText(xml.slice(i, lt)) };
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end < 0) throw new XlsxReadError(XML_INVALID);
      yield { kind: "text", text: xml.slice(lt + 9, end) };
      i = end + 3;
      continue;
    }
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end < 0) throw new XlsxReadError(XML_INVALID);
      i = end + 3;
      continue;
    }
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      if (end < 0) throw new XlsxReadError(XML_INVALID);
      i = end + 2;
      continue;
    }
    if (xml.startsWith("<!", lt)) throw new XlsxReadError(XML_INVALID); // DOCTYPE / entity declarations are never used by spreadsheets
    // Find the closing '>' outside quoted attribute values.
    let j = lt + 1, quote = "";
    for (; j < length; j++) {
      const c = xml[j];
      if (quote) { if (c === quote) quote = ""; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (j >= length) throw new XlsxReadError(XML_INVALID);
    const body = xml.slice(lt + 1, j);
    i = j + 1;
    if (body[0] === "/") { yield { kind: "close", name: localName(body.slice(1).trim()) }; continue; }
    const selfClosing = body.endsWith("/");
    const inner = selfClosing ? body.slice(0, -1) : body;
    let nameEnd = 0;
    while (nameEnd < inner.length && !/\s/.test(inner[nameEnd])) nameEnd++;
    const name = inner.slice(0, nameEnd);
    if (!name) throw new XlsxReadError(XML_INVALID);
    yield { kind: selfClosing ? "self" : "open", name: localName(name), attrs: inner.slice(nameEnd) };
  }
}

function attribute(attrs: string, wanted: string): string | null {
  const pattern = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(attrs)) !== null) {
    if (localName(match[1]) === wanted) return decodeXmlText(match[3] ?? match[4] ?? "");
  }
  return null;
}

/** "B12" -> 2 (1-based). Null for a missing or invalid reference. */
function columnIndex(reference: string | null): number | null {
  const letters = reference?.match(/^([A-Za-z]{1,3})[0-9]*$/)?.[1];
  if (!letters) return null;
  let index = 0;
  for (const ch of letters.toUpperCase()) index = index * 26 + ch.charCodeAt(0) - 64;
  return index >= 1 && index <= MAX_COLUMN ? index : null;
}

/** Shared strings: the text of each <si> (plain <t> or rich-text runs), without phonetic <rPh> text. */
export function readSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let current: string | null = null, inText = 0, inPhonetic = 0;
  for (const token of xmlTokens(xml)) {
    if (token.kind === "open" || token.kind === "self") {
      if (token.name === "si") { if (token.kind === "self") strings.push(""); else current = ""; }
      else if (token.kind === "open" && token.name === "t") inText++;
      else if (token.kind === "open" && token.name === "rPh") inPhonetic++;
    } else if (token.kind === "close") {
      if (token.name === "si" && current !== null) { strings.push(current); current = null; }
      else if (token.name === "t" && inText) inText--;
      else if (token.name === "rPh" && inPhonetic) inPhonetic--;
    } else if (current !== null && inText && !inPhonetic) {
      current += token.text;
    }
  }
  return strings;
}

// ---------------------------------------------------------------- PRODUCT-ENTRY-P1: cell styles, dates, merges

/**
 * True when an Excel number format shows a date or a time. Built-in ids: 14-22 (dates/times), 27-36 and 50-58 (East
 * Asian dates), 45-47 (times). A custom format is a date when, after removing quoted text, escapes, fill/space
 * characters, [colour]/[$-locale] blocks and the scientific "E+", it still contains d, m, y, h or s ("dd.mmm",
 * "mmm.yy", "dd.mm.yyyy", "[$-42C]dd.mm.yyyy", "h:mm"). "#,##0 ₼", "0.00", "0,00E+00", "@" and "General" are not.
 */
export function isDateNumberFormat(id: number, code: string | null | undefined): boolean {
  if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)) return true;
  if (!code) return false;
  if (/\[(?:h+|m+|s+)\]/i.test(code)) return true;
  const stripped = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/[_*]./g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/general/gi, "")
    .replace(/e[+-]/gi, "");
  return /[dmyhs]/i.test(stripped);
}

/** Per cell style index (the c s="N" attribute): does the style show a date? From xl/styles.xml (numFmts + cellXfs). */
export function readDateStyles(xml: string): boolean[] {
  const customCodes = new Map<number, string>();
  const styles: boolean[] = [];
  let inCellXfs = false;
  const ids: number[] = [];
  for (const token of xmlTokens(xml)) {
    if (token.kind === "open" || token.kind === "self") {
      if (token.name === "numFmt") {
        const id = Number(attribute(token.attrs, "numFmtId"));
        const code = attribute(token.attrs, "formatCode");
        if (Number.isInteger(id) && code !== null) customCodes.set(id, code);
      } else if (token.name === "cellXfs") inCellXfs = token.kind === "open";
      else if (token.name === "xf" && inCellXfs) ids.push(Number(attribute(token.attrs, "numFmtId") ?? 0) || 0);
    } else if (token.kind === "close" && token.name === "cellXfs") inCellXfs = false;
  }
  for (const id of ids) styles.push(isDateNumberFormat(id, customCodes.get(id)));
  return styles;
}

/**
 * An Excel date serial number as Excel shows it in Azerbaijan: "dd.mm.yyyy" (46154 -> "12.05.2026"). The 1900 system
 * keeps Excel's leap-year bug (60 = "29.02.1900"); `date1904` is the Mac workbook option. The time part is dropped.
 */
export function excelSerialToDateText(serial: number, date1904 = false): string {
  const whole = Math.floor(serial);
  if (!date1904 && whole === 60) return "29.02.1900";
  const days = date1904 ? whole + 1462 : whole < 60 ? whole + 1 : whole;
  const date = new Date(Date.UTC(1899, 11, 30) + days * 86_400_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`;
}

/** "B12" -> { row: 12, column: 2 }. Null for an invalid reference. */
function cellReference(reference: string): { row: number; column: number } | null {
  const match = /^([A-Za-z]{1,3})([0-9]{1,7})$/.exec(reference.trim());
  if (!match) return null;
  const column = columnIndex(match[1]);
  const row = Number(match[2]);
  return column === null || row < 1 ? null : { row, column };
}

/** Key of a cell in SheetCells maps: `${excelRow}:${column}` (both 1-based). */
export const sheetCellKey = (row: number, column: number) => `${row}:${column}`;

/**
 * A worksheet read with what the import needs besides the text (PRODUCT-ENTRY-P1):
 * - `rowNumbers[i]`: the Excel row number of `matrix[i]` (Excel leaves empty rows out of the file);
 * - `dates`: cells holding a NUMBER shown as a date, by sheetCellKey -> "dd.mm.yyyy" (also written into the matrix,
 *   so the seller sees the date, not 46154);
 * - `numeric`: cells stored as numbers (their text is Excel's own "12.5": dot decimal, no thousands);
 * - `merged`: cells covered by a merged range other than its top-left cell (Excel keeps their value only there).
 * - `hiddenRows` (PRODUCT-ENTRY-P2): Excel row numbers of rows hidden in Excel (hidden by hand or by a filter).
 */
export type SheetCells = { matrix: string[][]; rowNumbers: number[]; dates: Map<string, string>; numeric: Set<string>; merged: Set<string>; hiddenRows: Set<number> };

const MAX_MERGED_CELLS = 200_000;

export function readSheetCells(xml: string, strings: readonly string[], dateStyles: readonly boolean[] = [], date1904 = false): SheetCells {
  const matrix: string[][] = [];
  const rowNumbers: number[] = [];
  const dates = new Map<string, string>();
  const numeric = new Set<string>();
  const merged = new Set<string>();
  const hiddenRows = new Set<number>();
  let inSheetData = false, row: string[] | null = null, nextColumn = 1, rowNumber = 0;
  let cell: { index: number; type: string | null; style: number } | null = null;
  let valueText = "", inlineText = "", inValue = 0, inInline = 0, inPhonetic = 0, inInlineText = 0;
  for (const token of xmlTokens(xml)) {
    if (token.kind === "open" || token.kind === "self") {
      const name = token.name;
      if (name === "sheetData") { inSheetData = token.kind === "open"; continue; }
      if (name === "mergeCell" && !inSheetData) {
        const [from, to] = (attribute(token.attrs, "ref") ?? "").split(":");
        const start = from ? cellReference(from) : null, end = to ? cellReference(to) : null;
        if (start && end) {
          for (let r = start.row; r <= end.row; r++) for (let c = start.column; c <= end.column; c++) {
            if (r === start.row && c === start.column) continue;
            if (merged.size >= MAX_MERGED_CELLS) break;
            merged.add(sheetCellKey(r, c));
          }
        }
        continue;
      }
      if (!inSheetData) continue;
      if (name === "row") {
        const declared = Number(attribute(token.attrs, "r"));
        rowNumber = Number.isInteger(declared) && declared > rowNumber ? declared : rowNumber + 1;
        if (["1", "true"].includes((attribute(token.attrs, "hidden") ?? "").toLowerCase())) hiddenRows.add(rowNumber);
        if (token.kind === "self") { matrix.push([]); rowNumbers.push(rowNumber); continue; }
        row = []; nextColumn = 1;
      } else if (name === "c" && row) {
        const reference = attribute(token.attrs, "r");
        const index = reference === null ? nextColumn : columnIndex(reference);
        if (index === null) throw new XlsxReadError(XML_INVALID);
        nextColumn = index + 1;
        if (token.kind === "self") { row[index - 1] = ""; continue; }
        cell = { index, type: attribute(token.attrs, "t"), style: Number(attribute(token.attrs, "s") ?? 0) || 0 };
        valueText = ""; inlineText = "";
      } else if (cell && token.kind === "open") {
        if (name === "v") inValue++;
        else if (name === "is") inInline++;
        else if (name === "rPh") inPhonetic++;
        else if (name === "t" && inInline) inInlineText++;
      }
    } else if (token.kind === "close") {
      const name = token.name;
      if (name === "sheetData") { inSheetData = false; continue; }
      if (!inSheetData) continue;
      if (name === "row" && row) { matrix.push(row); rowNumbers.push(rowNumber); row = null; }
      else if (name === "c" && cell && row) {
        const key = sheetCellKey(rowNumber, cell.index);
        const isNumber = (cell.type === null || cell.type === "n") && valueText.trim() !== "";
        let text = cell.type === "s" ? strings[Number(valueText.trim())] ?? "" : cell.type === "inlineStr" ? inlineText : valueText;
        if (isNumber) {
          numeric.add(key);
          const serial = Number(valueText.trim());
          if (dateStyles[cell.style] && Number.isFinite(serial)) { text = excelSerialToDateText(serial, date1904); dates.set(key, text); }
        } else if (cell.type === "d" && text.trim()) dates.set(key, text.trim());
        row[cell.index - 1] = text;
        cell = null; inValue = inInline = inPhonetic = inInlineText = 0;
      } else if (cell) {
        if (name === "v" && inValue) inValue--;
        else if (name === "is" && inInline) inInline--;
        else if (name === "rPh" && inPhonetic) inPhonetic--;
        else if (name === "t" && inInlineText) inInlineText--;
      }
    } else if (cell) {
      if (inValue) valueText += token.text;
      else if (inInline && inInlineText && !inPhonetic) inlineText += token.text;
    }
  }
  return { matrix, rowNumbers, dates, numeric, merged, hiddenRows };
}

/** Cell matrix of a worksheet (sheetData rows; cells placed by their r="A1" column). Styles are not applied. */
export function readSheetMatrix(xml: string, strings: readonly string[]): string[][] {
  return readSheetCells(xml, strings).matrix;
}

/**
 * SELLER-UPLOAD-CHECK-1 S6: the part name of the FIRST sheet in the workbook's tab order (xl/workbook.xml <sheets>,
 * resolved through xl/_rels/workbook.xml.rels). The file name sheet1.xml is not always the first tab (a moved or
 * added sheet). Falls back to xl/worksheets/sheet1.xml when the workbook parts are missing or unusual.
 */
export async function firstSheetPartName(buffer: ArrayBuffer): Promise<string> {
  return (await sheetPartNames(buffer))[0];
}

const MAX_SHEETS_READ = 8;

/**
 * PRODUCT-ENTRY-P1: the part names of the sheets in tab order (at most 8; the same resolution as before for each).
 * Falls back to ["xl/worksheets/sheet1.xml"] when the workbook parts are missing or unusual.
 */
export async function sheetPartNames(buffer: ArrayBuffer): Promise<string[]> {
  const fallback = ["xl/worksheets/sheet1.xml"];
  const workbook = await unzipEntry(buffer, "xl/workbook.xml");
  const rels = await unzipEntry(buffer, "xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) return fallback;
  const sheetsStart = workbook.indexOf("<sheets");
  if (sheetsStart < 0) return fallback;
  const relTags = rels.match(/<(?:\w+:)?Relationship\s[^>]*>/g) ?? [];
  const parts: string[] = [];
  for (const sheetTag of (workbook.slice(sheetsStart).match(/<(?:\w+:)?sheet\s[^>]*>/g) ?? []).slice(0, MAX_SHEETS_READ)) {
    // attribute() compares local names, so "r:id" (any prefix) is found as "id".
    const relationId = attribute(sheetTag, "id");
    const tag = relationId ? relTags.find((candidate) => attribute(candidate, "Id") === relationId) : undefined;
    const target = tag ? attribute(tag, "Target") : null;
    const path = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`) : "";
    const safe = /^xl\/[A-Za-z0-9_/.-]+\.xml$/.test(path) && !path.includes("..");
    if (!safe) { if (!parts.length) return fallback; continue; }
    parts.push(path);
  }
  return parts.length ? parts : fallback;
}

/** The first sheet (tab order) as a matrix of cell texts, header row included, nothing trimmed or dropped. */
export async function readXlsxMatrix(buffer: ArrayBuffer): Promise<string[][]> {
  return (await readXlsxSheet(buffer)).matrix;
}

const hasText = (matrix: readonly string[][]) => matrix.some((values) => values.some((value) => (value ?? "").trim()));

/**
 * PRODUCT-ENTRY-P1: the first sheet (tab order) with dates, row numbers and merges (readSheetCells), and
 * `dataOnLaterSheet`: the first sheet is empty while a later sheet has text (the caller shows E13).
 */
export async function readXlsxSheet(buffer: ArrayBuffer): Promise<SheetCells & { dataOnLaterSheet: boolean }> {
  const stringsXml = await unzipEntry(buffer, "xl/sharedStrings.xml");
  const stylesXml = await unzipEntry(buffer, "xl/styles.xml");
  const workbookXml = await unzipEntry(buffer, "xl/workbook.xml");
  const parts = await sheetPartNames(buffer);
  const sheetXml = await unzipEntry(buffer, parts[0]);
  if (!sheetXml) throw new XlsxReadError("Excel faylında ilk vərəq tapılmadı.");
  const strings = stringsXml ? readSharedStrings(stringsXml) : [];
  const dateStyles = stylesXml ? readDateStyles(stylesXml) : [];
  const workbookPr = workbookXml ? /<(?:\w+:)?workbookPr\s[^>]*>/.exec(workbookXml)?.[0] ?? null : null;
  const date1904 = workbookPr ? ["1", "true"].includes((attribute(workbookPr, "date1904") ?? "").toLowerCase()) : false;
  const first = readSheetCells(sheetXml, strings, dateStyles, date1904);
  let dataOnLaterSheet = false;
  if (!hasText(first.matrix)) {
    for (const part of parts.slice(1)) {
      const xml = await unzipEntry(buffer, part);
      if (xml && hasText(readSheetCells(xml, strings).matrix)) { dataOnLaterSheet = true; break; }
    }
  }
  return { ...first, dataOnLaterSheet };
}

/** The first sheet as a table: the first row is the header row (trimmed); empty rows are skipped. */
export async function readXlsxTable(buffer: ArrayBuffer): Promise<SheetTable> {
  const matrix = await readXlsxMatrix(buffer);
  const headers = Array.from(matrix.shift() || [], (header) => (header || "").trim());
  return { headers, rows: matrix.filter((values) => values.some(Boolean)).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] || ""]))) };
}

// ---------------------------------------------------------------- writing

export function escapeXml(value: string): string {
  return value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

/** 1 -> "A", 27 -> "AA" (Excel column letters). */
export function columnName(index: number): string {
  let name = "";
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export type XlsxColumn = { header: string; width: number; text?: boolean };
/** A sample cell: text, a number, or null for an empty cell. */
export type XlsxCell = string | number | null;

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/**
 * One-sheet workbook: bold header row (frozen), column widths, optional text-format columns (so codes like
 * "00123" stay text when typed in Excel), and the given data rows. Strings are inline, numbers are numeric.
 */
/**
 * PRODUCT-ENTRY-P1: `prompts` = Excel's input message (Data > Data Validation > Input Message, type "any value"),
 * shown when a cell of those columns (0-based indexes, rows 2..1048576) is selected. It does not restrict input.
 */
export type XlsxSheetInput = { sheetName: string; columns: XlsxColumn[]; rows: XlsxCell[][]; prompts?: { columns: number[]; text: string }[] };

export function buildXlsxWorkbook(input: XlsxSheetInput): Uint8Array {
  return buildXlsxWorkbookSheets([input]);
}

/** One sheet's XML (bold frozen header row, widths, optional text-format columns). */
function sheetXmlFor(input: XlsxSheetInput): string {
  const { columns, rows } = input;
  // The import wizard accepts up to 50 columns; the error report adds one ("Xəta") (IMPORT-FIX-1).
  if (!columns.length || columns.length > 64) throw new Error("1..64 columns");
  const lastColumn = columnName(columns.length);
  const textCell = (ref: string, value: string, style: number) => `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
  const header = columns.map((column, index) => textCell(`${columnName(index + 1)}1`, column.header, 1)).join("");
  const body = rows.map((values, rowIndex) => {
    const r = rowIndex + 2;
    const cells = values.map((value, index) => {
      const ref = `${columnName(index + 1)}${r}`;
      const style = columns[index]?.text ? 2 : 0;
      if (value === null || value === "") return "";
      // PRODUCT-ENTRY-P1: a number in a Text column is written as text, like a value typed into that column.
      if (typeof value === "number" && columns[index]?.text) {
        if (!Number.isFinite(value)) throw new Error("finite numbers only");
        return textCell(ref, String(value), style);
      }
      if (typeof value === "number") {
        if (!Number.isFinite(value)) throw new Error("finite numbers only");
        return `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${value}</v></c>`;
      }
      return textCell(ref, value, style);
    }).join("");
    return `<row r="${r}">${cells}</row>`;
  }).join("");
  const cols = columns.map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${column.width}" customWidth="1"${column.text ? ' style="2"' : ""}/>`).join("");
  const prompts = (input.prompts ?? []).filter((prompt) => prompt.columns.length && prompt.columns.every((column) => Number.isInteger(column) && column >= 0 && column < columns.length));
  // Input messages are limited to 255 characters by Excel.
  if (prompts.some((prompt) => !prompt.text || prompt.text.length > 255)) throw new Error("XLSX_PROMPT_LENGTH");
  const validations = prompts.length
    ? `<dataValidations count="${prompts.length}">${prompts.map((prompt) => `<dataValidation type="none" allowBlank="1" showInputMessage="1" prompt="${escapeXml(prompt.text)}" sqref="${prompt.columns.map((column) => `${columnName(column + 1)}2:${columnName(column + 1)}1048576`).join(" ")}"/>`).join("")}</dataValidations>`
    : "";
  return `${XML_HEAD}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><dimension ref="A1:${lastColumn}${rows.length + 1}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData><row r="1">${header}</row>${body}</sheetData>${validations}</worksheet>`;
}

/**
 * A workbook with one or more sheets, in the given tab order (sheet1.xml = the first tab). SELLER-UPLOAD-CHECK-1: the
 * import template has the data sheet first and the "Kateqoriyalar" list second.
 */
export function buildXlsxWorkbookSheets(sheets: readonly XlsxSheetInput[]): Uint8Array {
  if (!sheets.length || sheets.length > 8) throw new Error("1..8 sheets");
  const sheetXmls = sheets.map(sheetXmlFor);
  const styles = `${XML_HEAD}<styleSheet xmlns="${MAIN_NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const sheetEntries = sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.sheetName)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("");
  const workbook = `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${sheetEntries}</sheets></workbook>`;
  const sheetRels = sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("");
  const workbookRels = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels}<Relationship Id="rId${sheets.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`;
  const rootRels = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const sheetTypes = sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("");
  const contentTypes = `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetTypes}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const encoder = new TextEncoder();
  return zipStore([
    { name: "[Content_Types].xml", data: encoder.encode(contentTypes) },
    { name: "_rels/.rels", data: encoder.encode(rootRels) },
    { name: "xl/workbook.xml", data: encoder.encode(workbook) },
    { name: "xl/_rels/workbook.xml.rels", data: encoder.encode(workbookRels) },
    { name: "xl/styles.xml", data: encoder.encode(styles) },
    ...sheetXmls.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, data: encoder.encode(sheet) })),
  ]);
}
