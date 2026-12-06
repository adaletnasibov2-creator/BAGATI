import { z } from "zod";

const STOCK_MAX = 1_000_000;

export type ParsedStock =
  | { ok: true; omitted: true }
  | { ok: true; omitted: false; value: number }
  | { ok: false };

/** Distinguishes a missing field, an explicit zero, and an empty or invalid value. */
export function parseStockQuantity(value: unknown): ParsedStock {
  if (value === undefined) return { ok: true, omitted: true };
  if (value === null || typeof value === "boolean") return { ok: false };
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > STOCK_MAX) return { ok: false };
    return { ok: true, omitted: false, value };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !/^(0|[1-9]\d{0,6})$/.test(trimmed)) return { ok: false };
    const parsed = Number(trimmed);
    if (parsed > STOCK_MAX) return { ok: false };
    return { ok: true, omitted: false, value: parsed };
  }
  return { ok: false };
}

export function presentStockQuantity(value: unknown): number | null {
  const parsed = parseStockQuantity(value);
  if (!parsed.ok) return null;
  if (parsed.omitted) return null;
  return parsed.value;
}

/**
 * SELLER-SAVE-1: a product created with colours / sizes has no own stock row, so its "Stok" field is empty in the edit
 * form. An empty (unreadable) stock field is left out of the request instead of being sent as "" (the server refuses ""
 * and the seller could not save anything). Without options the form itself stops an empty stock before this point.
 */
export function withoutEmptyStockFields<T extends Record<string, unknown>>(form: T): Partial<T> {
  return Object.fromEntries(Object.entries(form).filter(([name, value]) =>
    (name !== "quantity" && name !== "lowStockThreshold") || presentStockQuantity(value) !== null)) as Partial<T>;
}

export const requiredStockQuantitySchema = z.custom<number>((value) => {
  const parsed = parseStockQuantity(value);
  return parsed.ok && !parsed.omitted;
}, "Stok miqdarı 0 və 1000000 arasında tam ədəd olmalıdır").transform((value) => {
  const parsed = parseStockQuantity(value);
  if (!parsed.ok) throw new Error("INVALID_STOCK");
  if (parsed.omitted) throw new Error("INVALID_STOCK");
  return parsed.value;
});

export const optionalStockQuantitySchema = requiredStockQuantitySchema.optional();
