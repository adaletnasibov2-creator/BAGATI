/**
 * PRODUCT-FORM-SIMPLE-2: owner-approved texts T2-T4 (2026-12-16), word for word, and the "what this product has" summary at the top
 * of the product page (seller and admin). T1, the block's title "Rəng, ölçü və stok", is V1 in lib/variants-ux-text.ts.
 * Pinned by scripts/product-form-simple-2.test.ts. Pure: no database, no React.
 *
 * The summary reads the SAVED product (the page's loaded data), never the form: switched-off options are left out, and every
 * number comes from lib/stock-level.ts productStockSummary (never a sum of `product.inventory`, which also holds the rows of
 * switched-off options and the first stock of a product with options).
 */
import { productStockSummary, type StockRow } from "@/lib/stock-level";
import { oldestFirst } from "@/lib/variant-editor-state";
import { isColourKey, isSizeKey } from "@/lib/variant-matrix";
import { sameColour, sameSize, sortSizes } from "@/lib/variant-size-sets";

export const PRODUCT_FORM_SIMPLE_2_TEXT = {
  /** T2: a new product in a category that needs a size, no size tapped yet: stands where the number boxes come. */
  sizesFirst: "Ölçüləri seçin, sonra hər ölçünün sayını yazın.",
  /** T3: title of the summary at the top of the product page; the lines and the existing S12 "Cəmi N ədəd" follow. */
  contentsTitle: "Bu məhsulda var:",
  /** T4: the summary of a product without colour and size. */
  plain: (total: number) => `Rəngi və ölçüsü yoxdur. Cəmi ${total} ədəd`,
} as const;

type SummaryVariant = { id?: string; name?: string | null; createdAt?: unknown; isActive?: boolean | null; options?: unknown; inventory?: readonly StockRow[] | null };
export type ContentsProduct = { inventory?: readonly StockRow[] | null; variants?: readonly SummaryVariant[] | null };
/** `plain`: no option on sale (T4). `options`: one line per colour (or one line of sizes, or one line per option). */
export type ProductContents = { kind: "plain"; total: number } | { kind: "options"; lines: string[]; total: number };

const DASH = " – ";
const record = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].trim() !== ""));
};

export function productContents(product: ContentsProduct): ProductContents {
  // The buyer page's order (oldest option first), so the first colour here is the main colour of the form.
  const active = oldestFirst((product.variants ?? []).filter((variant) => variant.isActive !== false));
  const total = productStockSummary({ inventory: product.inventory, variants: product.variants?.map((variant) => ({ id: variant.id, isActive: variant.isActive !== false, inventory: variant.inventory })) }).quantity;
  if (!active.length) return { kind: "plain", total };
  const items = active.map((variant) => {
    const options = record(variant.options), keys = Object.keys(options);
    return { variant, options, keys, quantity: productStockSummary({ variants: [{ id: variant.id, isActive: true, inventory: variant.inventory ?? [] }] }).quantity };
  });
  const colourKey = items.flatMap((item) => item.keys).find(isColourKey);
  const sizeKey = items.flatMap((item) => item.keys).find(isSizeKey);
  // Only colour and size (the simple block's options): grouped by colour, sizes in the usual order. Anything else (memory,
  // material, an option without values): one line per option with its saved name.
  const simple = items.every((item) => item.keys.length > 0 && item.keys.every((key) => key === colourKey || key === sizeKey));
  if (!simple) return { kind: "options", total, lines: items.map((item) => `${(item.variant.name ?? "").trim() || Object.values(item.options).join(" / ")}${DASH}${item.quantity}`) };
  const groups: { colour: string | null; entries: { size: string | null; quantity: number }[] }[] = [];
  for (const item of items) {
    const colour = colourKey ? item.options[colourKey] ?? null : null;
    let group = groups.find((entry) => (entry.colour === null ? colour === null : colour !== null && sameColour(entry.colour, colour)));
    if (!group) { group = { colour, entries: [] }; groups.push(group); }
    group.entries.push({ size: sizeKey ? item.options[sizeKey] ?? null : null, quantity: item.quantity });
  }
  const lines = groups.map(({ colour, entries }) => {
    const sized = entries.filter((entry) => entry.size !== null), unsized = entries.filter((entry) => entry.size === null);
    const order = sortSizes(sized.map((entry) => entry.size as string));
    const place = (size: string) => order.findIndex((item) => sameSize(item, size));
    const parts = [...[...sized].sort((left, right) => place(left.size as string) - place(right.size as string)).map((entry) => `${entry.size}${DASH}${entry.quantity}`), ...unsized.map((entry) => String(entry.quantity))];
    if (colour === null) return parts.join(", ");
    return sized.length ? `${colour}: ${parts.join(", ")}` : `${colour}${DASH}${unsized.reduce((sum, entry) => sum + entry.quantity, 0)}`;
  });
  return { kind: "options", total, lines };
}
