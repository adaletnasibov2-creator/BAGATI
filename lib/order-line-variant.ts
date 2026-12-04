/**
 * SIZE-1 S1: the variant text of one line (size, colour, ...) in the format the cart and the seller order page already
 * use: "Qara / M · Rəng: Qara · Ölçü: M" (options "Key: value", joined with " · "). No new words.
 *
 * Order lines: the ORDERED variant comes from the order's own snapshot (OrderItem.variantName / variantOptions),
 * never from the live variant, so a renamed or removed variant cannot change what the order shows. Only a line that has
 * NO snapshot at all (older orders saved before the snapshot existed) falls back to the live variant name, exactly as
 * those screens showed it before. Pure (no React, no database).
 */

const clean = (value: unknown) => (value === null || value === undefined ? "" : String(value).replace(/\s+/g, " ").trim());

/** "Rəng: Qara · Ölçü: M" from an options object; empty keys or values are left out; anything else gives "". */
export function variantOptionsText(options: unknown): string {
  if (!options || typeof options !== "object" || Array.isArray(options)) return "";
  return Object.entries(options as Record<string, unknown>)
    .map(([key, value]) => [clean(key), typeof value === "object" ? "" : clean(value)] as const)
    .filter(([key, value]) => key && value)
    .map(([key, value]) => `${key}: ${value}`)
    .join(" · ");
}

/** "name · options" without empty parts or separators ("" when there is nothing to show). */
export function variantLabel(name: unknown, options: unknown): string {
  return [clean(name), variantOptionsText(options)].filter(Boolean).join(" · ");
}

export type OrderLineVariant = {
  variantName?: string | null;
  variantOptions?: unknown;
  /** The live variant (only used when the line has no snapshot at all). */
  variant?: { name?: string | null } | null;
};

/** The ordered variant of an order line (snapshot first; see the file comment). "" for a product without variants. */
export function orderLineVariantText(line: OrderLineVariant): string {
  const snapshot = variantLabel(line.variantName, line.variantOptions);
  if (snapshot) return snapshot;
  return clean(line.variant?.name);
}
