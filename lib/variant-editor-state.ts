/**
 * SELLER-VARIANTS-2: pure state helpers for the simple colour x size editor (components/vendor-variant-matrix-editor.tsx).
 * Client-safe (no server imports). Builds on lib/variant-matrix.ts; the payload is EXACTLY the hidden `variants` JSON the
 * current editor (components/vendor-variant-editor.tsx) sends and the create / edit routes accept.
 */
import { presentStockQuantity } from "@/lib/stock-quantity";
import { variantPriceValue } from "@/lib/product-entry-p3";
import {
  buildVariants, combinationKey, normalizeVariantText, parseVariants, toPayloadRow, MAX_VARIANTS_PER_PRODUCT,
  type BuildError, type ExistingVariant, type FlaggedPhoto, type VariantPayloadRow,
} from "@/lib/variant-matrix";

/** What the seller typed in a row (kept as text so an empty field stays empty; converted like the old editor). */
export type RowText = { quantity?: string; threshold?: string; price?: string; discountPrice?: string; sku?: string };

export type SimpleState = {
  colourKey: string;
  sizeKey: string;
  colours: string[];
  sizes: string[];
  colourPhotos: Record<string, string[]>;
  /** Grid rows first (colour-major), then saved rows that are no longer in the grid (switched off). */
  rows: VariantPayloadRow[];
  /** Typed values per row, keyed by rowKey. */
  text: Record<string, RowText>;
  /** Saved ids this editor switched off because their colour/size was removed (switched on again if re-added). */
  autoOff: string[];
  flaggedPhotos: FlaggedPhoto[];
};

export type EditorStart = { mode: "simple"; state: SimpleState } | { mode: "advanced"; initial: ExistingVariant[] };

export const rowKey = (row: Pick<VariantPayloadRow, "options" | "name">) => combinationKey(row.options, row.name);

/** This store's uploads: local `/uploads/vendors/<storeId>/<file>` or a CDN link whose path holds `/vendors/<storeId>/<file>`. The server checks again. */
export function isOwnedStoreImage(storeId: string, url: string): boolean {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(storeId)) return false;
  const file = /^[a-f0-9-]+\.(?:jpg|png|webp)$/i;
  const tail = (path: string, prefix: string) => path.startsWith(prefix) && file.test(path.slice(prefix.length));
  if (url.startsWith("/")) return tail(url, `/uploads/vendors/${storeId}/`);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.search || parsed.hash) return false;
    const at = parsed.pathname.indexOf(`/vendors/${storeId}/`);
    return at >= 0 && tail(parsed.pathname.slice(at), `/vendors/${storeId}/`);
  } catch { return false; }
}

/**
 * Saved variants -> the simple editor state, or the advanced editor (today's) with the same variants.
 * A product the simple editor saved after a colour or size was removed has switched-off rows outside the grid (e.g. Qara/L
 * and Ağ/L off, no Mavi/L). It still opens in simple mode: colours and sizes come from the switched-on rows, and the
 * switched-off rows outside that grid stay as leftovers (switched on again if their colour/size is added back). Only when
 * those leftovers are all off and use just the colour/size keys; anything else opens the advanced editor as before.
 */
export function startEditor(initial: ExistingVariant[]): EditorStart {
  // VARIANTS-FIX-1 F1: every saved variant is switched off (the box was unticked and saved). The product has no options
  // any more, so the block starts empty: no chips, nothing in the grid. The switched-off rows are kept aside (all of
  // them in autoOff) so choosing the same colour / size again reuses the saved row (same id, code, photos and stock)
  // instead of creating a second one. Rows the simple editor cannot read stay in the advanced editor, as before.
  if (initial.length && !hasActiveVariants(initial)) {
    const dormant = parseVariants(initial);
    if (dormant.mode !== "simple") return { mode: "advanced", initial };
    const rows = dormant.rows.map((row) => ({ ...row, isActive: false }));
    return { mode: "simple", state: { colourKey: dormant.colourKey, sizeKey: dormant.sizeKey, colours: [], sizes: [], colourPhotos: dormant.colourPhotos, rows, text: {}, autoOff: rows.flatMap((row) => (row.id ? [row.id] : [])), flaggedPhotos: [] } };
  }
  const parsed = parseVariants(initial);
  if (parsed.mode === "simple") return { mode: "simple", state: simpleState(parsed, [], []) };
  const active = initial.filter((variant) => variant.isActive !== false);
  if (!active.length || active.length === initial.length) return { mode: "advanced", initial };
  const probe = parseVariants(active);
  if (probe.mode !== "simple") return { mode: "advanced", initial };
  const inGridValue = (list: string[], value: string | undefined) => value !== undefined && list.some((item) => normalizeVariantText(item) === normalizeVariantText(value));
  const allowed = new Set([probe.colourKey, probe.sizeKey]);
  const grid: ExistingVariant[] = [], leftovers: ExistingVariant[] = [];
  for (const variant of initial) {
    const options = toPayloadRow(variant).options;
    const keys = Object.keys(options);
    const inGrid = keys.every((key) => allowed.has(key))
      && (!probe.colours.length || inGridValue(probe.colours, options[probe.colourKey]))
      && (!probe.sizes.length || inGridValue(probe.sizes, options[probe.sizeKey]))
      && keys.length === (probe.colours.length ? 1 : 0) + (probe.sizes.length ? 1 : 0);
    (inGrid ? grid : leftovers).push(variant);
  }
  if (leftovers.some((variant) => variant.isActive !== false || !variant.id || Object.keys(toPayloadRow(variant).options).some((key) => !allowed.has(key)))) return { mode: "advanced", initial };
  const parsedGrid = parseVariants(grid);
  if (parsedGrid.mode !== "simple" || parsedGrid.colourKey !== probe.colourKey || parsedGrid.sizeKey !== probe.sizeKey) return { mode: "advanced", initial };
  const tail = leftovers.map(toPayloadRow);
  return { mode: "simple", state: simpleState(parsedGrid, tail, tail.map((row) => row.id!)) };
}

function simpleState(parsed: Extract<ReturnType<typeof parseVariants>, { mode: "simple" }>, tail: VariantPayloadRow[], autoOff: string[]): SimpleState {
  return { colourKey: parsed.colourKey, sizeKey: parsed.sizeKey, colours: parsed.colours, sizes: parsed.sizes, colourPhotos: parsed.colourPhotos, rows: [...parsed.rows, ...tail], text: {}, autoOff, flaggedPhotos: [] };
}

export const gridSize = (colours: string[], sizes: string[]) => (colours.length || sizes.length ? Math.max(colours.length, 1) * Math.max(sizes.length, 1) : 0);

/**
 * Applies new colours / sizes / photos. Saved rows whose colour or size was removed are switched off (and switched on again
 * if it comes back); unsaved rows just go. With no colour and no size left, only the saved rows remain, all switched off.
 */
export function rebuild(state: SimpleState, change: Partial<Pick<SimpleState, "colours" | "sizes" | "colourPhotos">>, storeId: string): { ok: true; state: SimpleState } | { ok: false; error: BuildError } {
  const colours = change.colours ?? state.colours, sizes = change.sizes ?? state.sizes, colourPhotos = change.colourPhotos ?? state.colourPhotos;
  const autoOff = new Set(state.autoOff);
  if (!colours.length && !sizes.length) {
    const rows = state.rows.filter((row) => row.id).map((row) => {
      if (row.isActive) autoOff.add(row.id!);
      return { ...row, isActive: false };
    });
    return { ok: true, state: { ...state, colours, sizes, colourPhotos, rows, autoOff: [...autoOff], flaggedPhotos: [] } };
  }
  const built = buildVariants({ colours, sizes, colourKey: state.colourKey, sizeKey: state.sizeKey, colourPhotos, previousRows: state.rows, isOwnedImage: (url) => isOwnedStoreImage(storeId, url) });
  if (!built.ok) return built;
  const inGrid = gridSize(colours, sizes);
  const wasActive = new Map(state.rows.filter((row) => row.id).map((row) => [row.id!, row.isActive]));
  const rows = built.rows.map((row, index) => {
    if (!row.id) return row;
    if (index < inGrid && autoOff.has(row.id)) { autoOff.delete(row.id); return { ...row, isActive: true }; }
    if (index >= inGrid && wasActive.get(row.id)) autoOff.add(row.id);
    return row;
  });
  return { ok: true, state: { ...state, colours, sizes, colourPhotos, rows, autoOff: [...autoOff], flaggedPhotos: built.flaggedPhotos } };
}

/** Saved rows of this colour (or size) that are on: removing it needs the seller's confirmation. */
export function savedActiveRowsWith(state: SimpleState, axis: "colour" | "size", value: string): number {
  const key = axis === "colour" ? state.colourKey : state.sizeKey;
  return state.rows.filter((row) => row.id && row.isActive && row.options[key] === value).length;
}

/**
 * PRODUCT-ENTRY-P3: typed prices are read with the form price rules ("12,50" and "12.50"; "1,250" refused). A text that
 * is not a price stays text in the JSON, so the form refuses it with E7 (before, "12,50" became NaN and then null).
 */
const textNumber = (value: string | undefined, fallback: number | null) => (value === undefined ? fallback : variantPriceValue(value));

/** Rows -> the hidden `variants` JSON, converted exactly like the old editor (stock via presentStockQuantity, empty price = null). */
export function payloadRows(state: Pick<SimpleState, "rows" | "text">): Array<Omit<VariantPayloadRow, "quantity" | "lowStockThreshold" | "price" | "discountPrice"> & { quantity: number | null; lowStockThreshold: number | null; price: number | null | string; discountPrice: number | null | string }> {
  return state.rows.map((row) => {
    const text = state.text[rowKey(row)] ?? {};
    return {
      ...(row.id ? { id: row.id } : {}),
      name: row.name.trim(),
      sku: text.sku === undefined ? row.sku : text.sku.trim() || null,
      options: row.options,
      isActive: row.isActive,
      price: textNumber(text.price, row.price),
      discountPrice: textNumber(text.discountPrice, row.discountPrice),
      images: row.images,
      quantity: text.quantity === undefined ? row.quantity : presentStockQuantity(text.quantity),
      lowStockThreshold: text.threshold === undefined ? row.lowStockThreshold : presentStockQuantity(text.threshold),
    };
  });
}

/** "Hamısına eyni stok": the same stock text on every grid row (not on switched-off leftovers). */
export function applyStockToAll(state: SimpleState, value: string): SimpleState {
  const text = { ...state.text };
  for (const row of state.rows.slice(0, gridSize(state.colours, state.sizes))) text[rowKey(row)] = { ...text[rowKey(row)], quantity: value };
  return { ...state, text };
}

const sameValue = (left: string, right: string) => normalizeVariantText(left) === normalizeVariantText(right);

/** SIZE-1 S4 "Hamısını seç": the list plus every value of one preset group it does not have yet (order kept). */
export function withAllValues(list: readonly string[], group: readonly string[]): string[] {
  const out = [...list];
  for (const value of group) if (!out.some((item) => sameValue(item, value))) out.push(value);
  return out;
}

/** The values of `list` that belong to one preset group (as stored in the list). */
export function selectedInGroup(list: readonly string[], group: readonly string[]): string[] {
  return list.filter((item) => group.some((value) => sameValue(item, value)));
}

/**
 * SIZE-1 S4 "Seçilənləri sil": the list without the group's selected values, except those `keep` returns true for
 * (a saved, switched-on value whose removal the seller did not confirm). Values outside the group always stay.
 */
export function withoutGroupValues(list: readonly string[], group: readonly string[], keep: (value: string) => boolean = () => false): string[] {
  return list.filter((item) => !group.some((value) => sameValue(item, value)) || keep(item));
}

/**
 * SIZE-1 S4: the hidden `variantsEnabled` value. In a size category the block opens by itself; if the seller then
 * chose nothing, the form sends exactly what it sent before (false: no variants), so saving an old product never
 * starts failing. A block the seller opened by hand sends `enabled` as before.
 */
/**
 * VARIANTS-FIX-1 F1: does the product sell in options? Only switched-on variants count: a product whose variants were
 * all switched off (box unticked and saved) has no options, so the box opens unticked. Used by both editors.
 */
export function hasActiveVariants(variants: ReadonlyArray<{ isActive?: boolean | null }>): boolean {
  return variants.some((variant) => variant.isActive !== false);
}

/**
 * SIZE-1 S4 + VARIANTS-FIX-1: what the block does when "needs a size" changes (the category changed, or the create form
 * starts in a size category). "open" only when the seller has not touched the box in this form, it is closed and the
 * product has no switched-on saved variant; "close" only for a block that opened by itself and has no switched-on row.
 * Once the seller ticks or unticks the box by hand it is never changed for them again (owner, 2026-12-05: an unticked
 * box must STAY unticked). The edit form does not run this at start (the box follows the saved variants there).
 */
export function sizeAutoOpenChange(input: { requiresSize: boolean; enabled: boolean; autoOpened: boolean; hadActive: boolean; userChose: boolean; anyActiveRow: boolean }): "open" | "close" | null {
  if (input.userChose) return null;
  if (input.requiresSize && !input.enabled && !input.hadActive) return "open";
  if (!input.requiresSize && input.autoOpened && !input.anyActiveRow) return "close";
  return null;
}

/**
 * SIZE-1 S4 + VARIANTS-FIX-1: `payloadRows` is the number of SWITCHED-ON rows (a block opened by itself in a size
 * category with nothing chosen, or with only the old switched-off rows, still sends "no variants").
 */
export function submittedVariantsEnabled(input: { enabled: boolean; autoOpened: boolean; payloadRows: number }): boolean {
  if (!input.enabled) return false;
  return !(input.autoOpened && input.payloadRows === 0);
}

/** Simple -> advanced: today's editor starts from these rows (its `initial` shape), nothing lost. */
export function toAdvancedInitial(state: Pick<SimpleState, "rows" | "text">): ExistingVariant[] {
  // The old editor reads stock from inventory[0] (an empty typed field becomes 0 / 5 there, as its own defaults).
  return payloadRows(state).map(({ quantity, lowStockThreshold, ...row }) => ({ ...row, inventory: [{ quantity: quantity ?? 0, lowStockThreshold: lowStockThreshold ?? 5 }] }));
}

export { MAX_VARIANTS_PER_PRODUCT };
