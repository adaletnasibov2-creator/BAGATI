/**
 * Pure state of the "Rəng, ölçü və stok" block (components/vendor-variant-matrix-editor.tsx). Client-safe (no server
 * imports). Builds on lib/variant-matrix.ts; the payload is the hidden `variants` JSON the create / edit routes accept.
 * SELLER-VARIANTS-2 made the colour x size model. VARIANTS-SIMPLE-1, one number box per colour and size:
 *  - an empty box of a combination that is not on sale means "does not exist": it is not sent (a saved switched-off one goes
 *    back as it was saved). A typed number, also 0, puts it on sale. So a product with a missing combination (for example
 *    from an Excel group) opens here too;
 *  - a saved option on sale shows its saved stock; an emptied box is null and the form refuses it. A stock is never changed
 *    unless a number is typed;
 *  - a saved option whose colour or size was taken away is switched off, never deleted (hiddenOptions names it);
 *  - the sizes are kept in order (S, M, L / 38, 40). Saved values are never rewritten.
 */
import { presentStockQuantity } from "@/lib/stock-quantity";
import { variantPriceValue } from "@/lib/product-entry-p3";
import {
  buildVariants, combinationKey, DEFAULT_COLOUR_KEY, DEFAULT_SIZE_KEY, isColourKey, isSizeKey, MAX_VARIANTS_PER_PRODUCT, normalizeVariantText, toPayloadRow,
  type BuildError, type ExistingVariant, type FlaggedPhoto, type VariantPayloadRow,
} from "@/lib/variant-matrix";
import { sortBySize } from "@/lib/size-order";
import { sortSizes } from "@/lib/variant-size-sets";

/** What the seller typed in a row (kept as text so an empty field stays empty). */
export type RowText = { quantity?: string; threshold?: string; price?: string; discountPrice?: string; sku?: string };

export type SimpleState = {
  colourKey: string;
  sizeKey: string;
  colours: string[];
  /** Every size of the product (all colours together), in order. */
  sizes: string[];
  /** VARIANTS-FIX-2: each colour's own sizes, by its normalised name ("" = the product has no colour). Kept when a colour is taken away. */
  sizesOf: Record<string, string[]>;
  colourPhotos: Record<string, string[]>;
  /** Grid rows first (colour-major; which of them are on sale: rowOn), then saved rows outside the grid (off). */
  rows: VariantPayloadRow[];
  /** Typed values per row, keyed by rowKey. */
  text: Record<string, RowText>;
  /** Saved ids this editor switched off because their colour/size was removed (switched on again if re-added). */
  autoOff: string[];
  flaggedPhotos: FlaggedPhoto[];
};

export type EditorStart = { mode: "simple"; state: SimpleState } | { mode: "advanced"; initial: ExistingVariant[] };

export const EMPTY_STATE: SimpleState = { colourKey: DEFAULT_COLOUR_KEY, sizeKey: DEFAULT_SIZE_KEY, colours: [], sizes: [], sizesOf: {}, colourPhotos: {}, rows: [], text: {}, autoOff: [], flaggedPhotos: [] };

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

type Shape = Pick<SimpleState, "colours" | "sizes"> & Partial<Pick<SimpleState, "sizesOf">>;
/** The sizes of one colour ("" = the product has no colour). */
export const colourSizes = (state: Shape, colour: string): string[] => (state.sizesOf ? state.sizesOf[normalizeVariantText(colour)] ?? [] : state.sizes);
/** Every size once, in order. */
const allSizes = (colours: readonly string[], sizesOf: Record<string, string[]>) => sortSizes(unique((colours.length ? colours : [""]).flatMap((colour) => sizesOf[normalizeVariantText(colour)] ?? [])));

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
 * Colours and each colour's own sizes come from the switched-on rows; the other saved rows (a removed colour or size) are kept
 * aside, switched off, and come back when their colour / size is chosen again. VARIANTS-FIX-2: a product where one colour has
 * sizes and another has none opens here too (the form asks for the missing sizes).
 * Every saved row off (VARIANTS-FIX-1 F1: the product has no options any more): the block starts empty and the rows wait aside.
 * Advanced: other options (memory, material), two spellings of an option name, a size without a colour next to colours, one
 * colour with and without a size, the same
 * combination twice, different photos for the sizes of one colour, or more than 100 combinations.
 */
export function startEditor(initial: ExistingVariant[]): EditorStart {
  if (!initial.length) return { mode: "simple", state: EMPTY_STATE };
  const advanced: EditorStart = { mode: "advanced", initial };
  const rows = initial.map(toPayloadRow), keys = axisKeys(rows);
  if (!keys || new Set(rows.map(rowKey)).size !== rows.length) return advanced;
  const colourKey = keys.colourKey ?? DEFAULT_COLOUR_KEY, sizeKey = keys.sizeKey ?? DEFAULT_SIZE_KEY;
  const active = rows.filter((row) => row.isActive);
  if (active.some((row) => colourKey in row.options !== colourKey in active[0].options)) return advanced;
  const colours = unique(active.flatMap((row) => (colourKey in row.options ? [row.options[colourKey]] : [])));
  const sizesOf: Record<string, string[]> = {};
  for (const colour of colours.length ? colours : [""]) {
    const own = active.filter((row) => !colour || same(row.options[colourKey], colour)), sized = own.filter((row) => sizeKey in row.options);
    if (sized.length > 0 && sized.length < own.length) return advanced;
    sizesOf[normalizeVariantText(colour)] = sortSizes(unique(sized.map((row) => row.options[sizeKey])));
  }
  const sizes = allSizes(colours, sizesOf);
  const isIn = (row: VariantPayloadRow) => {
    if (!active.length || colourKey in row.options !== colours.length > 0) return false;
    const own = colours.length ? sizesOf[normalizeVariantText(row.options[colourKey])] : sizesOf[""];
    return own !== undefined && (own.length ? own.some((size) => sizeKey in row.options && same(size, row.options[sizeKey])) : !(sizeKey in row.options));
  };
  const grid = rows.filter(isIn), aside = rows.filter((row) => !isIn(row) && row.id);
  // The photos belong to a colour (or to the product when it has only sizes).
  const photoGroups = new Map<string, VariantPayloadRow[]>();
  for (const row of active.length ? grid : rows) {
    const colour = colourKey in row.options ? (colours.find((item) => same(item, row.options[colourKey])) ?? row.options[colourKey]) : "";
    photoGroups.set(colour, [...(photoGroups.get(colour) ?? []), row]);
  }
  if ([...photoGroups.values()].some((group) => group.some((row) => row.images.join("\n") !== group[0].images.join("\n")))) return advanced;
  const colourPhotos = Object.fromEntries([...photoGroups].map(([colour, group]) => [colour, [...group[0].images]]));
  const state = { ...EMPTY_STATE, colourKey, sizeKey, colours, sizes, sizesOf, colourPhotos, autoOff: aside.flatMap((row) => (row.id ? [row.id] : [])) };
  if (!active.length) return { mode: "simple", state: { ...state, rows: aside.map((row) => ({ ...row, isActive: false })) } };
  const built = buildVariants({ colours, sizes, sizesOf: (colour) => sizesOf[normalizeVariantText(colour)] ?? [], colourKey, sizeKey, previousRows: [...grid, ...aside], isOwnedImage: () => true });
  if (!built.ok) return advanced;
  return { mode: "simple", state: { ...state, rows: built.rows } };
}

/** How many options the chosen colours and sizes make. */
export const gridSize = (colours: string[], sizes: string[], sizesOf?: Record<string, string[]>) => (colours.length ? colours.reduce((sum, colour) => sum + Math.max(colourSizes({ colours, sizes, sizesOf }, colour).length, 1), 0) : sizes.length);
export const gridRows = (state: SimpleState) => state.rows.slice(0, gridSize(state.colours, state.sizes, state.sizesOf));

/**
 * Applies new colours / sizes / photos. Saved rows whose colour or size was removed are switched off (and switched on again
 * if it comes back); unsaved rows just go. With no colour and no size left, only the saved rows remain, all switched off.
 * `sizes`: for every chosen colour; `sizesOf`: for the named colours only. A new colour starts without sizes (T6); a
 * colour that was saved before starts with its saved sizes, and the first colour of a product that had only sizes takes them.
 */
export function rebuild(state: SimpleState, change: Partial<Pick<SimpleState, "colours" | "sizes" | "sizesOf" | "colourPhotos">>, storeId: string): { ok: true; state: SimpleState } | { ok: false; error: BuildError } {
  const colours = change.colours ?? state.colours, colourPhotos = change.colourPhotos ?? state.colourPhotos;
  const sizesOf = { ...state.sizesOf }, named = (colours.length ? colours : [""]).map(normalizeVariantText);
  for (const colour of named) sizesOf[colour] ??= unique(state.rows.flatMap((row) => (row.id && normalizeVariantText(row.options[state.colourKey] ?? "") === colour ? row.options[state.sizeKey] ?? [] : [])));
  if (!state.colours.length && colours.length && !sizesOf[named[0]].length) sizesOf[named[0]] = sizesOf[""] ?? [];
  if (change.sizes) for (const colour of named) sizesOf[colour] = change.sizes;
  for (const [colour, list] of Object.entries(change.sizesOf ?? {})) sizesOf[colour] = list;
  for (const colour of named) sizesOf[colour] = sortSizes(sizesOf[colour] ?? []);
  // Two equal sizes stay in the list, so buildVariants refuses them as before.
  const sizes = change.sizes ? sortSizes(change.sizes) : allSizes(colours, sizesOf);
  const autoOff = new Set(state.autoOff);
  if (!colours.length && !sizes.length) {
    const rows = state.rows.filter((row) => row.id).map((row) => {
      if (row.isActive) autoOff.add(row.id!);
      return { ...row, isActive: false };
    });
    return { ok: true, state: { ...state, colours, sizes, sizesOf, colourPhotos, rows, autoOff: [...autoOff], flaggedPhotos: [] } };
  }
  const built = buildVariants({ colours, sizes, sizesOf: (colour) => sizesOf[normalizeVariantText(colour)] ?? [], colourKey: state.colourKey, sizeKey: state.sizeKey, colourPhotos, previousRows: state.rows, isOwnedImage: (url) => isOwnedStoreImage(storeId, url) });
  if (!built.ok) return built;
  const inGrid = gridSize(colours, sizes, sizesOf);
  const wasActive = new Map(state.rows.filter((row) => row.id).map((row) => [row.id!, row.isActive]));
  const rows = built.rows.map((row, index) => {
    if (!row.id) return row;
    if (index < inGrid && autoOff.has(row.id)) { autoOff.delete(row.id); return { ...row, isActive: true }; }
    if (index >= inGrid && wasActive.get(row.id)) autoOff.add(row.id);
    return row;
  });
  return { ok: true, state: { ...state, colours, sizes, sizesOf, colourPhotos, rows, autoOff: [...autoOff], flaggedPhotos: built.flaggedPhotos } };
}

const typedStock = (state: Pick<SimpleState, "text">, key: string) => state.text[key]?.quantity ?? "";
/** Is this row of the grid on sale? A saved one until it is switched off; any other one as soon as a number is typed. */
export const rowOn = (state: Pick<SimpleState, "text">, row: VariantPayloadRow, key = rowKey(row)) => Boolean(row.id && row.isActive) || typedStock(state, key).trim() !== "";

/** The text of the number box: what was typed, else the saved stock of an option on sale, else empty. `key`: its rowKey, when known. */
export const stockText = (state: Pick<SimpleState, "text">, row: VariantPayloadRow, key = rowKey(row)) => state.text[key]?.quantity ?? (row.id && row.isActive ? String(row.quantity) : "");

/** Numbers typed (or written by a helper) into boxes. A combination that comes on sale this way gets the photos of its colour. */
export function typeStock(state: SimpleState, typed: Readonly<Record<string, string>>, storeId: string): SimpleState {
  const text = { ...state.text };
  for (const [key, quantity] of Object.entries(typed)) text[key] = { ...text[key], quantity };
  const next = { ...state, text };
  if (!gridRows(state).some((row) => { const key = rowKey(row); return key in typed && rowOn(next, row, key) && !rowOn(state, row, key); })) return next;
  const built = rebuild(next, {}, storeId);
  return built.ok ? built.state : next;
}

/** S4: the numbers of the first colour for the same sizes of every other colour; its empty boxes change nothing. */
export function copyFirstColour(state: SimpleState): Record<string, string> {
  const rows = gridRows(state), size = (row: VariantPayloadRow) => normalizeVariantText(row.options[state.sizeKey] ?? "");
  const width = Math.max(colourSizes(state, state.colours[0] ?? "").length, 1), first = rows.slice(0, width);
  return Object.fromEntries(rows.slice(width).flatMap((row) => {
    const from = first.find((item) => size(item) === size(row)), value = from ? stockText(state, from).trim() : "";
    return value ? [[rowKey(row), value]] : [];
  }));
}

/**
 * PRODUCT-FORM-SIMPLE-1: the saved options, oldest first (the order of the buyer's product page). The colour of the first one
 * that is on sale is the main colour: nothing marks it in the database. Options without a date (a copy) keep their order.
 */
export function oldestFirst<T extends { id?: string; createdAt?: unknown }>(list: readonly T[]): T[] {
  const time = (item: T) => Date.parse(String(item.createdAt));
  if (list.some((item) => Number.isNaN(time(item)))) return [...list];
  const byId = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
  return [...list].sort((left, right) => time(left) - time(right) || byId(left.id ?? "", right.id ?? ""));
}

/**
 * PRODUCT-FORM-SIMPLE-1: a tap on a colour of the main product (always `colours[0]`).
 *  - the main colour itself: taken away (the next colour, if there is one, becomes the main one);
 *  - a colour that already has a card: it becomes the main one, and the old main colour keeps its card;
 *  - any other colour: it replaces the main one and takes over its sizes. What was typed for options that were never saved goes along (numbers, prices,
 *    photos), so a wrong tap costs nothing. A saved option never hands its numbers on: it is named under the cards instead.
 */
export function setMainColour(state: SimpleState, colour: string, storeId: string): ReturnType<typeof rebuild> {
  const { colourKey, sizeKey } = state, main: string | undefined = state.colours[0], others = state.colours.slice(1);
  const at = state.colours.findIndex((item) => same(item, colour));
  if (at > 0) return rebuild(state, { colours: [state.colours[at], ...state.colours.filter((_, index) => index !== at)] }, storeId);
  const next: string | undefined = at === 0 ? undefined : colour;
  const colours = next === undefined ? others : [next, ...others];
  const savedWith = (value: string | undefined) => state.rows.some((row) => row.id && (value === undefined ? !(colourKey in row.options) : row.options[colourKey] !== undefined && same(row.options[colourKey], value)));
  // A colour that has (or was saved with) its own sizes keeps them.
  const own = colourSizes(state, main ?? ""), sizesOf = savedWith(next) || (next !== undefined && colourSizes(state, next).length) ? {} : { [normalizeVariantText(next ?? "")]: own };
  if (at === 0 && others.length > 0) return rebuild(state, { colours }, storeId);
  if (savedWith(main) || savedWith(next)) return rebuild(state, { colours, sizesOf }, storeId);
  const text = { ...state.text }, colourPhotos = { ...state.colourPhotos };
  const key = (value: string | undefined, size: string | undefined) => rowKey({ name: "", options: { ...(value === undefined ? {} : { [colourKey]: value }), ...(size === undefined ? {} : { [sizeKey]: size }) } });
  for (const size of own.length ? own : [undefined]) {
    const from = key(main, size), typed = text[from];
    if (typed === undefined) continue;
    delete text[from];
    text[key(next, size)] = typed;
  }
  if (main !== undefined && next !== undefined && colourPhotos[main]) { colourPhotos[next] = colourPhotos[main]; delete colourPhotos[main]; }
  return rebuild({ ...state, text }, { colours, colourPhotos, sizesOf: { [normalizeVariantText(next ?? "")]: own } }, storeId);
}

/** An option that was on sale when the page was opened and will not be after the save. */
export type HiddenOption = { id: string; name: string; options: Record<string, string>; stock: number; orders: number; /** Its colour (or size) is still chosen, only with other options now ("Qara" -> "Qara / S"): its stock is typed again. */ replaced: boolean; /** Nothing on sale stands for it any more. */ gone: boolean };
export type SavedOption = ExistingVariant & { createdAt?: unknown; _count?: { orderItems?: number } | null };

/** A row with more or fewer options that shares its colour or size with a saved one: "Qara / S" stands for the old "Qara". */
export function standsFor(other: Record<string, string>, saved: Record<string, string>): boolean {
  const keys = Object.keys(saved), shared = keys.filter((key) => key in other);
  return shared.length > 0 && Object.keys(other).length !== keys.length && shared.every((key) => same(other[key], saved[key]));
}

/**
 * What the save would hide. `replaced` rows are not a loss by themselves: the block asks for their numbers again (S5). Only
 * a `gone` one with stock or old orders is asked about, once, at the save (S8). Nothing is ever deleted.
 * VARIANTS-FIX-4: each colour's sizes in the one size order (the saved order is the order they were created in).
 */
export function hiddenOptions(state: SimpleState, saved: readonly SavedOption[]): HiddenOption[] {
  const grid = gridRows(state), onSale = grid.filter((row) => rowOn(state, row)), ids = new Set(onSale.map((row) => row.id));
  const list = saved.filter((variant) => variant.id && variant.isActive !== false && !ids.has(variant.id)).map((variant) => {
    const row = toPayloadRow(variant), keys = Object.keys(row.options);
    const replaces = (other: VariantPayloadRow) => standsFor(other.options, row.options);
    const value = (wanted: (key: string) => boolean) => keys.filter(wanted).map((key) => row.options[key]);
    return {
      id: variant.id!, name: [...value(isColourKey), ...value(isSizeKey)].join(", ") || row.name, options: row.options, stock: row.quantity, orders: variant._count?.orderItems ?? 0,
      replaced: grid.some(replaces), gone: !onSale.some(replaces),
    };
  });
  return sortBySize(list, (item) => item.options);
}

/** S7 / S10 "keep": the colours and sizes of these options are chosen again, so the saved options come back as they were; null = more than 100 combinations. */
export function bringBack(state: SimpleState, hidden: readonly HiddenOption[], storeId: string): SimpleState | null {
  const { colourKey, sizeKey } = state, colours = unique([...state.colours, ...hidden.flatMap((item) => item.options[colourKey] ?? [])]);
  const sizesOf: Record<string, string[]> = {};
  for (const colour of colours.length ? colours : [""]) {
    const back = hidden.filter((item) => (item.options[colourKey] === undefined ? !colours.length : same(item.options[colourKey], colour))).flatMap((item) => item.options[sizeKey] ?? []);
    if (back.length) sizesOf[normalizeVariantText(colour)] = unique([...(state.colours.length || !colours.length ? colourSizes(state, colour) : []), ...back]);
  }
  const built = rebuild(state, { colours, sizesOf }, storeId);
  return built.ok ? built.state : null;
}

export type OptionPayloadRow = Omit<VariantPayloadRow, "quantity" | "lowStockThreshold" | "price" | "discountPrice"> & { quantity: number | null; lowStockThreshold: number | null; price: number | null | string; discountPrice: number | null | string };

/**
 * Rows -> the hidden `variants` JSON. PRODUCT-ENTRY-P3: typed prices are read with the form price rules; a text that is not
 * a price stays text, so the form refuses it. A switched-off saved row goes back exactly as it was saved; a combination that
 * was never saved and has no number is not sent.
 */
export function payloadRows(state: Pick<SimpleState, "rows" | "text"> & Shape): OptionPayloadRow[] {
  const inGrid = gridSize(state.colours, state.sizes, state.sizesOf);
  const price = (value: string | undefined, saved: number | null) => (value === undefined ? saved : variantPriceValue(value));
  return state.rows.flatMap((row, index) => {
    // One key per row: this runs on every typed digit, for up to 100 options.
    const key = rowKey(row), on = index < inGrid && rowOn(state, row, key);
    if (!row.id && !on) return [];
    const text = on ? state.text[key] ?? {} : {};
    return [{
      ...(row.id ? { id: row.id } : {}),
      name: row.name.trim(),
      sku: text.sku === undefined ? row.sku : text.sku.trim() || null,
      options: row.options,
      isActive: on,
      price: price(text.price, row.price),
      discountPrice: price(text.discountPrice, row.discountPrice),
      images: row.images,
      quantity: on ? presentStockQuantity(stockText(state, row, key)) : row.quantity,
      lowStockThreshold: text.threshold === undefined ? row.lowStockThreshold : presentStockQuantity(text.threshold),
    }];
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
 * PRODUCT-FORM-SIMPLE-1: does the form sell in options? The chosen colours and sizes say it (there is no yes / no question). A
 * NEW product in a category that needs a size always does, so the form asks for the size (V19) and never for a plain stock.
 */
export const sellsInOptions = (state: Pick<SimpleState, "colours" | "sizes">, needsSize: boolean) => needsSize || state.colours.length + state.sizes.length > 0;

/**
 * Simple -> advanced: the advanced editor starts from these rows (its `initial` shape), nothing lost. When no number was typed
 * yet, every chosen combination goes along with an empty stock.
 */
export function toAdvancedInitial(state: Pick<SimpleState, "rows" | "text"> & Shape): ExistingVariant[] {
  const rows = payloadRows(state);
  const chosen = rows.some((row) => row.isActive) ? [] : state.rows.slice(0, gridSize(state.colours, state.sizes, state.sizesOf)).filter((row) => !row.id).map((row) => ({ ...row, isActive: true, quantity: null }));
  return [...chosen, ...rows].map(({ quantity, lowStockThreshold, ...row }) => ({ ...row, inventory: [{ ...(quantity === null ? {} : { quantity }), ...(lowStockThreshold === null ? {} : { lowStockThreshold }) }] }));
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
