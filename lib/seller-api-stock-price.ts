/**
 * SELLER-API-1: the rules of POST /api/seller/v1/stock-price. Pure: no database, no request.
 *
 * Item: exactly one target (`sku` = the store's own code, or our `variantId` / `productId`), then stock and/or price:
 *  - stock: `onHand` for an ON_HAND key (the site saves max(0, onHand - open units)), `available` for an AVAILABLE key
 *    (saved as sent); a whole number 0..1 000 000 (lib/stock-quantity.ts);
 *  - price: `price` > 0, at most 2 decimals, at most 9 999 999 999.99; `discountPrice` the same or null (removes it);
 *    a left-out field keeps its value. `currency`, when sent, must be "AZN";
 *  - `asOf` (ISO-8601 with zone): when the seller's system counted / priced. Not more than 5 minutes ahead.
 * Latest change wins (owner rule): a count or price whose `asOf` is older than the last one the API applied, or older
 * than the latest change made outside the API (seller page, product form, Excel/CSV import, admin), is refused with
 * STALE_UPDATE. Without `asOf` the request time is used, so it always counts as the newest.
 * Order-driven stock changes (checkout, cancel restore, return restore) are not "changes outside the API": ON_HAND
 * already accounts for them through the open units.
 */
import { Prisma } from "@prisma/client";
import { parseStockQuantity } from "@/lib/stock-quantity";
import { normalizeSku } from "@/lib/sku-normalization";
import { parseIsoTime } from "@/lib/seller-api-http";
import type { SellerApiScope, SellerApiStockMode } from "@/lib/seller-api-key";

export const SELLER_API_BATCH_MAX_ITEMS = 500;
export const SELLER_API_STORE_ITEMS_PER_HOUR = 20_000;
export const SELLER_API_PRICE_MAX = new Prisma.Decimal("9999999999.99");
export const SELLER_API_FUTURE_AS_OF_MS = 5 * 60_000;

/** Per-item codes and their fixed developer messages (owner-approved T20: English, short, fixed per code). */
export const SELLER_API_ITEM_MESSAGES = {
  INVALID_ITEM: "The item must be an object.",
  INVALID_TARGET: "Name exactly one of sku, variantId or productId.",
  NOT_FOUND: "No such product or variant in this store.",
  SKU_AMBIGUOUS: "This code is both a product code and a variant code in this store; send variantId or productId.",
  PRODUCT_HAS_VARIANTS: "This product has active variants; send stock per variant.",
  PRODUCT_ARCHIVED: "The product is archived.",
  NOTHING_TO_CHANGE: "Send a stock field, price or discountPrice.",
  INVALID_STOCK: "Stock must be a whole number from 0 to 1000000.",
  STOCK_FIELD_MODE: "This key's stock mode expects the other stock field (onHand for ON_HAND, available for AVAILABLE).",
  STOCK_BELOW_RESERVED: "The new stock is lower than the reserved quantity.",
  INVALID_PRICE: "A price must be above 0, with at most 2 decimals and at most 9999999999.99.",
  INVALID_DISCOUNT: "discountPrice must be lower than the price.",
  VARIANT_DISCOUNT_CONFLICT: "A variant without its own price has a discount that is not lower than this new price.",
  CURRENCY_NOT_SUPPORTED: "Only AZN is supported.",
  INVALID_AS_OF: "asOf must be an ISO-8601 time with a zone, not more than 5 minutes in the future.",
  STALE_UPDATE: "A newer change (from the API or made on the site) already exists; this one was not applied.",
  DUPLICATE_TARGET: "Two items in this request name the same product or variant.",
  SCOPE_MISSING_FIELD: "This key may not change this field (stock needs stock:write, prices need price:write).",
  BUSY_RETRY: "The row was busy; retry this item.",
} as const;
export type SellerApiItemCode = keyof typeof SELLER_API_ITEM_MESSAGES;

export type ItemTarget = { kind: "sku"; sku: string } | { kind: "variantId"; id: string } | { kind: "productId"; id: string };
export type ParsedItem = {
  index: number;
  target: ItemTarget;
  stock: number | null;
  price: Prisma.Decimal | null;
  /** undefined = keep, null = remove, value = set. */
  discountPrice: Prisma.Decimal | null | undefined;
  asOf: Date | null;
};
export type ItemFailure = { index: number; status: "FAILED"; code: SellerApiItemCode; message: string };

export function itemFailure(index: number, code: SellerApiItemCode): ItemFailure {
  return { index, status: "FAILED", code, message: SELLER_API_ITEM_MESSAGES[code] };
}

const PRICE_TEXT = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;

/** A price from a JSON number or string: > 0, at most 2 decimals, at most SELLER_API_PRICE_MAX; otherwise null. */
export function parseApiPrice(value: unknown): Prisma.Decimal | null {
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    text = String(value);
  } else if (typeof value === "string") {
    text = value.trim();
  } else return null;
  if (!PRICE_TEXT.test(text)) return null;
  const decimal = new Prisma.Decimal(text);
  return decimal.gt(0) && decimal.lte(SELLER_API_PRICE_MAX) ? decimal : null;
}

const ID_TEXT = /^[A-Za-z0-9_-]{1,40}$/;

/** One request item -> the parsed item or its failure. `scopes` and `mode` come from the key. */
export function parseStockPriceItem(raw: unknown, index: number, key: { scopes: readonly SellerApiScope[]; stockMode: SellerApiStockMode }, now: Date): ParsedItem | ItemFailure {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return itemFailure(index, "INVALID_ITEM");
  const item = raw as Record<string, unknown>;
  const targets = (["sku", "variantId", "productId"] as const).filter((name) => item[name] !== undefined);
  if (targets.length !== 1) return itemFailure(index, "INVALID_TARGET");
  let target: ItemTarget;
  if (targets[0] === "sku") {
    const sku = typeof item.sku === "string" || typeof item.sku === "number" ? normalizeSku(item.sku) : null;
    if (!sku || sku.length > 80) return itemFailure(index, "INVALID_TARGET");
    target = { kind: "sku", sku };
  } else {
    const id = item[targets[0]];
    if (typeof id !== "string" || !ID_TEXT.test(id)) return itemFailure(index, "INVALID_TARGET");
    target = targets[0] === "variantId" ? { kind: "variantId", id } : { kind: "productId", id };
  }

  const stockField = key.stockMode === "ON_HAND" ? "onHand" : "available";
  const otherField = key.stockMode === "ON_HAND" ? "available" : "onHand";
  if (item[otherField] !== undefined) return itemFailure(index, "STOCK_FIELD_MODE");
  const wantsStock = item[stockField] !== undefined;
  const wantsPrice = item.price !== undefined || item.discountPrice !== undefined;
  if (!wantsStock && !wantsPrice) return itemFailure(index, "NOTHING_TO_CHANGE");
  if ((wantsStock && !key.scopes.includes("stock:write")) || (wantsPrice && !key.scopes.includes("price:write"))) return itemFailure(index, "SCOPE_MISSING_FIELD");

  let stock: number | null = null;
  if (wantsStock) {
    const parsed = parseStockQuantity(item[stockField]);
    if (!parsed.ok || parsed.omitted) return itemFailure(index, "INVALID_STOCK");
    stock = parsed.value;
  }
  if (item.currency !== undefined && item.currency !== "AZN") return itemFailure(index, "CURRENCY_NOT_SUPPORTED");
  let price: Prisma.Decimal | null = null;
  if (item.price !== undefined) {
    price = parseApiPrice(item.price);
    if (!price) return itemFailure(index, "INVALID_PRICE");
  }
  let discountPrice: Prisma.Decimal | null | undefined;
  if (item.discountPrice === null) discountPrice = null;
  else if (item.discountPrice !== undefined) {
    discountPrice = parseApiPrice(item.discountPrice);
    if (!discountPrice) return itemFailure(index, "INVALID_PRICE");
  }
  if (price && discountPrice && !discountPrice.lt(price)) return itemFailure(index, "INVALID_DISCOUNT");

  let asOf: Date | null = null;
  if (item.asOf !== undefined) {
    asOf = parseIsoTime(item.asOf);
    if (!asOf || asOf.getTime() > now.getTime() + SELLER_API_FUTURE_AS_OF_MS) return itemFailure(index, "INVALID_AS_OF");
  }
  return { index, target, stock, price, discountPrice, asOf };
}

export function isItemFailure(value: ParsedItem | ItemFailure): value is ItemFailure {
  return "status" in value && value.status === "FAILED";
}

// ---- Latest change wins ---------------------------------------------------------------------------------------------

/**
 * Stock-history reasons written by orders (never by a person): checkout (app/api/orders/route.ts), the cancel restore
 * (lib/order-fulfillment.ts restoreCancelledStoreOrderInventory) and the return restore
 * (app/api/vendor/[storeId]/returns/route.ts). scripts/seller-api-1.test.ts keeps these in step with those files.
 */
export const ORDER_DRIVEN_STOCK_REASONS = {
  checkout: "Customer order stock deduction",
  cancelLike: "Sifariş % ləğv edildiyi üçün stok bərpa edildi",
  returnLike: "Qaytarılan sifariş məhsulu qəbul edildi (%",
} as const;

export function isOrderDrivenStockReason(reason: string): boolean {
  if (reason === ORDER_DRIVEN_STOCK_REASONS.checkout) return true;
  if (/^Sifariş .+ ləğv edildiyi üçün stok bərpa edildi$/.test(reason)) return true;
  return reason.startsWith("Qaytarılan sifariş məhsulu qəbul edildi (");
}

/** True when `asOf` is older than either the last API value or the last change made outside the API. */
export function isStale(asOf: Date | null, lastApiAsOf: Date | null, lastOutsideChangeAt: Date | null): boolean {
  if (!asOf) return false;
  if (lastApiAsOf && asOf.getTime() < lastApiAsOf.getTime()) return true;
  return Boolean(lastOutsideChangeAt && asOf.getTime() < lastOutsideChangeAt.getTime());
}

/** The time of the last price change made outside the API: `updatedAt` when it is later than the API's own last write. */
export function outsidePriceChangeAt(row: { updatedAt: Date; apiPriceAt: Date | null }): Date | null {
  return !row.apiPriceAt || row.updatedAt.getTime() > row.apiPriceAt.getTime() ? row.updatedAt : null;
}

// ---- Decisions ------------------------------------------------------------------------------------------------------

export type StockDecision =
  | { kind: "UNCHANGED"; quantity: number }
  | { kind: "SET"; quantity: number; previous: number; delta: number }
  | { kind: "FAILED"; code: SellerApiItemCode };

/** The number to store for one stock row (called under its row lock with fresh values). */
export function decideStock(input: {
  mode: SellerApiStockMode; sent: number; openUnits: number; current: { quantity: number; reserved: number };
  asOf: Date | null; lastApiAsOf: Date | null; lastOutsideChangeAt: Date | null;
}): StockDecision {
  if (isStale(input.asOf, input.lastApiAsOf, input.lastOutsideChangeAt)) return { kind: "FAILED", code: "STALE_UPDATE" };
  const quantity = input.mode === "ON_HAND" ? Math.max(0, input.sent - Math.max(0, input.openUnits)) : input.sent;
  if (quantity < input.current.reserved) return { kind: "FAILED", code: "STOCK_BELOW_RESERVED" };
  if (quantity === input.current.quantity) return { kind: "UNCHANGED", quantity };
  return { kind: "SET", quantity, previous: input.current.quantity, delta: quantity - input.current.quantity };
}

type Dec = Prisma.Decimal;
const same = (left: Dec | null, right: Dec | null) => (left === null || right === null ? left === right : left.eq(right));

export type PriceDecision =
  | { kind: "UNCHANGED" }
  | { kind: "SET"; price: Dec | null; discountPrice: Dec | null }
  | { kind: "FAILED"; code: SellerApiItemCode };

/**
 * New price / discount of a product or a variant (the editor rules of lib/vendor-product-patch.ts):
 *  - product: discount < price; and every variant WITHOUT its own price whose own discount is set must stay below the
 *    new product price (VARIANT_DISCOUNT_CONFLICT);
 *  - variant: its own price may stay empty (it then uses the product price); its discount must be below its own price,
 *    or below the product price when it has none.
 */
export function decidePrice(input: {
  target: "product" | "variant";
  sentPrice: Dec | null;
  sentDiscount: Dec | null | undefined;
  current: { price: Dec | null; discountPrice: Dec | null };
  productPrice: Dec;
  inheritingVariantDiscounts?: readonly Dec[];
  asOf: Date | null; lastApiAsOf: Date | null; lastOutsideChangeAt: Date | null;
}): PriceDecision {
  if (isStale(input.asOf, input.lastApiAsOf, input.lastOutsideChangeAt)) return { kind: "FAILED", code: "STALE_UPDATE" };
  const price = input.sentPrice ?? input.current.price;
  const discountPrice = input.sentDiscount === undefined ? input.current.discountPrice : input.sentDiscount;
  const base = input.target === "variant" ? price ?? input.productPrice : price;
  if (!base) return { kind: "FAILED", code: "INVALID_PRICE" };
  if (discountPrice && !discountPrice.lt(base)) return { kind: "FAILED", code: "INVALID_DISCOUNT" };
  if (input.target === "product" && input.sentPrice && (input.inheritingVariantDiscounts ?? []).some((discount) => !discount.lt(input.sentPrice!))) {
    return { kind: "FAILED", code: "VARIANT_DISCOUNT_CONFLICT" };
  }
  if (same(price, input.current.price) && same(discountPrice, input.current.discountPrice)) return { kind: "UNCHANGED" };
  return { kind: "SET", price, discountPrice };
}
