/**
 * SIZE-1 S1: the variant text of one line (size, colour, ...) in the format the cart and the seller order page already
 * use: "Qara / M · Rəng: Qara · Ölçü: M" (options "Key: value", joined with " · "). No new words.
 * SIZE-2 (D6): order lines leave out a name that only repeats the option values ("Rəng: Qara · Ölçü: M"); every
 * order-line screen, e-mail, return and CSV uses orderLineVariantText, so they all read the same.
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

const fold = (value: string) => value.normalize("NFKC").toLocaleLowerCase("az-AZ");

/**
 * SIZE-2 D6: true when the variant name only repeats the option values, as the product editor names its variants
 * ("Qara / M" for Rəng: Qara, Ölçü: M; lib/variant-matrix.ts). Order-independent, because jsonb stores the option
 * keys sorted (the snapshot may read {"Rəng","Ölçü"} in another order than the name was built). Case and Unicode form
 * are ignored. A free name ("Yay modeli") is never treated as repeated.
 */
export function nameRepeatsOptions(name: unknown, options: unknown): boolean {
  if (!options || typeof options !== "object" || Array.isArray(options)) return false;
  const values = Object.values(options as Record<string, unknown>)
    .map((value) => (typeof value === "object" ? "" : fold(clean(value))))
    .filter(Boolean)
    .sort();
  const parts = clean(name).split(" / ").map((part) => fold(part.trim())).filter(Boolean).sort();
  return values.length > 0 && parts.length === values.length && parts.every((part, index) => part === values[index]);
}

/**
 * The ordered variant of an order line (snapshot first; see the file comment). "" for a product without variants.
 * SIZE-2 D6: an editor-made name is left out, so the line reads "Rəng: Qara · Ölçü: M" instead of
 * "Qara / M · Rəng: Qara · Ölçü: M"; a free name stays in front of the options.
 */
export function orderLineVariantText(line: OrderLineVariant): string {
  const name = nameRepeatsOptions(line.variantName, line.variantOptions) ? "" : line.variantName;
  const snapshot = variantLabel(name, line.variantOptions);
  if (snapshot) return snapshot;
  return clean(line.variant?.name);
}

/** SIZE-2 E3 (return e-mails): "Name (Rəng: Qara · Ölçü: M)"; just the name for a line without a variant. */
export function productNameWithVariant(productName: unknown, line: OrderLineVariant): string {
  const variant = orderLineVariantText(line);
  return `${clean(productName)}${variant ? ` (${variant})` : ""}`;
}
