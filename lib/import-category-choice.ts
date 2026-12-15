/** IMPORT-EASY-1: the browser side of the category choice (pure; no server module is imported here). */
import { readCellMark } from "@/lib/import-cell-marks";

/** One request of the category check (the server's limits: lib/import-category-match.ts). */
export const CATEGORY_TEXTS_PER_REQUEST = 50;
const MAX_LENGTH = 200;

/** Every different category text of the file and how many rows have it. */
export function categoryTexts(rows: readonly Record<string, string>[], column: string): Map<string, number> {
  const counts = new Map<string, number>();
  if (!column) return counts;
  for (const row of rows) {
    const text = (row[column] ?? "").trim();
    if (text && text.length <= MAX_LENGTH) counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return counts;
}

/** The rows to send with the seller's confirmed choices in place of the file's category texts; other cells unchanged. */
export function withCategoryChoices(rows: Record<string, string>[], column: string | undefined, choices: Readonly<Record<string, string>>): Record<string, string>[] {
  if (!column || !Object.keys(choices).length) return rows;
  return rows.map((row) => {
    const text = row[column] ?? "";
    const chosen = readCellMark(text) ? undefined : Object.hasOwn(choices, text.trim()) ? choices[text.trim()] : undefined;
    return chosen ? { ...row, [column]: chosen } : row;
  });
}

/** SMALL-FOLLOWUPS-1: the reserved column with the one category the seller chose for a file without a category column. */
export const IMPORT_FILE_CATEGORY_COLUMN = "__bagati_import_category";

/**
 * One category for the whole file: only without a category column and only for new products. An update writes the category
 * it receives, so one category for an update file would move every existing product there (owner decision 2026-12-15).
 */
export function needsFileCategory(mapping: Readonly<Record<string, string>>, mode: string): boolean {
  return mode === "create" && !mapping.category;
}

/** What is sent, with the chosen category on every row like a filled column; the server checks it like any other category. */
export function withFileCategory(sent: { rows: Record<string, string>[]; mapping: Record<string, string> }, path: string): { rows: Record<string, string>[]; mapping: Record<string, string> } {
  return { rows: sent.rows.map((row) => ({ ...row, [IMPORT_FILE_CATEGORY_COLUMN]: path })), mapping: { ...sent.mapping, category: IMPORT_FILE_CATEGORY_COLUMN } };
}
