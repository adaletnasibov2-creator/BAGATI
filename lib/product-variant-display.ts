/**
 * SELLER-VARIANTS-1 (task 4 of release-output/seller-variants-audit-1-report.md): pure helpers for the customer product
 * page option groups and gallery (components/product-variant-purchase.tsx). Behaviour only; one owner-approved text
 * (VARIANT-CHECK-1 V2, variantFromPriceText).
 *  - Option groups come from ACTIVE variants (values that only exist on switched-off variants are not shown). A product
 *    with no active variant at all keeps today's behaviour (all variants).
 *  - Groups are ordered colour keys first, then size keys, then the rest in stored order (JSON key order from the
 *    database is not relied on).
 *  - Gallery: a full selection behaves exactly as before; with only some choices made, the photos of the first ACTIVE
 *    variant matching those choices are shown (else the product photos).
 */
import { sortSizes } from "@/lib/size-order";
import { isColourKey, isSizeKey } from "@/lib/variant-matrix";

export type DisplayVariant = { id: string; name: string; options: Record<string, unknown>; isActive: boolean; images: string[] };
export type DisplayAxis = { name: string; values: string[] };

/**
 * The legacy name-only axis ("Seçim") reads the variant name, as before.
 * VARIANT-CHECK-1 B4: option values are trimmed, like the chips (variantAxes), so a stored "M " matches the "M" chip.
 */
export const variantValueOf = (variant: DisplayVariant, axis: string) => axis === "Seçim" && !Object.keys(variant.options || {}).length ? variant.name : String(variant.options?.[axis] ?? "").trim();

const axisRank = (name: string) => (isColourKey(name) ? 0 : isSizeKey(name) ? 1 : 2);

export function variantAxes(variants: DisplayVariant[]): DisplayAxis[] {
  const source = variants.some((variant) => variant.isActive) ? variants.filter((variant) => variant.isActive) : variants;
  const values = new Map<string, Set<string>>();
  for (const variant of source) for (const [key, raw] of Object.entries(variant.options || {})) {
    const value = String(raw ?? "").trim(); if (!key.trim() || !value) continue;
    if (!values.has(key)) values.set(key, new Set()); values.get(key)!.add(value);
  }
  if (!values.size && source.length) return [{ name: "Seçim", values: [...new Set(source.map((variant) => variant.name))] }];
  // Stable sort: colour keys, then size keys, then the others in their stored order.
  return [...values].map(([axis, entries]) => ({ name: axis, values: isSizeKey(axis) ? sortSizes([...entries]) : [...entries] })).sort((a, b) => axisRank(a.name) - axisRank(b.name));
}

/**
 * Photos for the gallery and the key that resets it when they change.
 * CUSTOMER-GALLERY-1: `buyerPicked: false` (the page just opened, the buyer has not picked a colour yet) shows the MAIN
 * product photos when there are any; variant photos replace them after the buyer picks. Default true = as before.
 */
export function galleryFor(input: { variants: DisplayVariant[]; axes: DisplayAxis[]; selection: Record<string, string>; selectedVariant: DisplayVariant | null; productImages: string[]; buyerPicked?: boolean }): { images: string[]; key: string } {
  const { selectedVariant } = input;
  if (input.buyerPicked === false && input.productImages.length) return { images: input.productImages, key: "product-images" };
  if (selectedVariant) return { images: selectedVariant.images?.length ? selectedVariant.images : input.productImages, key: selectedVariant.id };
  const chosen = input.axes.filter((axis) => input.selection[axis.name]);
  const match = chosen.length ? input.variants.find((variant) => variant.isActive && chosen.every((axis) => variantValueOf(variant, axis.name) === input.selection[axis.name])) : undefined;
  if (match?.images?.length) return { images: match.images, key: `partial:${match.id}` };
  return { images: input.productImages, key: "product-images" };
}

/** A variant with its stock for the option buttons (`available` = quantity minus reserved, from the page). */
export type StockVariant = DisplayVariant & { available: number };

/**
 * VARIANTS-FIX-2: does this variant fit the choices in the EARLIER groups? A variant without such an option fits too, so an
 * uneven old product (a size saved without a colour) can still be reached.
 */
const fitsEarlier = (variant: DisplayVariant, axes: DisplayAxis[], axisIndex: number, selection: Record<string, string>) => axes.slice(0, axisIndex).every((previous) => {
  const own = variantValueOf(variant, previous.name);
  return !selection[previous.name] || !own || own === selection[previous.name];
});

/**
 * The state of one option button: a value is available when an ACTIVE variant with stock has it and fits the choices in the
 * earlier groups. soldOut = not available; disabled = sold out and not the current choice.
 */
export function chipState(input: { variants: StockVariant[]; axes: DisplayAxis[]; axisIndex: number; value: string; selection: Record<string, string> }) {
  const axis = input.axes[input.axisIndex];
  const available = input.variants.some((variant) => variant.isActive && variant.available > 0 && variantValueOf(variant, axis.name) === input.value && fitsEarlier(variant, input.axes, input.axisIndex, input.selection));
  const selected = input.selection[axis.name] === input.value;
  return { available, selected, soldOut: !available, disabled: !available && !selected };
}

/**
 * VARIANTS-FIX-2: the values a group shows now: only those that exist with the earlier choices (THAT colour's sizes, sold-out
 * ones too). [] = the group is not shown and nothing has to be chosen in it.
 */
export function shownValues(input: { variants: DisplayVariant[]; axes: DisplayAxis[]; axisIndex: number; selection: Record<string, string> }): string[] {
  const axis = input.axes[input.axisIndex], active = input.variants.filter((variant) => variant.isActive && fitsEarlier(variant, input.axes, input.axisIndex, input.selection));
  return axis.values.filter((value) => active.some((variant) => variantValueOf(variant, axis.name) === value));
}

/** VARIANTS-FIX-2: the variant that has exactly the chosen options; an option it does not have must not be chosen. */
export function variantOfSelection<V extends DisplayVariant>(variants: V[], axes: DisplayAxis[], selection: Record<string, string>): V | null {
  return variants.find((variant) => variant.isActive && axes.every((axis) => variantValueOf(variant, axis.name) === (selection[axis.name] ?? ""))) ?? null;
}

export type ColourCard = { value: string; image: string | null; available: boolean; selected: boolean; soldOut: boolean; disabled: boolean };

/**
 * CUSTOMER-GALLERY-1: the colour cards (the colour group, which is always first when present). Each card shows the first
 * photo of that colour (an active variant first, then any), or null for the plain chip look. Null when there is no
 * colour group.
 */
export function colourCards(input: { variants: StockVariant[]; axes: DisplayAxis[]; selection: Record<string, string> }): ColourCard[] | null {
  const index = input.axes.findIndex((axis) => isColourKey(axis.name));
  if (index < 0) return null;
  const axis = input.axes[index];
  return axis.values.map((value) => {
    const ofColour = input.variants.filter((variant) => variantValueOf(variant, axis.name) === value && variant.images?.length);
    const image = (ofColour.find((variant) => variant.isActive) ?? ofColour[0])?.images[0] ?? null;
    return { value, image, ...chipState({ variants: input.variants, axes: input.axes, axisIndex: index, value, selection: input.selection }) };
  });
}

/** The first shown group without a choice (the phone buy bar scrolls there), or null when the choice is complete. */
export function firstMissingAxis(variants: DisplayVariant[], axes: DisplayAxis[], selection: Record<string, string>): number | null {
  if (variantOfSelection(variants, axes, selection)) return null;
  const index = axes.findIndex((axis, axisIndex) => !selection[axis.name] && shownValues({ variants, axes, axisIndex, selection }).length > 0);
  return index < 0 ? null : index;
}

/** CUSTOMER-GALLERY-2: the colour group's name, or null when the product has no colour group. */
export function colourAxisName(axes: DisplayAxis[]): string | null {
  return axes.find((axis) => isColourKey(axis.name))?.name ?? null;
}

/** A group with only one value needs no tap (a colour with one size). */
function fillSingles(variants: DisplayVariant[], axes: DisplayAxis[], selection: Record<string, string>): Record<string, string> {
  const next = { ...selection };
  axes.forEach((axis, axisIndex) => {
    if (isColourKey(axis.name) || next[axis.name] || variantOfSelection(variants, axes, next)) return;
    const values = shownValues({ variants, axes, axisIndex, selection: next });
    if (values.length === 1) next[axis.name] = values[0];
  });
  return next;
}

/**
 * VARIANTS-FIX-2 (owner, 2026-12-25): the selection when the page opens. The first colour in stock is chosen; its size is the
 * buyer's own tap (unless there is only one). Without a colour group: the first variant in stock, as before.
 * VARIANTS-FIX-3 (owner, 2026-12-25): `mainPhoto` = the product's first photo. The colour that has this photo is chosen when it
 * is in stock, so the photo and the chosen colour are the same.
 */
export function initialSelection(axes: DisplayAxis[], variants: StockVariant[], mainPhoto?: string): Record<string, string> {
  const inStock = variants.filter((variant) => variant.isActive && variant.available > 0), colour = colourAxisName(axes);
  if (colour) {
    const ofColour = inStock.filter((variant) => variantValueOf(variant, colour));
    const first = ofColour.find((variant) => mainPhoto && variant.images?.includes(mainPhoto)) ?? ofColour[0];
    const start = Object.fromEntries(axes.map((axis) => [axis.name, first && axis.name === colour ? variantValueOf(first, colour) : ""]));
    return first ? fillSingles(variants, axes, start) : start;
  }
  const first = inStock[0] ?? variants.find((variant) => variant.isActive) ?? variants[0];
  return Object.fromEntries(axes.map((axis) => [axis.name, first ? variantValueOf(first, axis.name) : ""]));
}

/**
 * VARIANTS-FIX-3: the page opens with the product's own photos unless they show another colour than the chosen one (that colour
 * is sold out): then the chosen colour's photos are shown. A main photo that belongs to no colour stays first.
 */
export function opensWithMainPhotos(axes: DisplayAxis[], variants: DisplayVariant[], selection: Record<string, string>, mainPhoto?: string): boolean {
  const colour = colourAxisName(axes);
  if (!colour || !mainPhoto || !selection[colour]) return true;
  const shown = variants.filter((variant) => variant.images?.includes(mainPhoto)).map((variant) => variantValueOf(variant, colour)).filter(Boolean);
  return !shown.length || shown.includes(selection[colour]);
}

/**
 * The selection after a tap. Another choice that no longer fits an active in-stock variant is cleared: the later groups first,
 * so a chosen colour stays when a size is tapped. Then a group with one value is chosen by itself.
 */
export function chooseOption(input: { variants: StockVariant[]; axes: DisplayAxis[]; selection: Record<string, string>; axis: string; value: string }): Record<string, string> {
  const { variants, axes, axis } = input;
  const next: Record<string, string> = { ...input.selection, [axis]: input.value };
  const fits = (selection: Record<string, string>) => variants.some((variant) => variant.isActive && variant.available > 0 && axes.every((group) => !selection[group.name] || variantValueOf(variant, group.name) === selection[group.name]));
  const others = axes.map((group) => group.name).filter((name) => name !== axis && next[name]).reverse();
  if (!fits(next)) {
    const one = others.find((name) => fits({ ...next, [name]: "" }));
    for (const name of one ? [one] : others) if (!fits(next)) next[name] = "";
  }
  return fillSingles(variants, axes, next);
}

/** VARIANT-CHECK-1 F6 (owner-approved text V2): the lowest price, in the page's price format ("25.00"). */
export const variantFromPriceText = (price: string) => `${price} ₼-dan`;

/**
 * VARIANT-CHECK-1 F6: before the buyer has made a complete choice, the lowest shown price of the ACTIVE in-stock
 * variants, but only when their shown prices differ (otherwise null and the page keeps today's price line).
 */
export function variantFromPrice(variants: Array<StockVariant & { unitPrice: string }>, complete: boolean): string | null {
  if (complete) return null;
  const sellable = variants.filter((variant) => variant.isActive && variant.available > 0);
  if (new Set(sellable.map((variant) => Number(variant.unitPrice))).size < 2) return null;
  return sellable.reduce((lowest, variant) => (Number(variant.unitPrice) < Number(lowest.unitPrice) ? variant : lowest)).unitPrice;
}

