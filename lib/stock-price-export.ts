/**
 * STOCK-PRICE-EXCEL-1: the seller's own list as a file to edit (C17, C18). One row per stock number buyers can see: a
 * product without sizes/colours on sale, else each size/colour that is on sale. Archived products are left out.
 *
 *  - .xlsx: code and ID are text cells. Price, discount and stock are NUMBERS in Text-formatted cells: formulas work on them
 *    in every Excel language, and a newly typed "12.05" stays text instead of becoming a date (PRODUCT-ENTRY-P1 E1).
 *  - CSV: UTF-8 with BOM, semicolons and decimal commas (Excel with Azerbaijani or Russian settings opens it in columns);
 *    a text that could start a formula gets an apostrophe, which the reader takes off again.
 * The price pair is the buyer's (lib/product-variants.ts): a size without its own price shows the product's.
 */
import type { PrismaClient } from "@prisma/client";
import { sanitizeCsvText } from "@/lib/admin-report-csv";
import { sortBySize } from "@/lib/size-order";
import { STOCK_PRICE_MAX_ROWS } from "@/lib/stock-price-file";
import { buyerPair } from "@/lib/stock-price-rules";
import { variantOptionsLabel } from "@/lib/stock-price-batch";
import { STOCK_PRICE_TEXT as T } from "@/lib/stock-price-text";
import { buildXlsxWorkbook, unzipEntry, zipStore, type XlsxCell } from "@/lib/xlsx-lite";

/** The reader refuses a sheet above 10 MB; a little less leaves room for what Excel adds. */
const MAX_SHEET_BYTES = 9.5 * 1024 * 1024;

export type StockPriceExportRow = { code: string; name: string; options: string; price: string; discount: string | null; quantity: number; id: string };

export async function loadStockPriceExport(db: Pick<PrismaClient, "product">, storeId: string): Promise<StockPriceExportRow[]> {
  const products = await db.product.findMany({
    where: { storeId, status: { not: "ARCHIVED" } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true, sku: true, name: true, price: true, discountPrice: true,
      inventory: { where: { variantId: null }, select: { quantity: true }, take: 1 },
      variants: {
        where: { isActive: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, sku: true, name: true, options: true, price: true, discountPrice: true, inventory: { select: { quantity: true }, take: 1 } },
      },
    },
  });
  return products.flatMap((product): StockPriceExportRow[] => {
    const row = (item: { id: string; code: string | null; options: string; quantity: number | undefined }, own: Parameters<typeof buyerPair>[1]): StockPriceExportRow => {
      const pair = buyerPair(product, own);
      return { id: item.id, code: item.code ?? "", name: product.name, options: item.options, price: pair.price.toFixed(2), discount: pair.discountPrice?.toFixed(2) ?? null, quantity: item.quantity ?? 0 };
    };
    if (!product.variants.length) return [row({ id: product.id, code: product.sku, options: "", quantity: product.inventory[0]?.quantity }, null)];
    return sortBySize(product.variants, (variant) => variant.options).map((variant) => row({ id: variant.id, code: variant.sku ?? product.sku, options: variantOptionsLabel(variant), quantity: variant.inventory[0]?.quantity }, variant));
  });
}

const csvCell = (value: string) => { const safe = sanitizeCsvText(value); return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };

export function buildStockPriceCsv(rows: readonly StockPriceExportRow[]): string {
  const lines = rows.map((row) => [row.code, row.name, row.options, row.price.replace(".", ","), row.discount?.replace(".", ",") ?? "", String(row.quantity), row.id]);
  return `\uFEFF${[T.headers, ...lines].map((line) => line.map(csvCell).join(";")).join("\r\n")}\r\n`;
}

/** Characters an Excel file cannot hold. */
const printable = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const WIDTHS = [20, 38, 28, 14, 22, 14, 30];
const WORKBOOK_PARTS = ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml"];
/** Columns D, E, F hold only numbers: the text cells of the writer become number cells with the same (Text) style. */
const NUMBER_CELL = /<c r="([DEF](?!1")\d+)" t="inlineStr" s="2"><is><t xml:space="preserve">(\d+(?:\.\d+)?)<\/t><\/is><\/c>/g;

/** The workbook, or null when the list is too long for one Excel file (A25: the CSV is offered instead). */
export async function buildStockPriceXlsx(rows: readonly StockPriceExportRow[]): Promise<Uint8Array | null> {
  if (rows.length > STOCK_PRICE_MAX_ROWS) return null;
  const cells = rows.map((row): XlsxCell[] => [printable(row.code), printable(row.name), printable(row.options), String(Number(row.price)), row.discount === null ? null : String(Number(row.discount)), String(row.quantity), row.id]);
  const columns = T.headers.map((header, index) => ({ header, width: WIDTHS[index], text: index !== 1 && index !== 2 }));
  const draft = buildXlsxWorkbook({ sheetName: T.sheetName, columns, rows: cells });
  const buffer = draft.buffer.slice(draft.byteOffset, draft.byteOffset + draft.byteLength) as ArrayBuffer;
  const sheetAt = WORKBOOK_PARTS.length - 1;
  const encoder = new TextEncoder();
  const parts: { name: string; data: Uint8Array }[] = [];
  for (const [index, name] of WORKBOOK_PARTS.entries()) {
    let xml: string | null;
    // The reader's own 10 MB limit per part answers "too long" as well.
    try { xml = await unzipEntry(buffer, name); } catch { return null; }
    if (xml === null) throw new Error(`missing ${name}`);
    parts.push({ name, data: encoder.encode(index === sheetAt ? xml.replace(NUMBER_CELL, '<c r="$1" s="2"><v>$2</v></c>') : xml) });
  }
  return parts[sheetAt].data.length > MAX_SHEET_BYTES ? null : zipStore(parts);
}
