/**
 * SELLER-VARIANTS-1 (task 4 of release-output/seller-variants-audit-1-report.md): pure helpers for the customer product
 * page option groups and gallery (components/product-variant-purchase.tsx). Behaviour only, no texts.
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

/** The legacy name-only axis ("Seçim") reads the variant name, as before. */
export const variantValueOf = (variant: DisplayVariant, axis: string) => axis === "Seçim" && !Object.keys(variant.options || {}).length ? variant.name : String(variant.options?.[axis] ?? "");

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

/** Photos for the gallery and the key that resets it when they change. */
export function galleryFor(input: { variants: DisplayVariant[]; axes: DisplayAxis[]; selection: Record<string, string>; selectedVariant: DisplayVariant | null; productImages: string[] }): { images: string[]; key: string } {
  const { selectedVariant } = input;
  if (selectedVariant) return { images: selectedVariant.images?.length ? selectedVariant.images : input.productImages, key: selectedVariant.id };
  const chosen = input.axes.filter((axis) => input.selection[axis.name]);
  const match = chosen.length ? input.variants.find((variant) => variant.isActive && chosen.every((axis) => variantValueOf(variant, axis.name) === input.selection[axis.name])) : undefined;
  if (match?.images?.length) return { images: match.images, key: `partial:${match.id}` };
  return { images: input.productImages, key: "product-images" };
}
