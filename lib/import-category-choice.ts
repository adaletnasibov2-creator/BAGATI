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
