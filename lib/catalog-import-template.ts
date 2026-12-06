/**
 * The bulk-import templates offered in the seller import wizard (IMPORT-TEMPLATE-1).
 *
 * One header list and one sample row feed both files, so they always match the wizard's column guesses:
 *  - .xlsx (recommended): opens in Excel with separate columns and correct Azerbaijani letters in every locale.
 *  - .csv: UTF-8 with BOM, semicolon-separated. Excel on Azerbaijani / Turkish / most European Windows uses ";" as
 *    the list separator, so the columns split on opening there (a comma file opened as ONE column). The importer
 *    accepts comma, semicolon and tab files alike.
 */
import { buildXlsxWorkbookSheets, type XlsxCell, type XlsxColumn } from "@/lib/xlsx-lite";

export const CATALOG_TEMPLATE_HEADERS = [
  "Məhsulun adı",
  "Məhsul kodu (istəyə bağlı)",
  "Məhsulun təsviri",
  "Qiymət (AZN)",
  "Endirimli qiymət (AZN)",
  "Kateqoriya",
  // SIZE-2 S7a-3 (I1-I3): one row per size or colour; the rows of one product share the group code.
  "Qrup kodu (istəyə bağlı)",
  "Rəng (istəyə bağlı)",
  "Ölçü (istəyə bağlı)",
  "Brend",
  "Anbar qalığı",
  "Az stok xəbərdarlığı",
  "Şəkil ünvanları",
] as const;

/** The sample row's product name; a row still holding it is refused on import (PRODUCT-ENTRY-P1 E8). */
export const CATALOG_TEMPLATE_SAMPLE_NAME = "Nümunə məhsul";
/**
 * SIZE-2 D17: the group code of both sample rows. Letters only: Excel counts a code that ends in a number up when the
 * seller drags it down (seen in real Excel: Q-1, Q-2, Q-3), and then the sizes no longer belong to one product.
 */
export const CATALOG_TEMPLATE_SAMPLE_GROUP = "KOYNEK";
/**
 * Sample row (same values as the earlier CSV template). PRODUCT-ENTRY-P1: in the .xlsx file the numbers are written as
 * text, because their columns are Text columns (see buildCatalogTemplateXlsx).
 */
export const CATALOG_TEMPLATE_SAMPLE: readonly XlsxCell[] = [CATALOG_TEMPLATE_SAMPLE_NAME, null, "Məhsul haqqında qısa məlumat", 10, null, null, CATALOG_TEMPLATE_SAMPLE_GROUP, "Qara", "S", null, 0, 5, null];
/**
 * SIZE-2 S7a-3: the second sample row shows the same product in another size: only the group code, colour, size and stock
 * are needed. The name is repeated so that the row alone is refused as a sample too (E8).
 */
export const CATALOG_TEMPLATE_SAMPLE_SECOND: readonly XlsxCell[] = [CATALOG_TEMPLATE_SAMPLE_NAME, null, null, null, null, null, CATALOG_TEMPLATE_SAMPLE_GROUP, "Qara", "M", null, 0, 5, null];

export const CATALOG_TEMPLATE_SHEET_NAME = "Məhsullar";
export const CATALOG_TEMPLATE_XLSX_FILENAME = "bagati-product-import-template.xlsx";
export const CATALOG_TEMPLATE_CSV_FILENAME = "bagati-product-import-template.csv";
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const WIDTHS = [28, 24, 40, 14, 22, 22, 24, 20, 20, 16, 14, 22, 40];

function csvCell(value: XlsxCell, delimiter: string): string {
  const text = value === null ? "" : String(value);
  return /["\r\n]/.test(text) || text.includes(delimiter) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** UTF-8 BOM + semicolon-separated header and sample rows, CRLF line ends. */
export function buildCatalogTemplateCsv(): string {
  const line = (values: readonly XlsxCell[]) => values.map((value) => csvCell(value, ";")).join(";");
  return `﻿${line(CATALOG_TEMPLATE_HEADERS)}\r\n${line(CATALOG_TEMPLATE_SAMPLE)}\r\n${line(CATALOG_TEMPLATE_SAMPLE_SECOND)}\r\n`;
}

/** SELLER-UPLOAD-CHECK-1 N4: the second sheet of the template. */
export const CATALOG_TEMPLATE_CATEGORY_SHEET = "Kateqoriyalar";
/** SELLER-UPLOAD-CHECK-1 N5: its only column. */
export const CATALOG_TEMPLATE_CATEGORY_HEADER = "Kateqoriya (bu mətni kopyalayın)";

/**
 * SELLER-UPLOAD-CHECK-1 S3: the category values the import accepts, written as the seller should type them: "Üst > Alt"
 * for every active subcategory (under an active parent) and the plain name for an active top level WITHOUT active
 * subcategories (a top level that has subcategories only gives a warning). Parents in the given order, each followed by
 * its subcategories.
 */
export function importCategoryPaths(categories: ReadonlyArray<{ id: string; name: string; parentId: string | null }>): string[] {
  const tops = categories.filter((category) => !category.parentId);
  return tops.flatMap((top) => {
    const children = categories.filter((category) => category.parentId === top.id);
    return children.length ? children.map((child) => `${top.name} > ${child.name}`) : [top.name];
  });
}

/**
 * PRODUCT-ENTRY-P1: the Text-formatted columns of the template. Code (keeps 00123) and, proven with real Excel on an
 * Azerbaijani Windows, price, discount, stock and low stock: in a Text column "12.5" stays "12.5" instead of becoming
 * the date 12 May (a Number format does NOT prevent that).
 */
export const CATALOG_TEMPLATE_TEXT_COLUMNS = ["Məhsul kodu (istəyə bağlı)", "Qiymət (AZN)", "Endirimli qiymət (AZN)", "Qrup kodu (istəyə bağlı)", "Rəng (istəyə bağlı)", "Ölçü (istəyə bağlı)", "Anbar qalığı", "Az stok xəbərdarlığı"] as const;
/** PRODUCT-ENTRY-P1 E11: Excel's input message on the price and discount cells. */
export const CATALOG_TEMPLATE_PRICE_HINT = "Məsələn: 12,50";
/** PRODUCT-ENTRY-P1 E10: the instructions sheet (last tab); its lines are CATALOG_TEMPLATE_HELP_LINES. */
export const CATALOG_TEMPLATE_HELP_SHEET = "Necə doldurmalı";
/** SIZE-2 I4 (owner-approved): also shown on the wizard's first step. */
export const CATALOG_TEMPLATE_GROUP_HELP = "Məhsulun bir neçə ölçüsü və ya rəngi varsa, hər biri üçün ayrıca sətir yazın və bu sətirlərə eyni “Qrup kodu” verin. Ad, qiymət və kateqoriya qrupun birinci sətirindən götürülür.";

export const CATALOG_TEMPLATE_HELP_LINES = [
  "Hər sətir bir məhsuldur. Birinci sətirdəki sütun adlarını dəyişməyin.",
  CATALOG_TEMPLATE_GROUP_HELP,
  // SIZE-2 I5
  "Hər ölçünün stokunu öz sətirində “Anbar qalığı” sütununda yazın. Stok yoxdursa 0 yazın.",
  "Qiyməti belə yazın: 12,50 və ya 1250.",
  "Qiymət və stok sütunları mətn formatındadır ki, Excel rəqəmi tarixə çevirməsin. Formatı dəyişməyin.",
  "Kateqoriyanı “Kateqoriyalar” vərəqindən kopyalayın, məsələn “Qadın > Ayaqqabı”.",
  "Məhsul kodunu boş saxlasanız, sistem özü yaradacaq.",
  "Şəkilləri ZIP arxivi ilə yükləyin: fayl adı məhsul kodu olsun, məsələn K-1.jpg, K-1__2.jpg.",
] as const;

/**
 * The .xlsx template. Text columns: CATALOG_TEMPLATE_TEXT_COLUMNS; E11 on price and discount.
 * SELLER-UPLOAD-CHECK-1 S3: with `categoryPaths`, a second sheet "Kateqoriyalar" lists them and the sample row uses the
 * first subcategory path (else the first path). PRODUCT-ENTRY-P1: the instructions sheet (E10) is the last tab. The data
 * sheet stays the FIRST tab, so the reader still reads it.
 */
export function buildCatalogTemplateXlsx(categoryPaths: readonly string[] = []): Uint8Array {
  const textColumns: readonly string[] = CATALOG_TEMPLATE_TEXT_COLUMNS;
  const columns: XlsxColumn[] = CATALOG_TEMPLATE_HEADERS.map((header, index) => ({ header, width: WIDTHS[index], text: textColumns.includes(header) }));
  const sample = [...CATALOG_TEMPLATE_SAMPLE];
  const sampleCategory = categoryPaths.find((path) => path.includes(" > ")) ?? categoryPaths[0];
  if (sampleCategory) sample[CATALOG_TEMPLATE_HEADERS.indexOf("Kateqoriya")] = sampleCategory;
  const priceColumns = [CATALOG_TEMPLATE_HEADERS.indexOf("Qiymət (AZN)"), CATALOG_TEMPLATE_HEADERS.indexOf("Endirimli qiymət (AZN)")];
  const data = { sheetName: CATALOG_TEMPLATE_SHEET_NAME, columns, rows: [sample, [...CATALOG_TEMPLATE_SAMPLE_SECOND]], prompts: [{ columns: priceColumns, text: CATALOG_TEMPLATE_PRICE_HINT }] };
  const help = { sheetName: CATALOG_TEMPLATE_HELP_SHEET, columns: [{ header: CATALOG_TEMPLATE_HELP_SHEET, width: 110, text: true }], rows: CATALOG_TEMPLATE_HELP_LINES.map((line) => [line]) };
  if (!categoryPaths.length) return buildXlsxWorkbookSheets([data, help]);
  const list = { sheetName: CATALOG_TEMPLATE_CATEGORY_SHEET, columns: [{ header: CATALOG_TEMPLATE_CATEGORY_HEADER, width: 48, text: true }], rows: categoryPaths.map((path) => [path]) };
  return buildXlsxWorkbookSheets([data, list, help]);
}

/** A data: URL for a download link (the file is about 3 KB, plus the category list). */
export function catalogTemplateXlsxDataUrl(categoryPaths: readonly string[] = []): string {
  const bytes = buildCatalogTemplateXlsx(categoryPaths);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:${XLSX_MIME};base64,${btoa(binary)}`;
}
