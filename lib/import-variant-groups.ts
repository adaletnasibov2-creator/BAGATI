/**
 * SIZE-2 S7a-3 (owner decision D1): several rows of an import file become ONE product with sizes and colours.
 *
 * The seller writes one row per size (or colour x size) and gives the rows the same "Qrup kodu". Name, price, category
 * and the other product fields come from the group's first row (a later row leaves them empty or repeats them); stock,
 * warning level and product code belong to each row's own variant. A row with a size or colour but no partner in the
 * file is a product with one variant. A row without size, colour and partner is a plain product, exactly as before.
 *
 * Two halves, both pure:
 *  - groupImportRows (browser): the whole file is known only there. It turns each group into one row whose reserved
 *    column IMPORT_VARIANTS_COLUMN holds the members' raw cells, so a group is never split between two requests.
 *  - readImportGroup (server, via parseImportVariants): reads those raw cells and makes every decision (format errors,
 *    I6-I9, spelling of sizes and colours). Nothing the browser concluded is trusted except which fields differ (I7),
 *    which can only refuse the sender's own row.
 * A file without the three columns never comes here.
 */
import {
  importCellPrefix, importExcelDateError, IMPORT_MERGED_CELL_ERROR, IMPORT_STOCK_FORMAT_ERROR, IMPORT_STOCK_RANGE_ERROR, IMPORT_THRESHOLD_ERROR,
  looksLikeDateText, parseImportInteger, parseImportNumberCell, parseImportPrice,
} from "@/lib/catalog-import-values";
import { IMPORT_FIELD_HEADERS, IMPORT_GROUP_FIELDS, type ImportFieldKey } from "@/lib/catalog-import-mapping";
import { matchCatalogImagesToRows, type CatalogArchiveImage } from "@/lib/catalog-image-archive";
import { decodeRowCells, readCellMark, ROW_CELLS_KEY } from "@/lib/import-cell-marks";
import { PRODUCT_ENTRY_P2_TEXT } from "@/lib/product-entry-p2-text";
import { sortSizes } from "@/lib/size-order";
import { cleanOptionValue, normaliseColourValue, normaliseSizeValue } from "@/lib/size-values";
import { isWellFormedSku, normalizeSku } from "@/lib/sku-normalization";
import { combinationKey, DEFAULT_COLOUR_KEY, DEFAULT_SIZE_KEY, isColourKey, isSizeKey } from "@/lib/variant-matrix";

/** Owner-approved texts (SIZE-2 report section 4). */
export const IMPORT_GROUP_TEXT = {
  /** I6 */
  duplicate: (value: string) => `Bu qrupda eyni ölçü və rəng iki dəfə yazılıb: ${value}.`,
  /** I7 */
  fieldDiffers: (field: string) => `Qrupun sətirlərində ${field} fərqlidir. Birinci sətirdəki ilə eyni yazın və ya boş saxlayın.`,
  /** I8 (warning) */
  unknownSize: (value: string) => `Ölçü siyahıda yoxdur: ${value}. Yazıldığı kimi saxlanılacaq.`,
  /** I9 */
  stockMissing: "Ölçünün stoku yazılmayıb. Stok yoxdursa 0 yazın.",
  /** I10 */
  sizes: (list: string) => `Ölçülər: ${list}`,
  colours: (list: string) => `Rənglər: ${list}`,
} as const;

/** The reserved column the wizard fills (like "__bagati_import_image_urls"); mapped to the server's `variants` field. */
export const IMPORT_VARIANTS_COLUMN = "__bagati_import_variants";
/** One more than an import row may hold (50): enough for the server to refuse a bigger group without receiving it all. */
const MAX_SENT_MEMBERS = 51;
const PRODUCT_FIELDS = ["name", "description", "price", "discountPrice", "category", "brand", "images"] as const satisfies readonly ImportFieldKey[];
const MEMBER_FIELDS = ["groupCode", "colour", "size", "sku", "quantity", "lowStockThreshold"] as const satisfies readonly ImportFieldKey[];

type Row = Record<string, string>;
type Mapping = Readonly<Record<string, string>>;

// ------------------------------------------------------------------------------------------------------ browser half

/** The columns the server knows (the three group fields are the wizard's own). Unchosen fields stay "" as before. */
export function serverImportMapping(mapping: Mapping): Record<string, string> {
  return Object.fromEntries(Object.entries(mapping).filter(([field]) => !(IMPORT_GROUP_FIELDS as readonly string[]).includes(field)));
}

export function hasGroupColumns(mapping: Mapping): boolean {
  return IMPORT_GROUP_FIELDS.some((field) => Boolean(mapping[field]));
}

export type GroupedImportRows = {
  /** The rows to send: plain rows unchanged, each group as one row at its first member's place. */
  rows: Row[];
  /** Per sent row: the indexes of its rows in the file (one for a plain row). */
  sources: number[][];
  /** The mapping to send. */
  mapping: Record<string, string>;
};

const isFilled = (value: string) => readCellMark(value) !== null || cleanOptionValue(value) !== "";
const textOf = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase("az-AZ");

function amountOf(value: string): number | null {
  const mark = readCellMark(value);
  if (mark) return mark.kind === "number" ? parseImportNumberCell(mark.value)?.value ?? null : null;
  return parseImportPrice(value);
}

/** The same value for the seller: 20 and "20,00", any letter case, any spaces. */
function sameProductCell(field: string, first: string, later: string): boolean {
  if (field === "price" || field === "discountPrice") {
    const left = amountOf(first), right = amountOf(later);
    if (left !== null && right !== null) return left === right;
  }
  return textOf(first) === textOf(later);
}

/** `prepared` = prepareImportRows(rows, cells, mapping): the marked copy, in file order. */
export function groupImportRows(prepared: readonly Row[], mapping: Mapping): GroupedImportRows {
  const cell = (row: Row, field: string) => (mapping[field] ? row[mapping[field]] ?? "" : "");
  const groupKey = (row: Row): string | null => {
    const raw = cell(row, "groupCode"), mark = readCellMark(raw);
    if (mark) return mark.kind === "merged" ? null : normalizeSku(mark.kind === "date" ? mark.text : mark.value);
    return normalizeSku(cleanOptionValue(raw));
  };
  const keys = prepared.map(groupKey);
  const members = new Map<string, number[]>();
  keys.forEach((key, index) => {
    if (!key) return;
    const group = members.get(key);
    if (group) group.push(index);
    else members.set(key, [index]);
  });

  const rows: Row[] = [], sources: number[][] = [];
  let grouped = false;
  prepared.forEach((row, index) => {
    const key = keys[index];
    const group = key ? members.get(key)! : [index];
    if (group[0] !== index) return;
    sources.push(group);
    // A covered (merged) group cell is kept as a variant row, so the server can refuse it (E14) instead of importing a
    // size as its own product.
    const isVariantRow = group.length > 1 || isFilled(cell(row, "size")) || isFilled(cell(row, "colour")) || readCellMark(cell(row, "groupCode"))?.kind === "merged";
    if (!isVariantRow) { rows.push(row); return; }
    grouped = true;
    const copy: Row = { ...row };
    for (const field of MEMBER_FIELDS) if (mapping[field]) copy[mapping[field]] = "";
    copy[IMPORT_VARIANTS_COLUMN] = encodeGroup(group.map((member) => prepared[member]), mapping);
    rows.push(copy);
  });
  const sent = serverImportMapping(mapping);
  return { rows, sources, mapping: grouped ? { ...sent, variants: IMPORT_VARIANTS_COLUMN } : sent };
}

/** Member cells as short lists: [Excel row, colour, size, code, stock, level, hidden, differing fields, group cell mark]. */
function encodeGroup(members: readonly Row[], mapping: Mapping): string {
  const first = members[0];
  const letters = decodeRowCells(first[ROW_CELLS_KEY])?.columns ?? {};
  const raw = (row: Row, field: string, max: number) => (mapping[field] ? row[mapping[field]] ?? "" : "").slice(0, max);
  const differing = new Set<string>();
  const list = members.slice(0, MAX_SENT_MEMBERS).map((row, index) => {
    const position = decodeRowCells(row[ROW_CELLS_KEY]);
    const differs = index === 0 ? [] : PRODUCT_FIELDS.filter((field) => {
      const later = mapping[field] ? row[mapping[field]] ?? "" : "";
      // Empty (also because the cell is merged with the one above): the first row's value applies.
      if (readCellMark(later)?.kind === "merged" || !later.trim()) return false;
      return !sameProductCell(field, first[mapping[field]] ?? "", later);
    });
    differs.forEach((field) => differing.add(field));
    const groupCell = raw(row, "groupCode", 60);
    return [
      position?.row ?? 0, raw(row, "colour", 120), raw(row, "size", 120), raw(row, "sku", 120), raw(row, "quantity", 60), raw(row, "lowStockThreshold", 60),
      position?.hidden ? 1 : 0, differs.join(","), readCellMark(groupCell) ? groupCell : "",
    ];
  });
  const cols = Object.fromEntries(["name", ...MEMBER_FIELDS, ...differing].flatMap((field) => (mapping[field] ? [[field, [letters[field] ?? "", mapping[field].slice(0, 120)]]] : [])));
  return JSON.stringify({ group: 1, cols, rows: list });
}

/**
 * The photo ZIP for grouped rows: a photo named after any member's code, or after the product name, belongs to the whole
 * product. Returned `rowIndex` = index of the SENT row. The name repeated on a group's later rows is not a second product.
 */
export function matchCatalogImagesToGroups(entries: readonly CatalogArchiveImage[], rows: readonly Row[], sources: readonly (readonly number[])[], skuColumn: string | undefined, nameColumn: string | undefined) {
  // Runs on every render of the wizard: nothing to match without photos.
  if (!entries.length) return matchCatalogImagesToRows([], [], skuColumn, nameColumn);
  const owner = new Map<number, number>();
  sources.forEach((group, index) => group.forEach((source) => owner.set(source, index)));
  const view = rows.map((row, index) => (nameColumn && sources[owner.get(index) ?? -1]?.[0] !== index ? { ...row, [nameColumn]: "" } : row));
  const result = matchCatalogImagesToRows(entries, view, skuColumn, nameColumn);
  return { ...result, matches: result.matches.map((match) => ({ ...match, rowIndex: owner.get(match.rowIndex) ?? match.rowIndex })) };
}

/** Failed SENT rows -> the rows of the file (every member of a failed group, so the seller can fix and send it again). */
export function sourceRowFailures<T extends { rowNumber: number }>(failures: readonly T[], sources: readonly (readonly number[])[] | null): T[] {
  if (!sources) return [...failures];
  return failures.flatMap((failure) => (sources[failure.rowNumber - 1] ?? []).map((source) => ({ ...failure, rowNumber: source + 1 })));
}

const PREVIEW_VALUES = 6;

/** I10: "Ölçülər: S, M, L · Rənglər: Qara" (at most 6 values each, then "…"); "" without size and colour. */
export function importChoicesText(variants: unknown): string {
  if (!Array.isArray(variants)) return "";
  const collect = (isKey: (key: string) => boolean) => [...new Set(variants.flatMap((variant) => {
    const options = (variant as { options?: unknown } | null)?.options;
    return options && typeof options === "object" ? Object.entries(options).filter(([key]) => isKey(key)).map(([, value]) => String(value ?? "").trim()) : [];
  }).filter(Boolean))];
  const list = (values: string[]) => values.slice(0, PREVIEW_VALUES).join(", ") + (values.length > PREVIEW_VALUES ? "…" : "");
  const sizes = sortSizes(collect(isSizeKey)), colours = collect(isColourKey);
  return [sizes.length ? IMPORT_GROUP_TEXT.sizes(list(sizes)) : "", colours.length ? IMPORT_GROUP_TEXT.colours(list(colours)) : ""].filter(Boolean).join(" · ");
}

// ------------------------------------------------------------------------------------------------------- server half

export type ImportGroupVariant = { name: string; options: Record<string, string>; sku: string | null; quantity: number; lowStockThreshold: number; price: null; discountPrice: null; images: string[] };
export type ImportGroup = {
  variants: ImportGroupVariant[];
  errors: string[];
  warnings: string[];
  /** The members' codes with their cell prefix, for the checks against the store and the rest of the file. */
  codes: { code: string; prefix: string }[];
};

/** A group cell (see groupImportRows) -> its variants and messages; null when the value is not a group. */
export function readImportGroup(data: unknown): ImportGroup | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { group, cols, rows } = data as { group?: unknown; cols?: unknown; rows?: unknown };
  if (group !== 1 || !Array.isArray(rows) || !rows.length) return null;
  const columns = cols && typeof cols === "object" && !Array.isArray(cols) ? cols as Record<string, unknown> : {};
  const errors: string[] = [], warnings: string[] = [], codes: ImportGroup["codes"] = [];
  const seen = new Set<string>();

  const variants = rows.slice(0, MAX_SENT_MEMBERS).map((entry, index): ImportGroupVariant => {
    const cells: unknown[] = Array.isArray(entry) ? entry : [];
    const text = (position: number) => (typeof cells[position] === "string" || typeof cells[position] === "number" ? String(cells[position]) : "");
    const excelRow = Number.isInteger(cells[0]) && (cells[0] as number) > 0 ? cells[0] as number : null;
    const prefix = (field: string) => {
      const column = columns[field];
      if (!excelRow || !Array.isArray(column) || typeof column[0] !== "string" || typeof column[1] !== "string" || !/^[A-Z]{1,3}$/.test(column[0])) return "";
      return importCellPrefix(`${column[0]}${excelRow}`, column[1].slice(0, 120));
    };
    const fail = (field: string, message: string) => { errors.push(`${prefix(field)}${message}`); };
    /** The cell's text; null = refused (a date Excel made, or an empty merged cell), already reported. */
    const read = (field: string, position: number): string | null => {
      const raw = text(position), mark = readCellMark(raw);
      if (mark?.kind === "merged") { fail(field, IMPORT_MERGED_CELL_ERROR); return null; }
      if (mark?.kind === "date") { fail(field, importExcelDateError(mark.text)); return null; }
      return (mark ? mark.value : raw).trim();
    };
    const readWhole = (field: string, position: number, whenEmpty: number | string, formatError: string, rangeError: string): number => {
      const value = read(field, position);
      if (value === null) return 0;
      if (!value) { if (typeof whenEmpty === "number") return whenEmpty; fail(field, whenEmpty); return 0; }
      if (looksLikeDateText(value)) { fail(field, importExcelDateError(value)); return 0; }
      const parsed = parseImportInteger(value);
      if (parsed === null) { fail(field, formatError); return 0; }
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 1_000_000) { fail(field, rangeError); return 0; }
      return parsed;
    };

    if (index > 0 && cells[6] === 1) fail("name", PRODUCT_ENTRY_P2_TEXT.hiddenRow);
    if (text(8)) read("groupCode", 8);
    for (const field of PRODUCT_FIELDS) if (text(7).split(",").includes(field)) fail(field, IMPORT_GROUP_TEXT.fieldDiffers(IMPORT_FIELD_HEADERS[field]));

    const colourText = read("colour", 1), sizeText = read("size", 2);
    const colour = normaliseColourValue(colourText), size = normaliseSizeValue(sizeText);
    if (!size.known) warnings.push(IMPORT_GROUP_TEXT.unknownSize(size.value));
    const options: Record<string, string> = { ...(colour ? { [DEFAULT_COLOUR_KEY]: colour } : {}), ...(size.value ? { [DEFAULT_SIZE_KEY]: size.value } : {}) };
    const name = Object.values(options).join(" / ");
    if (name && colourText !== null && sizeText !== null) {
      const key = combinationKey(options);
      if (seen.has(key)) fail(size.value ? "size" : "colour", IMPORT_GROUP_TEXT.duplicate(name));
      seen.add(key);
    }

    const code = read("sku", 3);
    if (code !== null && !isWellFormedSku(code)) fail("sku", "Məhsul kodu yanlışdır");
    const sku = normalizeSku(code);
    if (sku) codes.push({ code: sku, prefix: prefix("sku") });

    return {
      name, options, sku,
      quantity: readWhole("quantity", 4, IMPORT_GROUP_TEXT.stockMissing, IMPORT_STOCK_FORMAT_ERROR, IMPORT_STOCK_RANGE_ERROR),
      lowStockThreshold: readWhole("lowStockThreshold", 5, 5, IMPORT_THRESHOLD_ERROR, IMPORT_THRESHOLD_ERROR),
      price: null, discountPrice: null, images: [],
    };
  });
  return { variants, errors: [...new Set(errors)], warnings: [...new Set(warnings)], codes };
}
