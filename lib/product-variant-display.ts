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
  return [...values].map(([axis, entries]) => ({ name: axis, values: [...entries] })).sort((a, b) => axisRank(a.name) - axisRank(b.name));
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
 * CUSTOMER-GALLERY-1: the state of one option button. The rule is the existing one (product-variant-purchase.tsx):
 * a value is available when an ACTIVE variant with stock has it and matches the choices in the EARLIER groups only.
 * soldOut = not available; disabled = sold out and not the current choice (the current choice stays selectable).
 */
export function chipState(input: { variants: StockVariant[]; axes: DisplayAxis[]; axisIndex: number; value: string; selection: Record<string, string> }) {
  const axis = input.axes[input.axisIndex];
  const available = input.variants.some((variant) => variant.isActive && variant.available > 0 && variantValueOf(variant, axis.name) === input.value
    && input.axes.slice(0, input.axisIndex).every((previous) => !input.selection[previous.name] || variantValueOf(variant, previous.name) === input.selection[previous.name]));
  const selected = input.selection[axis.name] === input.value;
  return { available, selected, soldOut: !available, disabled: !available && !selected };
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

/** CUSTOMER-GALLERY-1: the first group without a choice (the phone buy bar scrolls there), or null when complete. */
export function firstMissingAxis(axes: DisplayAxis[], selection: Record<string, string>): number | null {
  const index = axes.findIndex((axis) => !selection[axis.name]);
  return index < 0 ? null : index;
}

/** CUSTOMER-GALLERY-1: picking a colour (or, without a colour group, any option) lets variant photos replace the main ones. */
export function revealsVariantPhotos(axes: DisplayAxis[], axisName: string): boolean {
  return isColourKey(axisName) || !axes.some((axis) => isColourKey(axis.name));
}

/** CUSTOMER-GALLERY-2: the colour group's name, or null when the product has no colour group. */
export function colourAxisName(axes: DisplayAxis[]): string | null {
  return axes.find((axis) => isColourKey(axis.name))?.name ?? null;
}

export type ColourRowCard = ({ kind: "main"; value: ""; image: string | null } & Pick<ColourCard, "available" | "selected" | "soldOut" | "disabled">) | ({ kind: "colour" } & ColourCard);

/**
 * CUSTOMER-GALLERY-2: the colour row. The FIRST card is always the main product (its main photo); it is selected while
 * no colour is chosen and is never disabled, so the buyer can always go back to the main photos. The colours follow in
 * order (colourCards). Null when the product has no colour group (no row is shown, as before).
 */
export function colourRow(input: { variants: StockVariant[]; axes: DisplayAxis[]; selection: Record<string, string>; productImages: string[] }): ColourRowCard[] | null {
  const colours = colourCards(input);
  const axis = colourAxisName(input.axes);
  if (!colours || !axis) return null;
  const mainSelected = !input.selection[axis];
  return [
    { kind: "main", value: "", image: input.productImages[0] ?? null, available: true, selected: mainSelected, soldOut: false, disabled: false },
    ...colours.map((card) => ({ kind: "colour" as const, ...card })),
  ];
}

/**
 * CUSTOMER-GALLERY-2: the selection when the page opens. No colour is chosen (the main-product card is selected and the
 * main photos show); the other groups keep today's start values (from the first active in-stock variant).
 */
export function initialSelection(axes: DisplayAxis[], initialVariant: DisplayVariant | undefined): Record<string, string> {
  const colour = colourAxisName(axes);
  return Object.fromEntries(axes.map((axis) => [axis.name, initialVariant && axis.name !== colour ? variantValueOf(initialVariant, axis.name) : ""]));
}

/**
 * CUSTOMER-GALLERY-2: the selection after a tap. The main-product card (colour value "") or tapping the chosen colour
 * again clears the colour. Then, as before, every other choice that no longer fits an active in-stock variant is
 * cleared (e.g. a size that exists in no colour any more).
 */
export function chooseOption(input: { variants: StockVariant[]; axes: DisplayAxis[]; selection: Record<string, string>; axis: string; value: string }): Record<string, string> {
  const { variants, axes, axis } = input;
  const deselect = isColourKey(axis) && (input.value === "" || input.selection[axis] === input.value);
  const next: Record<string, string> = { ...input.selection, [axis]: deselect ? "" : input.value };
  const matching = (variant: StockVariant) => axes.every((group) => !next[group.name] || variantValueOf(variant, group.name) === next[group.name]);
  for (const other of axes) if (other.name !== axis && next[other.name] && !variants.some((variant) => variant.isActive && variant.available > 0 && matching(variant))) next[other.name] = "";
  return next;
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

/**
 * CUSTOMER-GALLERY-2: whether variant photos replace the main photos. With a colour group: exactly while a colour is
 * chosen (going back to the main card shows the main photos again). Without one: after the buyer's first pick (as in
 * CUSTOMER-GALLERY-1).
 */
export function showsVariantPhotos(axes: DisplayAxis[], selection: Record<string, string>, pickedAny: boolean): boolean {
  const colour = colourAxisName(axes);
  return colour ? Boolean(selection[colour]) : pickedAny;
}
