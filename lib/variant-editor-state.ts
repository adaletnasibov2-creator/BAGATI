/**
 * SELLER-VARIANTS-2: pure state helpers for the simple colour x size editor (components/vendor-variant-matrix-editor.tsx).
 * Client-safe (no server imports). Builds on lib/variant-matrix.ts; the payload is EXACTLY the hidden `variants` JSON the
 * current editor (components/vendor-variant-editor.tsx) sends and the create / edit routes accept.
 */
import { presentStockQuantity } from "@/lib/stock-quantity";
import {
  buildVariants, combinationKey, parseVariants, MAX_VARIANTS_PER_PRODUCT,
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

/** Saved variants -> the simple editor state, or the advanced editor (today's) with the same variants. */
export function startEditor(initial: ExistingVariant[]): EditorStart {
  const parsed = parseVariants(initial);
  if (parsed.mode === "advanced") return { mode: "advanced", initial };
  return {
    mode: "simple",
    state: { colourKey: parsed.colourKey, sizeKey: parsed.sizeKey, colours: parsed.colours, sizes: parsed.sizes, colourPhotos: parsed.colourPhotos, rows: parsed.rows, text: {}, autoOff: [], flaggedPhotos: [] },
  };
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

const textNumber = (value: string | undefined, fallback: number | null) => (value === undefined ? fallback : value.trim() ? Number(value) : null);

/** Rows -> the hidden `variants` JSON, converted exactly like the old editor (stock via presentStockQuantity, empty price = null). */
export function payloadRows(state: Pick<SimpleState, "rows" | "text">): Array<Omit<VariantPayloadRow, "quantity" | "lowStockThreshold"> & { quantity: number | null; lowStockThreshold: number | null }> {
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

/** Simple -> advanced: today's editor starts from these rows (its `initial` shape), nothing lost. */
export function toAdvancedInitial(state: Pick<SimpleState, "rows" | "text">): ExistingVariant[] {
  // The old editor reads stock from inventory[0] (an empty typed field becomes 0 / 5 there, as its own defaults).
  return payloadRows(state).map(({ quantity, lowStockThreshold, ...row }) => ({ ...row, inventory: [{ quantity: quantity ?? 0, lowStockThreshold: lowStockThreshold ?? 5 }] }));
}

export { MAX_VARIANTS_PER_PRODUCT };
