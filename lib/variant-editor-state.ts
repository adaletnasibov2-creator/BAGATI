/**
 * Pure state of the "Rəng, ölçü və stok" block (components/vendor-variant-matrix-editor.tsx). Client-safe (no server
 * imports). Builds on lib/variant-matrix.ts; the payload is the hidden `variants` JSON the create / edit routes accept.
 * SELLER-VARIANTS-2 made the colour x size model; VARIANTS-UX-1 commit 5 changed three things:
 *  - a new option has NO stock until it is typed (its own field, or the one number for all): an empty one is null and the
 *    form refuses it (D4); a saved option shows its saved stock;
 *  - a combination that does not exist ("yoxdur") is simply not sent; a saved one is switched off, never deleted. So a
 *    product with a missing combination (for example from an Excel group) opens in the simple form too;
 *  - the sizes are kept in order (S, M, L / 38, 40). Saved values are never rewritten.
 */
import { presentStockQuantity } from "@/lib/stock-quantity";
import { variantPriceValue } from "@/lib/product-entry-p3";
import {
  buildVariants, combinationKey, DEFAULT_COLOUR_KEY, DEFAULT_SIZE_KEY, isColourKey, isSizeKey, MAX_VARIANTS_PER_PRODUCT, normalizeVariantText, toPayloadRow,
  type BuildError, type ExistingVariant, type FlaggedPhoto, type VariantPayloadRow,
} from "@/lib/variant-matrix";
import { sortSizes } from "@/lib/variant-size-sets";

/** What the seller typed in a row (kept as text so an empty field stays empty). */
export type RowText = { quantity?: string; threshold?: string; price?: string; discountPrice?: string; sku?: string };

export type SimpleState = {
  colourKey: string;
  sizeKey: string;
  colours: string[];
  sizes: string[];
  colourPhotos: Record<string, string[]>;
  /** Grid rows first (colour-major; a row without id that is off = a combination that does not exist), then saved rows outside the grid (off). */
  rows: VariantPayloadRow[];
  /** Typed values per row, keyed by rowKey. */
  text: Record<string, RowText>;
  /** The one number for all (V13): the stock of every unsaved option that has no own typed stock. */
  same: string;
  /** Saved ids this editor switched off because their colour/size was removed (switched on again if re-added). */
  autoOff: string[];
  flaggedPhotos: FlaggedPhoto[];
};

export type EditorStart = { mode: "simple"; state: SimpleState } | { mode: "advanced"; initial: ExistingVariant[] };

export const EMPTY_STATE: SimpleState = { colourKey: DEFAULT_COLOUR_KEY, sizeKey: DEFAULT_SIZE_KEY, colours: [], sizes: [], colourPhotos: {}, rows: [], text: {}, same: "", autoOff: [], flaggedPhotos: [] };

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

const same = (left: string, right: string) => normalizeVariantText(left) === normalizeVariantText(right);
const unique = (values: string[]) => values.reduce<string[]>((list, value) => (list.some((item) => same(item, value)) ? list : [...list, value]), []);

/** The one colour key and / or one size key all rows use; null when a row has no option, another option or a second spelling. */
function axisKeys(rows: readonly VariantPayloadRow[]): { colourKey: string | null; sizeKey: string | null } | null {
  let colourKey: string | null = null, sizeKey: string | null = null;
  for (const row of rows) {
    const keys = Object.keys(row.options);
    if (!keys.length) return null;
    for (const key of keys) {
      if (isColourKey(key) && (colourKey ?? key) === key) colourKey = key;
      else if (isSizeKey(key) && (sizeKey ?? key) === key) sizeKey = key;
      else return null;
    }
  }
  return { colourKey, sizeKey };
}

/**
 * Saved variants -> the simple state, or the advanced editor with the same variants.
 * Colours and sizes come from the switched-on rows. A combination of them without a row is "yoxdur"; saved rows outside
 * the grid (a removed colour or size) are kept aside, switched off, and come back when their colour / size is added again.
 * Every saved row off (VARIANTS-FIX-1 F1: the product has no options any more): the block starts empty and the rows wait aside.
 * Advanced: other options (memory, material), two spellings of an option name, options on only some rows, the same
 * combination twice, different photos for the sizes of one colour, or more than 100 combinations.
 */
export function startEditor(initial: ExistingVariant[]): EditorStart {
  if (!initial.length) return { mode: "simple", state: EMPTY_STATE };
  const advanced: EditorStart = { mode: "advanced", initial };
  const rows = initial.map(toPayloadRow), keys = axisKeys(rows);
  if (!keys || new Set(rows.map(rowKey)).size !== rows.length) return advanced;
  const colourKey = keys.colourKey ?? DEFAULT_COLOUR_KEY, sizeKey = keys.sizeKey ?? DEFAULT_SIZE_KEY;
  const active = rows.filter((row) => row.isActive);
  const shape = (row: VariantPayloadRow) => `${colourKey in row.options}:${sizeKey in row.options}`;
  if (active.some((row) => shape(row) !== shape(active[0]))) return advanced;
  const colours = unique(active.flatMap((row) => (colourKey in row.options ? [row.options[colourKey]] : [])));
  const sizes = sortSizes(unique(active.flatMap((row) => (sizeKey in row.options ? [row.options[sizeKey]] : []))));
  const isIn = (row: VariantPayloadRow) => active.length > 0 && shape(row) === shape(active[0])
    && (!colours.length || colours.some((colour) => same(colour, row.options[colourKey]))) && (!sizes.length || sizes.some((size) => same(size, row.options[sizeKey])));
  const grid = rows.filter(isIn), aside = rows.filter((row) => !isIn(row) && row.id);
  // The photos belong to a colour (or to the product when it has only sizes).
  const photoGroups = new Map<string, VariantPayloadRow[]>();
  for (const row of active.length ? grid : rows) {
    const colour = colourKey in row.options ? (colours.find((item) => same(item, row.options[colourKey])) ?? row.options[colourKey]) : "";
    photoGroups.set(colour, [...(photoGroups.get(colour) ?? []), row]);
  }
  if ([...photoGroups.values()].some((group) => group.some((row) => row.images.join("\n") !== group[0].images.join("\n")))) return advanced;
  const colourPhotos = Object.fromEntries([...photoGroups].map(([colour, group]) => [colour, [...group[0].images]]));
  const state = { ...EMPTY_STATE, colourKey, sizeKey, colours, sizes, colourPhotos, autoOff: aside.flatMap((row) => (row.id ? [row.id] : [])) };
  if (!active.length) return { mode: "simple", state: { ...state, rows: aside.map((row) => ({ ...row, isActive: false })) } };
  const built = buildVariants({ colours, sizes, colourKey, sizeKey, previousRows: [...grid, ...aside], isOwnedImage: () => true });
  if (!built.ok) return advanced;
  const known = new Set(grid.map(rowKey));
  return { mode: "simple", state: { ...state, rows: built.rows.map((row) => (row.id || known.has(rowKey(row)) ? row : { ...row, isActive: false })) } };
}

export const gridSize = (colours: string[], sizes: string[]) => (colours.length || sizes.length ? Math.max(colours.length, 1) * Math.max(sizes.length, 1) : 0);
export const gridRows = (state: SimpleState) => state.rows.slice(0, gridSize(state.colours, state.sizes));

/**
 * Applies new colours / sizes / photos. Saved rows whose colour or size was removed are switched off (and switched on again
 * if it comes back); unsaved rows just go. With no colour and no size left, only the saved rows remain, all switched off.
 */
export function rebuild(state: SimpleState, change: Partial<Pick<SimpleState, "colours" | "sizes" | "colourPhotos">>, storeId: string): { ok: true; state: SimpleState } | { ok: false; error: BuildError } {
  const colours = change.colours ?? state.colours, sizes = change.sizes ? sortSizes(change.sizes) : state.sizes, colourPhotos = change.colourPhotos ?? state.colourPhotos;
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

/** Saved switched-on options that the change would hide: the seller is asked first (the existing question). */
export function hidesSavedOptions(before: SimpleState, after: SimpleState): boolean {
  const on = new Set(after.rows.filter((row) => row.id && row.isActive).map((row) => row.id));
  return before.rows.some((row) => row.id && row.isActive && !on.has(row.id));
}

/** V15: this combination does not exist (or exists again, with its colour's photos). A saved option is switched off / on; an unsaved one is just not sent. */
export function setMissing(state: SimpleState, key: string, missing: boolean, storeId: string): SimpleState {
  const next = { ...state, rows: state.rows.map((row) => (rowKey(row) === key && row.isActive === missing ? { ...row, isActive: !missing } : row)) };
  const built = rebuild(next, {}, storeId);
  return built.ok ? built.state : next;
}

/** The stock field of an option: what was typed, else the saved stock, else (a new option) the one number for all. `key`: its rowKey, when known. */
export const stockText = (state: Pick<SimpleState, "text" | "same">, row: VariantPayloadRow, key = rowKey(row)) => state.text[key]?.quantity ?? (row.id ? String(row.quantity) : state.same);

/** V30 "Hamısına yaz": the number goes into every option of the grid, the saved ones too. */
export function writeStockToAll(state: SimpleState): SimpleState {
  const text = { ...state.text };
  for (const row of gridRows(state)) if (row.isActive) text[rowKey(row)] = { ...text[rowKey(row)], quantity: state.same };
  return { ...state, text };
}

export type OptionPayloadRow = Omit<VariantPayloadRow, "quantity" | "lowStockThreshold" | "price" | "discountPrice"> & { quantity: number | null; lowStockThreshold: number | null; price: number | null | string; discountPrice: number | null | string };

/**
 * Rows -> the hidden `variants` JSON. PRODUCT-ENTRY-P3: typed prices are read with the form price rules; a text that is not
 * a price stays text, so the form refuses it. A switched-off saved row goes back exactly as it was saved.
 */
export function payloadRows(state: Pick<SimpleState, "rows" | "text" | "same">): OptionPayloadRow[] {
  const price = (value: string | undefined, saved: number | null) => (value === undefined ? saved : variantPriceValue(value));
  return state.rows.filter((row) => row.id || row.isActive).map((row) => {
    // One key per row: this runs on every typed digit, for up to 100 options.
    const text = row.isActive ? state.text[rowKey(row)] ?? {} : {};
    const quantity = text.quantity ?? (row.id ? String(row.quantity) : state.same);
    return {
      ...(row.id ? { id: row.id } : {}),
      name: row.name.trim(),
      sku: text.sku === undefined ? row.sku : text.sku.trim() || null,
      options: row.options,
      isActive: row.isActive,
      price: price(text.price, row.price),
      discountPrice: price(text.discountPrice, row.discountPrice),
      images: row.images,
      quantity: row.isActive ? presentStockQuantity(quantity) : row.quantity,
      lowStockThreshold: text.threshold === undefined ? row.lowStockThreshold : presentStockQuantity(text.threshold),
    };
  });
}

/**
 * VARIANTS-FIX-1 F1: does the product sell in options? Only switched-on variants count: a product whose variants were
 * all switched off has no options. Used by both editors.
 */
export function hasActiveVariants(variants: ReadonlyArray<{ isActive?: boolean | null }>): boolean {
  return variants.some((variant) => variant.isActive !== false);
}

/**
 * SIZE-1 S4 + VARIANTS-FIX-1: a NEW product, when "needs a size" changes (the category was chosen or changed). "open" only
 * when the seller has not answered the question by hand; "close" only for a block that opened by itself and is empty.
 * The edit form never runs this: there the answer follows the saved variants.
 */
export function sizeAutoOpenChange(input: { requiresSize: boolean; enabled: boolean; autoOpened: boolean; hadActive: boolean; userChose: boolean; anyActiveRow: boolean }): "open" | "close" | null {
  if (input.userChose) return null;
  if (input.requiresSize && !input.enabled && !input.hadActive) return "open";
  if (!input.requiresSize && input.autoOpened && !input.anyActiveRow) return "close";
  return null;
}

/** Simple -> advanced: the advanced editor starts from these rows (its `initial` shape), nothing lost; an empty stock stays empty. */
export function toAdvancedInitial(state: Pick<SimpleState, "rows" | "text" | "same">): ExistingVariant[] {
  return payloadRows(state).map(({ quantity, lowStockThreshold, ...row }) => ({ ...row, inventory: [{ ...(quantity === null ? {} : { quantity }), ...(lowStockThreshold === null ? {} : { lowStockThreshold }) }] }));
}

/** A row of the advanced form (every value as typed). */
export type AdvancedRow = { id?: string; name: string; sku: string; options: Record<string, string>; isActive: boolean; price: string; discountPrice: string; images: string[]; quantity: string; threshold: string };

/**
 * VARIANTS-UX-1 commit 7 (V31): advanced -> simple with everything that was typed, or null when the options do not fit the
 * simple form (memory, material, different photos for the sizes of one colour ...). `saved`: the variants as loaded.
 */
export function fromAdvanced(rows: readonly AdvancedRow[], saved: readonly ExistingVariant[]): SimpleState | null {
  const start = startEditor(rows.filter((row) => row.id || row.isActive).map((row) => {
    const held = row.id ? saved.find((variant) => variant.id === row.id) : undefined;
    const shared = { name: row.name, options: row.options, isActive: row.isActive, images: row.images };
    return held ? { ...held, ...shared } : { ...shared, ...(row.id ? { id: row.id } : {}) };
  }));
  if (start.mode !== "simple") return null;
  const text = Object.fromEntries(rows.filter((row) => row.isActive).map((row) => [rowKey(row), { quantity: row.quantity, threshold: row.threshold, price: row.price, discountPrice: row.discountPrice, sku: row.sku }]));
  return { ...start.state, text };
}

export { MAX_VARIANTS_PER_PRODUCT };
