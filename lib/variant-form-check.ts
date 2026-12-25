/**
 * VARIANTS-UX-1 commit 4: the checks and the summary of the "Rəng, ölçü və stok" block, worked out from the rows the form
 * is about to send (the hidden `variants` JSON), so the red fields, the message and the request can never disagree.
 * Pure (no React, no database). The server still checks everything again.
 */
import { IMPORT_PRICE_FORMAT_ERROR } from "@/lib/catalog-import-values";
import { hasDuplicateNormalizedSkus, normalizeSku } from "@/lib/sku-normalization";
import { presentStockQuantity } from "@/lib/stock-quantity";
import { unevenOptionErrors } from "@/lib/uneven-options";
import { isColourKey, isSizeKey, optionRecord } from "@/lib/variant-matrix";
import { sameColour, sameSize, sortSizes } from "@/lib/variant-size-sets";
import { VARIANTS_SIMPLE_TEXT } from "@/lib/variants-simple-text";
import { VARIANTS_UX_TEXT } from "@/lib/variants-ux-text";

/** One row of the hidden `variants` JSON (price: a text when it is not readable). */
export type OptionRow = {
  id?: string; options?: unknown; isActive?: boolean; sku?: string | null; price?: number | string | null; discountPrice?: number | string | null;
  quantity?: number | null; lowStockThreshold?: number | null; images?: string[];
};
export type OptionField = "quantity" | "price" | "discountPrice" | "sku" | "lowStockThreshold";
export type OptionProblems = {
  /** Why the block cannot be saved (the first reason), or null. */
  text: string | null;
  /** V19 belongs to step 1. */
  sizeNeeded: boolean;
  /** The wrong fields per row (same order as the rows). */
  fields: ReadonlyArray<ReadonlySet<OptionField>>;
};

/** Existing texts of the two forms and the routes (unchanged). */
export const OPTION_CHECK_TEXT = {
  nothing: "Ən azı bir rəng və ya ölçü seçin.",
  discount: "Seçimin endirimli qiyməti onun əsas qiymətindən aşağı olmalıdır",
  code: "Məhsul və ya seçim kodu artıq istifadə olunur",
  threshold: "Az stok həddi tam ədəd olmalıdır.",
} as const;

/**
 * `needsSize`: a NEW product in a category that needs a size (owner, 2026-12-07: V19 also for a draft). A saved product
 * without a size can still be edited. Switched-off rows are not checked: they go back exactly as they were saved.
 */
export function optionProblems(rows: readonly OptionRow[], input: { mainPrice: number | null; needsSize: boolean }): OptionProblems {
  const on = rows.map((row) => row.isActive !== false);
  const fields = rows.map(() => new Set<OptionField>());
  const none = !on.some(Boolean);
  const sizeNeeded = input.needsSize && (none || rows.some((row, index) => on[index] && !Object.keys(optionRecord(row.options)).some(isSizeKey)));
  const codes = rows.map((row) => normalizeSku(row.sku));
  rows.forEach((row, index) => {
    if (!on[index]) return;
    if (presentStockQuantity(row.quantity) === null) fields[index].add("quantity");
    if (presentStockQuantity(row.lowStockThreshold) === null) fields[index].add("lowStockThreshold");
    if (typeof row.price === "string") fields[index].add("price");
    if (typeof row.discountPrice === "string") fields[index].add("discountPrice");
    const price = typeof row.price === "number" ? row.price : input.mainPrice;
    if (typeof row.discountPrice === "number" && typeof row.price !== "string" && price !== null && row.discountPrice >= price) fields[index].add("discountPrice");
    if (codes[index] && codes.filter((code) => code === codes[index]).length > 1) fields[index].add("sku");
  });
  const any = (field: OptionField) => fields.some((set) => set.has(field));
  const uneven: string | undefined = unevenOptionErrors(rows)[0];
  const unreadable = rows.some((row, index) => on[index] && (typeof row.price === "string" || typeof row.discountPrice === "string"));
  const text = sizeNeeded ? VARIANTS_UX_TEXT.sizeNeeded
    : none ? OPTION_CHECK_TEXT.nothing
      : uneven !== undefined ? uneven
      : any("quantity") ? VARIANTS_UX_TEXT.stockNeeded
        : unreadable ? IMPORT_PRICE_FORMAT_ERROR
          : any("discountPrice") ? OPTION_CHECK_TEXT.discount
            : any("lowStockThreshold") ? OPTION_CHECK_TEXT.threshold
              : hasDuplicateNormalizedSkus(rows.map((row) => row.sku)) ? OPTION_CHECK_TEXT.code : null;
  return { text, sizeNeeded, fields };
}

/**
 * VARIANTS-UX-1 commit 6: where a message of the server belongs. A message about options (or the plan's option limit) goes
 * to the block. "The product's or an option's code is taken" goes to the block only when an option has a code.
 */
export function optionErrorField(text: string, rows: readonly OptionRow[], enabled: boolean): "variants" | "sku" | null {
  if (!enabled || !/se.im|variant/i.test(text)) return null;
  return isCodeMessage(text) && !rows.some((row) => row.isActive !== false && normalizeSku(row.sku)) ? "sku" : "variants";
}
export const isCodeMessage = (text: string) => /\bkod|\bSKU/.test(text);

/** V19 and V20 stand next to their step inside the block, so the form does not repeat them under it. */
export const shownInBlock = (text: string) => text === VARIANTS_UX_TEXT.sizeNeeded || text === VARIANTS_UX_TEXT.stockNeeded;

export type OptionSummary = { count: number; /** "Qara, Ağ" and "S, M" (then any other option). */ parts: string[]; total: number; withoutPhoto: string[] };

/** S12 / V18: what the product will sell, from the switched-on rows. */
export function optionSummary(rows: readonly OptionRow[]): OptionSummary {
  const active = rows.filter((row) => row.isActive !== false).map((row) => ({ ...row, options: optionRecord(row.options) }));
  const names = [...new Set(active.flatMap((row) => Object.keys(row.options)))];
  const order = [...names.filter(isColourKey), ...names.filter(isSizeKey), ...names.filter((name) => !isColourKey(name) && !isSizeKey(name))];
  // Equal texts first (cheap), then the spellings: this runs after every typed digit, for up to 100 options.
  const unique = (name: string, same: (left: string, right: string) => boolean) => [...new Set(active.flatMap((row) => (row.options[name] === undefined ? [] : [row.options[name]])))]
    .reduce<string[]>((list, value) => (list.some((item) => same(item, value)) ? list : [...list, value]), []);
  const values = order.map((name) => (isSizeKey(name) ? sortSizes(unique(name, sameSize)) : unique(name, isColourKey(name) ? sameColour : (left, right) => left === right)));
  const colourName = order.find(isColourKey);
  const withPhoto = colourName === undefined ? [] : [...new Set(active.flatMap((row) => (row.images?.length && row.options[colourName] !== undefined ? [row.options[colourName]] : [])))];
  const withoutPhoto = colourName === undefined ? [] : values[order.indexOf(colourName)].filter((colour) => !withPhoto.some((item) => sameColour(item, colour)));
  return { count: active.length, parts: values.map((list) => list.join(", ")).filter(Boolean), total: active.reduce((sum, row) => sum + (presentStockQuantity(row.quantity) ?? 0), 0), withoutPhoto };
}

/** S12 as one text (the screen reader's copy; the page shows the same words); "" while nothing is on sale. */
export function summaryText(summary: OptionSummary): string {
  if (!summary.count) return "";
  return [VARIANTS_SIMPLE_TEXT.total(summary.total), ...(summary.withoutPhoto.length ? [VARIANTS_UX_TEXT.withoutPhoto(summary.withoutPhoto.join(", "))] : [])].join(". ");
}

/** VARIANTS-FIX-2 T4: publishing is refused when every switched-on option has a typed 0. */
export const allOptionsZero = (rows: readonly OptionRow[]) => {
  const active = rows.filter((row) => row.isActive !== false);
  return active.length > 0 && active.every((row) => presentStockQuantity(row.quantity) === 0);
};
