/**
 * STOCK-PRICE-EXCEL-1: the rules of one row, without a database: what a cell means, what a row would change, whether a row
 * is still as the seller saw it in the preview, and what exactly is written by the apply and the undo.
 *
 *  - An empty cell keeps the value. Stock is "available now", saved as typed (the number of the "Anbar qalığı" page).
 *    Discount 0 or "-" removes the discount. Price 0 is refused.
 *  - A row is all or nothing: when one of its cells is refused, nothing of the row is written.
 *  - Prices of a size/colour are the ones a buyer pays (lib/product-variants.ts variantPriceInputs): without its own price
 *    it uses the product's price and discount. Giving it its own price switches the product's discount off for it, so the
 *    price and the discount are always decided together (variantPriceWrite) and the buyer gets exactly the previewed pair.
 *  - When ALL sizes/colours on sale stood at the product's price and the file moves all of them to the same new price, the
 *    PRODUCT's price is changed (scope PRODUCT): product cards, sorting and filters use it. Otherwise only the named
 *    sizes/colours change (scope VARIANT).
 *  - "Still as in the preview" looks only at what the row itself changes (SMALL-FOLLOWUPS-1): the stock number for a row
 *    that changes the stock, the price and discount (one pair, see above) for a row that changes one of them, both for a row
 *    that changes both. A sale therefore never stops a price-only row, and such a row never writes the stock.
 */
import { Prisma } from "@prisma/client";
import { looksLikeDateText, parseImportInteger, parseImportNumberCell, parseImportPrice } from "@/lib/catalog-import-values";
import { variantPriceInputs } from "@/lib/product-variants";
import type { StockPriceReason } from "@/lib/stock-price-text";
import type { StockPriceFileRow, StockPriceValueField } from "@/lib/stock-price-file";

export type Dec = Prisma.Decimal;
export type PricePair = { price: Dec; discountPrice: Dec | null };
export type OwnPrice = { price: Dec | null; discountPrice: Dec | null };

export const STOCK_MAX = 1_000_000;
const PRICE_MAX = new Prisma.Decimal("9999999999.99");

export const sameMoney = (left: Dec | null | undefined, right: Dec | null | undefined) => (!left || !right ? !left && !right : left.eq(right));
export const samePair = (left: PricePair, right: PricePair) => left.price.eq(right.price) && sameMoney(left.discountPrice, right.discountPrice);
export const sameOwn = (left: OwnPrice, right: OwnPrice) => sameMoney(left.price, right.price) && sameMoney(left.discountPrice, right.discountPrice);

/** undefined = the cell is empty (keep); discount null = remove. */
export type RowValues = { price?: Dec; discount?: Dec | null; stock?: number };
export type Refusal = { reason: StockPriceReason };
export const isRefusal = (value: object): value is Refusal => "reason" in value;

function dateReason(text: string): StockPriceReason {
  return `EXCEL_DATE:${text.slice(0, 28)}`;
}

function moneyCell(text: string, numeric: boolean): Dec | Refusal {
  const value = numeric ? parseImportNumberCell(text)?.value ?? null : parseImportPrice(text);
  if (value === null || !Number.isFinite(value) || value < 0) return { reason: "PRICE_FORMAT" };
  const money = new Prisma.Decimal(value.toFixed(2));
  return money.gt(PRICE_MAX) ? { reason: "PRICE_FORMAT" } : money;
}

/** The value cells of a row, or the reason of the first one that cannot be read. */
export function parseRowValues(row: Pick<StockPriceFileRow, "price" | "discount" | "stock" | "num" | "merged">): RowValues | Refusal {
  const values: RowValues = {};
  const numeric = (field: StockPriceValueField) => Boolean(row.num?.includes(field));
  if (row.merged?.length) return { reason: "MERGED" };
  for (const field of ["price", "discount", "stock"] as const) {
    const text = row[field]?.trim();
    if (!text) continue;
    if (text.startsWith("=")) return { reason: "FORMULA" };
    if (!numeric(field) && looksLikeDateText(text)) return { reason: dateReason(text) };
    if (field === "stock") {
      const number = numeric(field) ? Number(text) : parseImportInteger(text);
      if (number === null || !Number.isInteger(number) || number < 0) return { reason: "STOCK_FORMAT" };
      if (number > STOCK_MAX) return { reason: "STOCK_RANGE" };
      values.stock = number;
    } else if (field === "discount" && /^[-–—]$/.test(text)) {
      values.discount = null;
    } else {
      const money = moneyCell(text, numeric(field));
      if (isRefusal(money)) return money;
      if (field === "discount") values.discount = money.isZero() ? null : money;
      else if (money.isZero()) return { reason: "PRICE_FORMAT" };
      else values.price = money;
    }
  }
  return values;
}

export type VariantState = OwnPrice & { id: string; isActive: boolean };
export type ProductState = { id: string; status: string } & PricePair & {
  variants: VariantState[];
  /** The stock rows of the product and its variants. */
  inventory: { id: string; variantId: string | null; quantity: number; reserved: number }[];
};

/** The price pair a buyer sees for this row (without a campaign). */
export function buyerPair(product: PricePair, variant: OwnPrice | null): PricePair {
  return variantPriceInputs<Dec>(product.price, product.discountPrice, variant);
}

/** The sizes/colours that use the product's price but have their own discount must stay below a new product price. */
export function conflictsWithVariantDiscount(product: ProductState, price: Dec, except: ReadonlySet<string> = new Set()): boolean {
  return product.variants.some((variant) => !except.has(variant.id) && variant.price === null && variant.discountPrice !== null && !variant.discountPrice.lt(price));
}

export type RowDecision = {
  status: "CHANGE" | "UNCHANGED" | "REFUSED"; reason: StockPriceReason | null;
  inventoryId: string | null; oldQuantity: number | null; newQuantity: number | null;
  oldPrice: Dec; oldDiscountPrice: Dec | null;
  /** The wanted pair; null when the row has no price or discount cell. */
  newPrice: Dec | null; newDiscountPrice: Dec | null;
  ownPrice: Dec | null; ownDiscountPrice: Dec | null;
};

/** What one file row would do to the product (variantId null) or to one of its sizes/colours, judged on the state of now. */
export function decideRow(values: RowValues | Refusal, product: ProductState, variantId: string | null): RowDecision {
  const variant = variantId ? product.variants.find((row) => row.id === variantId) ?? null : null;
  const stock = product.inventory.find((row) => row.variantId === variantId) ?? null;
  const old = buyerPair(product, variant);
  const base: RowDecision = {
    status: "REFUSED", reason: null, inventoryId: stock?.id ?? null, oldQuantity: stock?.quantity ?? null, newQuantity: null,
    oldPrice: old.price, oldDiscountPrice: old.discountPrice, newPrice: null, newDiscountPrice: null,
    ownPrice: variant?.price ?? null, ownDiscountPrice: variant?.discountPrice ?? null,
  };
  const refuse = (reason: StockPriceReason): RowDecision => ({ ...base, reason });
  if (product.status === "ARCHIVED") return refuse("ARCHIVED");
  if (variantId && !variant) return refuse("NOT_FOUND");
  if (variant && !variant.isActive) return refuse("VARIANT_OFF");
  if (isRefusal(values)) return refuse(values.reason);

  if (values.stock !== undefined) {
    if (!variantId && product.variants.some((row) => row.isActive)) return refuse("HAS_VARIANTS");
    if (!stock) return refuse("NOT_FOUND");
    if (values.stock < stock.reserved) return refuse("STOCK_RESERVED");
    base.newQuantity = values.stock;
  }
  if (values.price !== undefined || values.discount !== undefined) {
    const wanted: PricePair = { price: values.price ?? old.price, discountPrice: values.discount === undefined ? old.discountPrice : values.discount };
    if (!samePair(wanted, old)) {
      if (wanted.discountPrice && !wanted.discountPrice.lt(wanted.price)) return refuse("DISCOUNT_NOT_LOWER");
      if (!variantId && conflictsWithVariantDiscount(product, wanted.price)) return refuse("VARIANT_DISCOUNT");
    }
    base.newPrice = wanted.price;
    base.newDiscountPrice = wanted.discountPrice;
  }
  const changed = (base.newQuantity !== null && base.newQuantity !== base.oldQuantity) || pairChanged(base);
  return { ...base, status: changed ? "CHANGE" : "UNCHANGED" };
}

export type SavedRow = {
  variantId: string | null; inventoryId: string | null; oldQuantity: number | null; newQuantity: number | null;
  oldPrice: Dec | null; oldDiscountPrice: Dec | null; newPrice: Dec | null; newDiscountPrice: Dec | null;
  ownPrice: Dec | null; ownDiscountPrice: Dec | null; priceScope: string | null;
};
type PriceColumns = Pick<SavedRow, "oldPrice" | "oldDiscountPrice" | "newPrice" | "newDiscountPrice">;

/** The row changes the price or the discount. */
export function pairChanged(row: PriceColumns): boolean {
  return row.newPrice !== null && !(sameMoney(row.newPrice, row.oldPrice) && sameMoney(row.newDiscountPrice, row.oldDiscountPrice));
}
export const quantityChanged = (row: Pick<SavedRow, "oldQuantity" | "newQuantity">) => row.newQuantity !== null && row.newQuantity !== row.oldQuantity;

/**
 * PRODUCT or VARIANT for the price rows of one product's sizes/colours (`rows` = every accepted row of the file that names
 * one of them, changed or not).
 */
export function variantPriceScope(product: ProductState, rows: readonly (PriceColumns & { variantId: string | null })[]): "PRODUCT" | "VARIANT" {
  const active = product.variants.filter((variant) => variant.isActive);
  const byVariant = new Map(rows.map((row) => [row.variantId, row]));
  const first = rows.find((row) => row.newPrice !== null);
  if (!first || !active.length || active.some((variant) => !byVariant.has(variant.id))) return "VARIANT";
  for (const variant of active) {
    const row = byVariant.get(variant.id)!;
    if (row.newPrice === null || !sameMoney(row.newPrice, first.newPrice) || !sameMoney(row.newDiscountPrice, first.newDiscountPrice)) return "VARIANT";
    if (!sameMoney(row.oldPrice, product.price) || !sameMoney(row.oldDiscountPrice, product.discountPrice)) return "VARIANT";
  }
  return conflictsWithVariantDiscount(product, first.newPrice!, new Set(active.map((variant) => variant.id))) ? "VARIANT" : "PRODUCT";
}

/** What the size/colour row itself must hold so that the buyer gets `wanted`; null = it already does. */
export function variantPriceWrite(product: PricePair, own: OwnPrice, wanted: PricePair): OwnPrice | null {
  if (samePair(buyerPair(product, own), wanted)) return null;
  if (own.price === null && wanted.discountPrice && wanted.price.eq(product.price)) return { price: null, discountPrice: wanted.discountPrice };
  return { price: wanted.price, discountPrice: wanted.discountPrice };
}

export type ProductPlan<Row> = {
  applied: Row[]; skipped: Row[];
  stock: { inventoryId: string; from: number; to: number }[];
  product: PricePair | null;
  variants: ({ id: string } & OwnPrice)[];
};

const oldPair = (row: SavedRow): PricePair => ({ price: row.oldPrice!, discountPrice: row.oldDiscountPrice });
const newPair = (row: SavedRow): PricePair => ({ price: row.newPrice!, discountPrice: row.newDiscountPrice });
const ownPair = (row: SavedRow): OwnPrice => ({ price: row.ownPrice, discountPrice: row.ownDiscountPrice });

/** What this row changes still holds the given values: `quantity` and `price` are only compared when the row changes them. */
function stillHolds(product: ProductState, row: SavedRow, quantity: number | null, price: () => PricePair, own: OwnPrice | null): boolean {
  const variant = row.variantId ? product.variants.find((item) => item.id === row.variantId) : null;
  if (row.variantId && !variant?.isActive) return false;
  if (quantityChanged(row)) {
    if (!row.variantId && product.variants.some((item) => item.isActive)) return false;
    const stock = product.inventory.find((item) => item.variantId === row.variantId);
    if (!stock || stock.id !== row.inventoryId || stock.quantity !== quantity) return false;
  }
  return !pairChanged(row) || (samePair(buyerPair(product, variant ?? null), price()) && (!variant || !own || sameOwn(variant, own)));
}

const activeIds = (product: ProductState) => product.variants.filter((variant) => variant.isActive).map((variant) => variant.id).sort().join();

/**
 * The writes for the rows of ONE product, decided on its state under the row locks. A row is skipped when a value it would
 * change is not exactly as it was in the preview. The rows that move the product's own price together (scope PRODUCT of sizes/colours) are applied
 * together or not at all.
 */
export function planApply<Row extends SavedRow>(product: ProductState | null, rows: readonly Row[]): ProductPlan<Row> {
  const plan: ProductPlan<Row> = { applied: [], skipped: [], stock: [], product: null, variants: [] };
  if (!product || product.status === "ARCHIVED") return { ...plan, skipped: [...rows] };
  const holds = (row: Row) => stillHolds(product, row, row.oldQuantity, () => oldPair(row), ownPair(row));
  const together = rows.filter((row) => row.variantId !== null && row.priceScope === "PRODUCT");
  const togetherOk = together.every(holds) && (!together.length || (
    activeIds(product) === together.map((row) => row.variantId!).sort().join()
    && !conflictsWithVariantDiscount(product, together[0].newPrice!, new Set(together.map((row) => row.variantId!)))));
  for (const row of rows) {
    const ok = together.includes(row) ? togetherOk : holds(row) && (row.variantId !== null || !pairChanged(row) || !conflictsWithVariantDiscount(product, row.newPrice!));
    (ok ? plan.applied : plan.skipped).push(row);
    if (!ok) continue;
    if (quantityChanged(row)) plan.stock.push({ inventoryId: row.inventoryId!, from: row.oldQuantity!, to: row.newQuantity! });
    if (pairChanged(row) && (row.variantId === null || together.includes(row))) plan.product = newPair(row);
  }
  const after = plan.product ?? product;
  for (const row of plan.applied) {
    if (row.variantId === null || !pairChanged(row)) continue;
    const write = variantPriceWrite(after, ownPair(row), newPair(row));
    if (write) plan.variants.push({ id: row.variantId, ...write });
  }
  return plan;
}

/**
 * The undo of the applied rows of ONE product: only what the row changed goes back, and only while it still is what the
 * update wrote (otherwise the row is skipped: the stock it set was sold since, its price was changed again, another file).
 */
export function planUndo<Row extends SavedRow>(product: ProductState | null, rows: readonly Row[]): ProductPlan<Row> {
  const plan: ProductPlan<Row> = { applied: [], skipped: [], stock: [], product: null, variants: [] };
  if (!product || product.status === "ARCHIVED") return { ...plan, skipped: [...rows] };
  const productRow = rows.find((row) => row.variantId === null && pairChanged(row));
  const holds = (row: Row) => stillHolds(product, row, row.newQuantity, () => newPair(row), null);
  const together = rows.filter((row) => row.variantId !== null && row.priceScope === "PRODUCT");
  const restored = together.length ? oldPair(together[0]) : productRow ? oldPair(productRow) : null;
  const others = new Set(together.map((row) => row.variantId!));
  const productOk = Boolean(restored) && !conflictsWithVariantDiscount(product, restored!.price, others);
  const togetherOk = productOk && together.every(holds) && activeIds(product) === [...others].sort().join();
  const productRowOk = productOk && Boolean(productRow && holds(productRow));
  const after: PricePair = (together.length ? togetherOk : productRowOk) ? restored! : product;
  if (after !== product) plan.product = after;
  for (const row of rows) {
    let ok = together.includes(row) ? togetherOk : row === productRow ? productRowOk : holds(row);
    // A size/colour may go back to "uses the product's price" only when that still gives the buyer the old price.
    if (ok && row.variantId !== null && pairChanged(row) && !samePair(buyerPair(after, ownPair(row)), oldPair(row))) ok = false;
    (ok ? plan.applied : plan.skipped).push(row);
    if (!ok) continue;
    if (quantityChanged(row)) plan.stock.push({ inventoryId: row.inventoryId!, from: row.newQuantity!, to: row.oldQuantity! });
    if (row.variantId !== null && pairChanged(row)) {
      const current = product.variants.find((variant) => variant.id === row.variantId)!;
      if (!sameOwn(current, ownPair(row))) plan.variants.push({ id: row.variantId, ...ownPair(row) });
    }
  }
  return plan;
}
