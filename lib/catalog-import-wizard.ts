/**
 * Small, pure pieces of the seller bulk-import wizard (IMPORT-FIX-1), kept here so they can be unit-tested in Node:
 * why the import button is disabled, the result summary, and the Azerbaijani .xlsx error report.
 */
import { PRODUCT_ENTRY_P2_TEXT } from "@/lib/product-entry-p2-text";
import { buildXlsxWorkbook, type XlsxColumn } from "@/lib/xlsx-lite";
import { SMALL_FIXES_2_TEXT } from "@/lib/small-fixes-2-text";

/**
 * The existing "N photos do not match" sentence and, when the names are known, PRODUCT-ENTRY-P2 F5a with the names
 * ("Uyğun gəlməyən şəkillər: K-9.jpg, K-1 (2).jpg").
 */
export function unmatchedPhotosText(count: number, names: readonly string[] = []): string {
  const sentence = `${count} ZIP şəkli cədvəldəki məhsul kodu və ya adı ilə uyğunlaşmır.`;
  return names.length ? `${sentence} ${PRODUCT_ENTRY_P2_TEXT.unmatchedPhotos(names.join(", "))}` : sentence;
}

/** Reasons reuse the texts the wizard already shows when the import is started anyway (components/vendor-import.tsx). */
export function importBlockReason(input: { validCount: number; archiveCount: number; unmatched: number; duplicates: number; skuOrNameMapped: boolean; unmatchedNames?: readonly string[] }): string | null {
  if (input.validCount === 0) return "İdxal üçün uyğun sətir yoxdur.";
  if (input.archiveCount > 0) {
    if (input.duplicates > 0) return "Təkrar məhsul kodu və ya adı var; şəkil uyğunluğu qeyri-müəyyəndir.";
    if (input.unmatched > 0) return unmatchedPhotosText(input.unmatched, input.unmatchedNames);
    if (!input.skuOrNameMapped) return "ZIP şəkillərini uyğunlaşdırmaq üçün məhsul kodu və ya məhsul adı sütununu seçin.";
  }
  return null;
}

/**
 * PRODUCT-ENTRY-P2: the photo-ZIP refusals that now name their real reason (F5b-F5f), or null for the other codes (the
 * wizard keeps its earlier texts for them). `filename` = the photo's name inside the ZIP.
 */
export function archiveFileErrorText(code: string, filename: string | null | undefined): string | null {
  if (code === "IMAGE_ARCHIVE_TOO_MANY_IMAGES") return PRODUCT_ENTRY_P2_TEXT.tooManyPhotos;
  if (!filename) return null;
  if (code === "IMAGE_ARCHIVE_FORMAT_UNSUPPORTED") return PRODUCT_ENTRY_P2_TEXT.photoFormat(filename);
  if (code === "IMAGE_ARCHIVE_FILENAME_INVALID") return PRODUCT_ENTRY_P2_TEXT.photoName(filename);
  if (code === "IMAGE_ARCHIVE_TOO_MANY_PRODUCT_IMAGES") return PRODUCT_ENTRY_P2_TEXT.photoOrder(filename);
  if (code === "IMAGE_ARCHIVE_IMAGE_TOO_LARGE") return PRODUCT_ENTRY_P2_TEXT.photoSize(filename);
  return null;
}

/** PRODUCT-ENTRY-P2: the admin import result link (F7) opens the store's drafts in the admin product list. */
export function adminStoreDraftsHref(storeId: string): string {
  return `/admin/products?storeId=${encodeURIComponent(storeId)}&status=DRAFT`;
}

export type ImportResultCounts = { created: number; updated: number; skipped: number; failed: number };

/** The result step's summary: new products are drafts; updated products keep their status. */
export function importResultLines(result: ImportResultCounts): string[] {
  // SMALL-FIXES-2 (E): the "added" line only when something was added (or nothing happened at all); E2 for the rows with
  // errors, also right for an update import (they were not written, not only "not added").
  const nothingElse = !result.updated && !result.skipped && !result.failed;
  return [
    ...(result.created || nothingElse ? [`${result.created} məhsul qaralama kimi əlavə olundu.`] : []),
    ...(result.updated ? [`${result.updated} məhsul yeniləndi; onların statusu dəyişmədi.`] : []),
    ...(result.skipped ? [`${result.skipped} sətir keçildi.`] : []),
    ...(result.failed ? [SMALL_FIXES_2_TEXT.failedRows(result.failed)] : []),
  ];
}

/** PRODUCT-ENTRY-P1 E12 (owner-approved): the products list has a bulk "Aktiv et" (PRODUCT-LIFECYCLE-1). */
export const IMPORT_PUBLISH_HINT = "Qaralamalar saytda görünmür. “Məhsullarım” bölməsində statusu “Qaralama” seçin, məhsulları işarələyin və “Aktiv et” düyməsini basın.";

const NO_REASON = "Nəticə məlumatı mövcud deyil.";

/** Row errors as plain text (the job stores a JSON list of messages). */
export function importErrorText(errors: unknown): string {
  const list = Array.isArray(errors) ? errors : errors === null || errors === undefined ? [] : [errors];
  const parts = list
    .map((item) => typeof item === "string" ? item : item && typeof item === "object" && typeof (item as { message?: unknown }).message === "string" ? (item as { message: string }).message : "")
    .map((text) => text.trim())
    .filter(Boolean);
  return parts.length ? parts.join("; ") : NO_REASON;
}

/** `excelRow` (SIZE-2 S7a-3): the real row in the file, for a job whose rows were grouped (its own numbers count products). */
export type ImportFailure = { rowNumber: number; errors: unknown; excelRow?: number };
/** `rowNumbers[i]` (SMALL-FIXES-2 E): the row number Excel shows for rows[i] (lib/catalog-import-file.ts cells). */
export type ImportSource = { headers: readonly string[]; rows: readonly Record<string, string>[]; rowNumbers?: readonly number[] };

export const ERROR_REPORT_FILENAME = "bagati-idxal-xetalari.xlsx";
export const ERROR_REPORT_SHEET = "Xətalı sətirlər";
export const ERROR_REPORT_COLUMN = "Xəta";
export const ERROR_REPORT_ROW_COLUMN = "Sətir";

function uniqueHeader(wanted: string, taken: readonly string[]) {
  const lower = new Set(taken.map((header) => header.toLocaleLowerCase("az")));
  if (!lower.has(wanted.toLocaleLowerCase("az"))) return wanted;
  for (let n = 2; ; n++) if (!lower.has(`${wanted} (${n})`.toLocaleLowerCase("az"))) return `${wanted} (${n})`;
}

/**
 * The error report as .xlsx.
 *
 * - With the seller's loaded file (`source`): the failed rows with ALL their original columns, in the original order,
 *   plus a last column "Xəta". The seller fixes the cells, deletes the "Xəta" column or leaves it (the wizard ignores
 *   unmapped columns), and uploads the same file again.
 * - Without it (an older job, or the page was reloaded), or when a row number does not fit the loaded file:
 *   "Sətir" (the line number in the original file, header = line 1) and "Xəta".
 *
 * `rowNumber` is the job's 1-based data-row number (lib/catalog-import-client.ts chunkCatalogImportRows).
 */
export function buildImportErrorReport(failures: readonly ImportFailure[], source: ImportSource | null): { bytes: Uint8Array; withSourceColumns: boolean } {
  const fits = Boolean(source && source.headers.length && failures.every((failure) => Number.isInteger(failure.rowNumber) && failure.rowNumber >= 1 && failure.rowNumber <= source.rows.length));
  const ordered = [...failures].sort((left, right) => left.rowNumber - right.rowNumber);
  if (fits && source) {
    const errorHeader = uniqueHeader(ERROR_REPORT_COLUMN, source.headers);
    // SMALL-FIXES-2 (E): a first column "Sətir" with the row number Excel shows, so the seller finds the row in the file.
    const rowHeader = uniqueHeader(ERROR_REPORT_ROW_COLUMN, [...source.headers, errorHeader]);
    const columns: XlsxColumn[] = [
      { header: rowHeader, width: 10 },
      ...source.headers.map((header) => ({ header, width: Math.min(40, Math.max(12, header.length + 4)), text: true })),
      { header: errorHeader, width: 60 },
    ];
    const rows = ordered.map((failure) => {
      const row = source.rows[failure.rowNumber - 1];
      const excelRow = source.rowNumbers?.[failure.rowNumber - 1] ?? failure.excelRow ?? failure.rowNumber + 1;
      return [excelRow, ...source.headers.map((header) => row[header] ?? ""), importErrorText(failure.errors)];
    });
    return { bytes: buildXlsxWorkbook({ sheetName: ERROR_REPORT_SHEET, columns, rows }), withSourceColumns: true };
  }
  const columns: XlsxColumn[] = [{ header: ERROR_REPORT_ROW_COLUMN, width: 10 }, { header: ERROR_REPORT_COLUMN, width: 80 }];
  const rows = ordered.map((failure) => [failure.excelRow ?? failure.rowNumber + 1, importErrorText(failure.errors)]);
  return { bytes: buildXlsxWorkbook({ sheetName: ERROR_REPORT_SHEET, columns, rows }), withSourceColumns: false };
}
