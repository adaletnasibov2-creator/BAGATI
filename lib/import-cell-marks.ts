/**
 * PRODUCT-ENTRY-P1: how the import wizard tells the server what Excel did to a cell, and where the cell is.
 * Pure (no React, no database): used in the browser (components/vendor-import.tsx) and by lib/product-import.ts.
 *
 * The wizard reads the file in the browser; the server only receives row texts. So, in the copy of the rows it SENDS
 * (the loaded table, the preview and the error report keep the seller's own texts):
 * - a price / discount / stock / low-stock / code cell that holds a NUMBER SHOWN AS A DATE becomes markDate("12.05.2026")
 *   -> refused with E1 (never repaired: "12.5" and "12.05" both give 12 May);
 * - a price / discount cell stored as a number becomes markNumber("17.991") -> read exactly (dot decimal, no thousands),
 *   rounded to 2 decimals with E5 when needed;
 * - an empty cell under a merged range (any chosen column) becomes MERGED_MARK -> refused with E14;
 * - every row gets ROW_CELLS_KEY = its Excel row number and the column letter of each chosen field -> errors start with
 *   E3 ("D5 xanası, “Qiymət (AZN)”: ").
 * Marks start with U+E000 (a private-use character Excel never writes). A mark typed by hand only gives the same
 * refusal; the row number and letters are used for message text only.
 */
import type { ImportTableCells } from "@/lib/catalog-import-file";
import { normalizeCatalogImageSku } from "@/lib/catalog-image-archive";

// Written as a char code so the source stays plain ASCII (the character itself is invisible).
export const CELL_MARK = String.fromCharCode(0xe000);
export const MERGED_MARK = `${CELL_MARK}merged`;
const DATE_PREFIX = `${CELL_MARK}date:`;
const NUMBER_PREFIX = `${CELL_MARK}number:`;
export const markDate = (text: string) => `${DATE_PREFIX}${text}`;
export const markNumber = (value: string) => `${NUMBER_PREFIX}${value}`;

export type CellMark = { kind: "date"; text: string } | { kind: "number"; value: string } | { kind: "merged" };

export function readCellMark(value: unknown): CellMark | null {
  if (typeof value !== "string" || !value.startsWith(CELL_MARK)) return null;
  if (value === MERGED_MARK) return { kind: "merged" };
  if (value.startsWith(DATE_PREFIX)) return { kind: "date", text: value.slice(DATE_PREFIX.length).slice(0, 40) };
  if (value.startsWith(NUMBER_PREFIX)) return { kind: "number", value: value.slice(NUMBER_PREFIX.length).slice(0, 40) };
  return null;
}

/** The reserved row key with the cell positions (like the wizard's "__bagati_import_image_urls" column). */
export const ROW_CELLS_KEY = "__bagati_cells";
/** `hidden` (PRODUCT-ENTRY-P2): the row is hidden in Excel -> refused with the approved hidden-row text. */
export type RowCells = { row: number; columns: Record<string, string>; hidden?: true };

const FIELD_KEYS = ["name", "sku", "description", "price", "discountPrice", "category", "groupCode", "colour", "size", "brand", "quantity", "lowStockThreshold", "images"];

export function encodeRowCells(cells: RowCells): string {
  return JSON.stringify(cells);
}

/** The row's cell positions, or null when absent or not well-formed (then errors have no E3 prefix). */
export function decodeRowCells(value: unknown): RowCells | null {
  if (typeof value !== "string" || value.length > 1024) return null;
  let data: unknown;
  try { data = JSON.parse(value); } catch { return null; }
  if (!data || typeof data !== "object") return null;
  const { row, columns, hidden } = data as { row?: unknown; columns?: unknown; hidden?: unknown };
  if (!Number.isInteger(row) || (row as number) < 1 || (row as number) > 1_048_576 || !columns || typeof columns !== "object" || Array.isArray(columns)) return null;
  const clean: Record<string, string> = {};
  for (const [field, letter] of Object.entries(columns as Record<string, unknown>)) {
    if (FIELD_KEYS.includes(field) && typeof letter === "string" && /^[A-Z]{1,3}$/.test(letter)) clean[field] = letter;
  }
  return { row: row as number, columns: clean, ...(hidden === true ? { hidden: true as const } : {}) };
}

// SIZE-2 S7a-3: also the group code and the size (Excel turns a size like 10-12 into 10 December outside Text columns).
const DATE_FIELDS = new Set(["price", "discountPrice", "quantity", "lowStockThreshold", "sku", "groupCode", "size"]);
const NUMBER_FIELDS = new Set(["price", "discountPrice"]);

/**
 * The rows to SEND for the chosen columns (`mapping`: field -> header; "" = not chosen). Without `cells` (an older
 * caller) the rows are returned unchanged.
 */
export function prepareImportRows(rows: readonly Record<string, string>[], cells: ImportTableCells | null | undefined, mapping: Readonly<Record<string, string>>): Record<string, string>[] {
  if (!cells) return rows.map((row) => ({ ...row }));
  const chosen = Object.entries(mapping).filter(([field, header]) => FIELD_KEYS.includes(field) && header);
  return rows.map((row, index) => {
    const copy: Record<string, string> = { ...row };
    const columns: Record<string, string> = {};
    for (const [field, header] of chosen) {
      const letter = cells.letters[header];
      if (letter) columns[field] = letter;
      const value = row[header] ?? "";
      if (cells.merged[index]?.includes(header) && !value.trim()) { copy[header] = MERGED_MARK; continue; }
      const date = cells.dates[index]?.[header];
      if (date && DATE_FIELDS.has(field)) { copy[header] = markDate(date); continue; }
      if (NUMBER_FIELDS.has(field) && value.trim() && cells.numeric[index]?.includes(header)) copy[header] = markNumber(value.trim());
    }
    const rowNumber = cells.rowNumbers[index];
    if (Number.isInteger(rowNumber)) copy[ROW_CELLS_KEY] = encodeRowCells({ row: rowNumber, columns, ...(cells.hidden?.[index] ? { hidden: true as const } : {}) });
    return copy;
  });
}

/**
 * Whole-file repeated product codes (the preview validates 100 rows per request, so the server sees only its chunk):
 * data-row index -> normalised code, for every occurrence after the first. Codes shown as dates are left to E1.
 */
export function repeatedCodeRows(rows: readonly Record<string, string>[], skuColumn: string | undefined, cells?: ImportTableCells | null): Map<number, string> {
  const repeated = new Map<number, string>();
  if (!skuColumn) return repeated;
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    if (cells?.dates[index]?.[skuColumn]) return;
    const code = normalizeCatalogImageSku(row[skuColumn] ?? "");
    if (!code) return;
    if (seen.has(code)) repeated.set(index, code);
    seen.add(code);
  });
  return repeated;
}
