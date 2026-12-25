/**
 * SELLER-VARIANTS-1 (task 1 of release-output/seller-variants-audit-1-report.md): pure functions for the coming
 * colour x size editor. No UI uses them yet. No imports on purpose (the editor is a client component; lib/product-variants.ts
 * pulls in Prisma). The normalisation is the same as lib/product-variants.ts (trim, NFKC, az-AZ lower case); a test
 * proves the combination keys are identical to `variantCombinationKey`.
 *
 * Rows are in the EXACT payload shape the seller create / edit routes accept today (what components/vendor-variant-editor.tsx
 * sends in its hidden `variants` input). Saved rows are never dropped: a saved row whose colour or size was removed is
 * returned with isActive:false, so the server never switches anything off by omission.
 */

export type VariantPayloadRow = {
  id?: string;
  name: string;
  sku: string | null;
  options: Record<string, string>;
  isActive: boolean;
  price: number | null;
  discountPrice: number | null;
  images: string[];
  quantity: number;
  lowStockThreshold: number;
};

/** A saved variant as the product APIs return it (inventory rows, decimals as strings/numbers). */
export type ExistingVariant = {
  id?: string;
  name: string;
  sku?: string | null;
  options?: unknown;
  isActive?: boolean;
  price?: unknown;
  discountPrice?: unknown;
  images?: string[] | null;
  quantity?: number;
  lowStockThreshold?: number;
  inventory?: Array<{ quantity?: number; lowStockThreshold?: number }> | null;
};

export type Axis = { name: string; values: string[] };

export const MAX_VARIANTS_PER_PRODUCT = 100;
export const MAX_IMAGES_PER_VARIANT = 12;
export const DEFAULT_COLOUR_KEY = "Rəng";
export const DEFAULT_SIZE_KEY = "Ölçü";

export const normalizeVariantText = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("az-AZ");
// Read-only lookup lists (normalised spellings of the colour and size keys).
const COLOUR_KEYS: readonly string[] = ["rəng", "color", "colour"].map(normalizeVariantText);
const SIZE_KEYS: readonly string[] = ["ölçü", "size", "ayaqqabı ölçüsü"].map(normalizeVariantText);
export const isColourKey = (key: string) => COLOUR_KEYS.includes(normalizeVariantText(key));
export const isSizeKey = (key: string) => SIZE_KEYS.includes(normalizeVariantText(key));

/** Same rule as the current editor: string values, trimmed, empty keys/values left out. */
export function optionRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item ?? "").trim()]).filter(([key, item]) => key && item));
}

/** Same key as lib/product-variants.ts variantCombinationKey (sorted normalised pairs; legacy rows by name). */
export function combinationKey(options: Record<string, string>, fallbackName = ""): string {
  const entries = Object.entries(options).map(([key, value]) => [normalizeVariantText(key), normalizeVariantText(String(value ?? ""))] as [string, string]);
  entries.sort(([a], [b]) => a.localeCompare(b, "az-AZ"));
  return entries.length ? JSON.stringify(entries) : `legacy:${normalizeVariantText(fallbackName)}`;
}

const toNumberOrNull = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(typeof value === "object" ? String(value) : value);
  return Number.isFinite(number) ? number : null;
};
const toCount = (value: unknown, fallback: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
};

/** A saved variant -> the payload row the current editor would send for it unchanged. */
export function toPayloadRow(variant: ExistingVariant): VariantPayloadRow {
  return {
    ...(variant.id ? { id: variant.id } : {}),
    name: String(variant.name ?? "").trim(),
    sku: String(variant.sku ?? "").trim() || null,
    options: optionRecord(variant.options),
    isActive: variant.isActive !== false,
    price: toNumberOrNull(variant.price),
    discountPrice: toNumberOrNull(variant.discountPrice),
    images: [...(variant.images ?? [])],
    quantity: toCount(variant.quantity ?? variant.inventory?.[0]?.quantity, 0),
    lowStockThreshold: toCount(variant.lowStockThreshold ?? variant.inventory?.[0]?.lowStockThreshold, 5),
  };
}

// ---------------------------------------------------------------------------------------------------------------- parse

export type ParsedVariants =
  | { mode: "simple"; colourKey: string; sizeKey: string; colours: string[]; sizes: string[]; colourPhotos: Record<string, string[]>; rows: VariantPayloadRow[] }
  | { mode: "advanced"; axes: Axis[]; rows: VariantPayloadRow[]; reason: AdvancedReason };

export type AdvancedReason = "NO_OPTIONS" | "OTHER_KEY" | "MIXED_KEY_SPELLING" | "TWO_COLOUR_OR_SIZE_KEYS" | "INCOMPLETE_GRID" | "DUPLICATE_COMBINATION" | "PHOTOS_DIFFER";

/** The generic axes of today's editor (key -> values in first-seen order; name-only rows -> the "Seçim" axis). */
export function genericAxes(rows: VariantPayloadRow[]): Axis[] {
  const values = new Map<string, string[]>();
  for (const row of rows) for (const [key, value] of Object.entries(row.options)) {
    if (!values.has(key)) values.set(key, []);
    const list = values.get(key)!;
    if (!list.some((item) => normalizeVariantText(item) === normalizeVariantText(value))) list.push(value);
  }
  if (!values.size && rows.length) values.set("Seçim", [...new Set(rows.map((row) => row.name))]);
  return [...values].map(([name, list]) => ({ name, values: list }));
}

const uniqueValues = (values: string[]) => {
  const seen = new Map<string, string>();
  for (const value of values) if (!seen.has(normalizeVariantText(value))) seen.set(normalizeVariantText(value), value);
  return [...seen.values()];
};
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

/**
 * Saved variants -> the simple colour/size model when it fits exactly (a complete colour x size grid on one colour key
 * and/or one size key, each colour's sizes sharing the same photos), otherwise the advanced model (today's editor).
 * With no saved variants the result is simple and empty.
 */
export function parseVariants(existing: ExistingVariant[]): ParsedVariants {
  const rows = existing.map(toPayloadRow);
  const advanced = (reason: AdvancedReason): ParsedVariants => ({ mode: "advanced", axes: genericAxes(rows), rows, reason });
  if (!rows.length) return { mode: "simple", colourKey: DEFAULT_COLOUR_KEY, sizeKey: DEFAULT_SIZE_KEY, colours: [], sizes: [], colourPhotos: {}, rows };

  let colourKey: string | null = null, sizeKey: string | null = null;
  for (const row of rows) {
    const keys = Object.keys(row.options);
    if (!keys.length) return advanced("NO_OPTIONS");
    let colours = 0, sizes = 0;
    for (const key of keys) {
      if (isColourKey(key)) { colours += 1; if (colourKey === null) colourKey = key; else if (colourKey !== key) return advanced("MIXED_KEY_SPELLING"); }
      else if (isSizeKey(key)) { sizes += 1; if (sizeKey === null) sizeKey = key; else if (sizeKey !== key) return advanced("MIXED_KEY_SPELLING"); }
      else return advanced("OTHER_KEY");
    }
    if (colours > 1 || sizes > 1) return advanced("TWO_COLOUR_OR_SIZE_KEYS");
  }
  // Every row must use the same axes (all have colour, all have size).
  for (const row of rows) {
    if ((colourKey !== null) !== (colourKey !== null && colourKey in row.options)) return advanced("INCOMPLETE_GRID");
    if ((sizeKey !== null) !== (sizeKey !== null && sizeKey in row.options)) return advanced("INCOMPLETE_GRID");
  }
  const colours = colourKey ? uniqueValues(rows.map((row) => row.options[colourKey!])) : [];
  const sizes = sizeKey ? uniqueValues(rows.map((row) => row.options[sizeKey!])) : [];
  const keys = new Set(rows.map((row) => combinationKey(row.options, row.name)));
  if (keys.size !== rows.length) return advanced("DUPLICATE_COMBINATION");
  if (rows.length !== Math.max(colours.length, 1) * Math.max(sizes.length, 1)) return advanced("INCOMPLETE_GRID");

  const colourPhotos: Record<string, string[]> = {};
  for (const colour of colours.length ? colours : [""]) {
    const group = rows.filter((row) => !colourKey || normalizeVariantText(row.options[colourKey]) === normalizeVariantText(colour));
    if (group.some((row) => !sameList(row.images, group[0].images))) return advanced("PHOTOS_DIFFER");
    colourPhotos[colour] = [...group[0].images];
  }
  return { mode: "simple", colourKey: colourKey ?? DEFAULT_COLOUR_KEY, sizeKey: sizeKey ?? DEFAULT_SIZE_KEY, colours, sizes, colourPhotos, rows };
}

// ---------------------------------------------------------------------------------------------------------------- build

export type BuildError = "NO_VALUES" | "EMPTY_VALUE" | "DUPLICATE_COLOUR" | "DUPLICATE_SIZE" | "DUPLICATE_VALUE" | "DUPLICATE_AXIS" | "TOO_MANY_VARIANTS";
export type FlaggedPhoto = { colour: string; url: string };
export type BuildResult = { ok: true; rows: VariantPayloadRow[]; flaggedPhotos: FlaggedPhoto[] } | { ok: false; error: BuildError };

export type BuildInput = {
  colours: string[];
  sizes: string[];
  /** VARIANTS-FIX-2: the sizes of ONE colour ("" = no colour); [] = that colour has no size. Not given: every colour has all sizes. */
  sizesOf?: (colour: string) => readonly string[];
  /** Advanced block: more axes (e.g. Material). Their names must differ from the colour/size keys and each other. */
  extraAxes?: Axis[];
  colourKey?: string;
  sizeKey?: string;
  /** Photos per colour ("" = the product has no colour axis). Copied to every size variant of that colour, max 12. */
  colourPhotos?: Record<string, string[]>;
  /** The rows the form had before (saved ones keep id, stock, price, code, on/off and name). */
  previousRows?: VariantPayloadRow[];
  /** This store's own uploads. Other links (old outside HTTPS photos) are not copied to rows that don't have them yet. */
  isOwnedImage: (url: string) => boolean;
};

export function buildVariants(input: BuildInput): BuildResult {
  const colourKey = input.colourKey ?? DEFAULT_COLOUR_KEY;
  const sizeKey = input.sizeKey ?? DEFAULT_SIZE_KEY;
  const axes: Array<Axis & { kind: "colour" | "size" | "extra" }> = [];
  if (input.colours.length) axes.push({ name: colourKey, values: input.colours, kind: "colour" });
  if (input.sizes.length) axes.push({ name: sizeKey, values: input.sizes, kind: "size" });
  for (const axis of input.extraAxes ?? []) if (axis.values.length) axes.push({ ...axis, kind: "extra" });
  if (!axes.length) return { ok: false, error: "NO_VALUES" };

  const names = axes.map((axis) => normalizeVariantText(axis.name));
  if (names.some((name) => !name)) return { ok: false, error: "EMPTY_VALUE" };
  if (new Set(names).size !== names.length) return { ok: false, error: "DUPLICATE_AXIS" };
  for (const axis of axes) {
    const values = axis.values.map(normalizeVariantText);
    if (values.some((value) => !value)) return { ok: false, error: "EMPTY_VALUE" };
    if (new Set(values).size !== values.length) return { ok: false, error: axis.kind === "colour" ? "DUPLICATE_COLOUR" : axis.kind === "size" ? "DUPLICATE_SIZE" : "DUPLICATE_VALUE" };
  }
  const sizesFor = (colour: string): readonly string[] => input.sizesOf?.(colour) ?? input.sizes;
  const total = (input.colours.length ? input.colours : [""]).reduce((sum, colour) => sum + Math.max(input.sizes.length ? sizesFor(colour.trim()).length : 1, 1), 0)
    * axes.reduce((count, axis) => (axis.kind === "extra" ? count * axis.values.length : count), 1);
  if (total > MAX_VARIANTS_PER_PRODUCT) return { ok: false, error: "TOO_MANY_VARIANTS" };

  // Saved rows by combination: an active saved row wins over an inactive duplicate; later duplicates count as removed.
  const previous = input.previousRows ?? [];
  const byKey = new Map<string, VariantPayloadRow>();
  for (const row of previous) {
    const key = combinationKey(row.options, row.name);
    const held = byKey.get(key);
    if (!held || (!held.isActive && row.isActive)) byKey.set(key, row);
  }

  const flagged = new Map<string, FlaggedPhoto>();
  const photosFor = (colour: string, row: VariantPayloadRow | undefined) => {
    const wanted = (input.colourPhotos?.[colour] ?? (row ? row.images : [])).slice(0, MAX_IMAGES_PER_VARIANT);
    if (!input.colourPhotos || !(colour in input.colourPhotos)) return row ? [...row.images] : [];
    return wanted.filter((url) => {
      if (input.isOwnedImage(url) || row?.images.includes(url)) return true;
      flagged.set(`${normalizeVariantText(colour)}\u0000${url}`, { colour, url });
      return false;
    });
  };

  const used = new Set<VariantPayloadRow>();
  const rows: VariantPayloadRow[] = [];
  const walk = (index: number, options: Record<string, string>, colour: string) => {
    if (index === axes.length) {
      const saved = byKey.get(combinationKey(options));
      if (saved) used.add(saved);
      const images = photosFor(colour, saved);
      // A saved row keeps its own options object (same combination; key order and spelling as stored).
      rows.push(saved
        ? { ...saved, options: { ...saved.options }, images }
        : { name: Object.values(options).join(" / "), sku: null, options: { ...options }, isActive: true, price: null, discountPrice: null, images, quantity: 0, lowStockThreshold: 5 });
      return;
    }
    const axis = axes[index], values = axis.kind === "size" ? sizesFor(colour) : axis.values;
    if (!values.length) { walk(index + 1, options, colour); return; }
    for (const raw of values) {
      const value = raw.trim();
      walk(index + 1, { ...options, [axis.name]: value }, axis.kind === "colour" ? value : colour);
    }
  };
  walk(0, {}, "");

  // Saved rows that no longer fit (colour/size removed, or a duplicate): kept, switched off, otherwise unchanged.
  for (const row of previous) if (row.id && !used.has(row)) rows.push({ ...row, isActive: false });
  return { ok: true, rows, flaggedPhotos: [...flagged.values()] };
}
