/**
 * SELLER-API-1: the database part of POST /api/seller/v1/stock-price. The rules are in lib/seller-api-stock-price.ts.
 *
 * 1. Resolve (no locks): codes and ids are looked up ONLY inside the key's store. A code that is both a product code and
 *    a variant code there is SKU_AMBIGUOUS; a variant code of another store is NOT_FOUND (never "belongs to another
 *    store"). Two items naming the same stock row / price row are both DUPLICATE_TARGET.
 * 2. Write in chunks of at most 100 items, one ReadCommitted transaction each, lock_timeout 5 s, locks in the order of
 *    checkout (app/api/orders/route.ts) and the product editor: Product rows in id order (FOR UPDATE when a price of that
 *    product changes, else FOR SHARE, which a checkout also takes), then the targeted Inventory rows FOR UPDATE in id order.
 *    Under those locks everything is read again: status, prices, stock, open units (lib/seller-api-catalog.ts) and the last
 *    stock change made outside the API. A chunk that cannot get its locks answers BUSY_RETRY for its items; the other
 *    chunks are not affected. An item is all or nothing: when its stock or its price is refused, nothing of it is written.
 * 3. Writes: Inventory.quantity + apiStockAsOf and one InventoryAdjustment (actor = the store's seller account, reason
 *    "Satıcı API (açar …)" = approved text T12, sellerApiKeyId); Product / ProductVariant price, discountPrice, apiPriceAt
 *    and updatedAt (the same instant), apiPriceAsOf. Nothing else is written: no status, no stock alert, no e-mail.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { normalizeSku } from "@/lib/sku-normalization";
import { findExistingProductSkuMatches } from "@/lib/catalog-import-persistence";
import { loadOpenUnits, openUnitKey } from "@/lib/seller-api-catalog";
import { sellerApiStockReason, type SellerApiStockMode } from "@/lib/seller-api-key";
import {
  decidePrice, decideStock, itemFailure, ORDER_DRIVEN_STOCK_REASONS, outsidePriceChangeAt,
  type ItemFailure, type ParsedItem, type SellerApiItemCode,
} from "@/lib/seller-api-stock-price";

export const SELLER_API_CHUNK_SIZE = 100;
export const SELLER_API_LOCK_TIMEOUT = "5s";

const CANONICAL = (column: Prisma.Sql) => Prisma.sql`(translate(btrim(normalize(${column}, NFKC), ' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13)), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') COLLATE "C")`;

type Raw = Pick<PrismaClient, "$queryRaw">;

/**
 * Variant codes of THIS store (same canonical comparison and index condition as lib/catalog-import-persistence.ts, so
 * the global index ProductVariant_sku_canonical_key is used; the store is checked through the product).
 */
export async function findStoreVariantSkuMatches(db: Raw, storeId: string, skus: readonly string[]): Promise<Array<{ id: string; productId: string; incomingSku: string }>> {
  const candidates = [...new Set(skus.flatMap((sku) => { const key = normalizeSku(sku); return key ? [key] : []; }))];
  if (!candidates.length) return [];
  const values = candidates.map((sku) => Prisma.sql`(${sku}::text)`);
  return db.$queryRaw(Prisma.sql`
    SELECT variant."id", variant."productId", incoming."sku" AS "incomingSku"
    FROM (VALUES ${Prisma.join(values)}) AS incoming("sku")
    JOIN "ProductVariant" AS variant
      ON ${CANONICAL(Prisma.sql`variant."sku"`)} = ${CANONICAL(Prisma.sql`incoming."sku"`)}
    JOIN "Product" AS product ON product."id" = variant."productId" AND product."storeId" = ${storeId}
    WHERE variant."sku" IS NOT NULL
      AND btrim(normalize(variant."sku", NFKC), ' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13)) <> ''
  `);
}

export type ResolvedItem = ParsedItem & { productId: string; variantId: string | null };
export type ItemResult =
  | ItemFailure & { productId?: string; variantId?: string | null }
  | {
    index: number; status: "UPDATED" | "UNCHANGED"; productId: string; variantId: string | null;
    stock?: { sent: number; openUnits: number; quantity: number; previous: number };
    price?: { price: string | null; discountPrice: string | null };
    warnings?: string[];
  };

/** Step 1: store-scoped resolution of every parsed item (ids are verified against the store in step 2). */
export async function resolveItems(db: Raw & Pick<PrismaClient, "product" | "productVariant">, storeId: string, items: readonly ParsedItem[]): Promise<Array<ResolvedItem | ItemFailure>> {
  const skus = items.flatMap((item) => (item.target.kind === "sku" ? [item.target.sku] : []));
  const [productMatches, variantMatches] = skus.length
    ? await Promise.all([findExistingProductSkuMatches(db as never, storeId, skus), findStoreVariantSkuMatches(db, storeId, skus)])
    : [[], []];
  const productBySku = new Map<string, string[]>();
  for (const match of productMatches) { const key = normalizeSku(match.incomingSku)!; productBySku.set(key, [...(productBySku.get(key) ?? []), match.id]); }
  const variantBySku = new Map<string, Array<{ id: string; productId: string }>>();
  for (const match of variantMatches) { const key = normalizeSku(match.incomingSku)!; variantBySku.set(key, [...(variantBySku.get(key) ?? []), match]); }
  const variantIds = items.flatMap((item) => (item.target.kind === "variantId" ? [item.target.id] : []));
  const variants = variantIds.length
    ? await db.productVariant.findMany({ where: { id: { in: variantIds }, product: { storeId } }, select: { id: true, productId: true } })
    : [];
  const variantProduct = new Map(variants.map((variant) => [variant.id, variant.productId]));

  const resolved = items.map((item): ResolvedItem | ItemFailure => {
    if (item.target.kind === "productId") return { ...item, productId: item.target.id, variantId: null };
    if (item.target.kind === "variantId") {
      const productId = variantProduct.get(item.target.id);
      return productId ? { ...item, productId, variantId: item.target.id } : itemFailure(item.index, "NOT_FOUND");
    }
    const products = productBySku.get(item.target.sku) ?? [];
    const variantsForSku = variantBySku.get(item.target.sku) ?? [];
    if (products.length + variantsForSku.length > 1) return itemFailure(item.index, "SKU_AMBIGUOUS");
    if (products.length === 1) return { ...item, productId: products[0], variantId: null };
    if (variantsForSku.length === 1) return { ...item, productId: variantsForSku[0].productId, variantId: variantsForSku[0].id };
    return itemFailure(item.index, "NOT_FOUND");
  });

  // Two items on the same row (stock row or price row): both refused; the seller's system must send one.
  const seen = new Map<string, number>();
  for (const item of resolved) if (!("status" in item)) seen.set(openUnitKey(item.productId, item.variantId), (seen.get(openUnitKey(item.productId, item.variantId)) ?? 0) + 1);
  return resolved.map((item) => ("status" in item || seen.get(openUnitKey(item.productId, item.variantId))! < 2 ? item : itemFailure(item.index, "DUPLICATE_TARGET")));
}

const money = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));

export type WriteContext = { storeId: string; keyId: string; prefix: string; actorUserId: string; stockMode: SellerApiStockMode };

/** The latest stock change of each row made outside the API (every reason except the three order-driven ones). */
async function lastOutsideStockChanges(tx: Prisma.TransactionClient, inventoryIds: readonly string[]): Promise<Map<string, Date>> {
  if (!inventoryIds.length) return new Map();
  const rows = await tx.$queryRaw<Array<{ inventoryId: string; at: Date }>>(Prisma.sql`
    SELECT "inventoryId", MAX("createdAt") AS "at"
    FROM "InventoryAdjustment"
    WHERE "inventoryId" = ANY(${[...inventoryIds]}::text[])
      AND "sellerApiKeyId" IS NULL
      AND "reason" <> ${ORDER_DRIVEN_STOCK_REASONS.checkout}
      AND "reason" NOT LIKE ${ORDER_DRIVEN_STOCK_REASONS.cancelLike}
      AND "reason" NOT LIKE ${ORDER_DRIVEN_STOCK_REASONS.returnLike}
    GROUP BY "inventoryId"
  `);
  return new Map(rows.map((row) => [row.inventoryId, row.at]));
}

/** Step 2 + 3 for one chunk, in one transaction. Returns one result per item. */
export async function writeChunk(tx: Prisma.TransactionClient, context: WriteContext, items: readonly ResolvedItem[], now: Date): Promise<ItemResult[]> {
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${SELLER_API_LOCK_TIMEOUT}'`);
  const priceProducts = new Set(items.filter((item) => item.price || item.discountPrice !== undefined).map((item) => item.productId));
  const productIds = [...new Set(items.map((item) => item.productId))].sort();
  for (const id of productIds) {
    if (priceProducts.has(id)) await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${id} AND "storeId" = ${context.storeId} FOR UPDATE`;
    else await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${id} AND "storeId" = ${context.storeId} FOR SHARE`;
  }
  const stockItems = items.filter((item) => item.stock !== null);
  if (stockItems.length) {
    // "productId" = ANY(...) first: served by Inventory_productId_idx (the pair condition alone cannot use an index
    // because of COALESCE; the 5433 rehearsal showed a full scan of every stock row of the marketplace).
    await tx.$queryRaw(Prisma.sql`
      SELECT "id" FROM "Inventory"
      WHERE "productId" = ANY(${[...new Set(stockItems.map((item) => item.productId))]}::text[])
        AND ("productId", COALESCE("variantId", '')) IN (
        SELECT * FROM UNNEST(${stockItems.map((item) => item.productId)}::text[], ${stockItems.map((item) => item.variantId ?? "")}::text[])
      )
      ORDER BY "id" FOR UPDATE`);
  }
  const products = await tx.product.findMany({
    where: { id: { in: productIds }, storeId: context.storeId },
    select: {
      id: true, status: true, price: true, discountPrice: true, updatedAt: true, apiPriceAt: true, apiPriceAsOf: true,
      inventory: { select: { id: true, variantId: true, quantity: true, reserved: true, apiStockAsOf: true } },
      variants: { select: { id: true, isActive: true, price: true, discountPrice: true, updatedAt: true, apiPriceAt: true, apiPriceAsOf: true } },
      promotionProducts: { where: { promotion: { isActive: true, startsAt: { lte: now }, endsAt: { gte: now }, storeId: context.storeId } }, select: { id: true }, take: 1 },
    },
  });
  const productById = new Map(products.map((product) => [product.id, product]));
  const inventoryIds = products.flatMap((product) => product.inventory.map((row) => row.id));
  const [openUnits, outside] = await Promise.all([
    loadOpenUnits(tx, context.storeId, productIds),
    lastOutsideStockChanges(tx, inventoryIds),
  ]);

  const results: ItemResult[] = [];
  for (const item of items) {
    const product = productById.get(item.productId);
    const fail = (code: SellerApiItemCode): ItemResult => ({ ...itemFailure(item.index, code), productId: item.productId, variantId: item.variantId });
    if (!product) { results.push(itemFailure(item.index, "NOT_FOUND")); continue; }
    if (product.status === "ARCHIVED") { results.push(fail("PRODUCT_ARCHIVED")); continue; }
    const variant = item.variantId ? product.variants.find((row) => row.id === item.variantId) : null;
    if (item.variantId && !variant) { results.push(itemFailure(item.index, "NOT_FOUND")); continue; }

    let stockPlan: { inventoryId: string; quantity: number; previous: number; delta: number; changed: boolean; openUnits: number } | null = null;
    if (item.stock !== null) {
      if (!item.variantId && product.variants.some((row) => row.isActive)) { results.push(fail("PRODUCT_HAS_VARIANTS")); continue; }
      const row = product.inventory.find((stock) => stock.variantId === item.variantId);
      if (!row) { results.push(fail("NOT_FOUND")); continue; }
      const units = openUnits.get(openUnitKey(product.id, item.variantId)) ?? 0;
      const decision = decideStock({
        mode: context.stockMode, sent: item.stock, openUnits: units, current: row,
        asOf: item.asOf, lastApiAsOf: row.apiStockAsOf, lastOutsideChangeAt: outside.get(row.id) ?? null,
      });
      if (decision.kind === "FAILED") { results.push(fail(decision.code)); continue; }
      stockPlan = decision.kind === "SET"
        ? { inventoryId: row.id, quantity: decision.quantity, previous: decision.previous, delta: decision.delta, changed: true, openUnits: units }
        : { inventoryId: row.id, quantity: decision.quantity, previous: decision.quantity, delta: 0, changed: false, openUnits: units };
    }

    let pricePlan: { price: Prisma.Decimal | null; discountPrice: Prisma.Decimal | null; changed: boolean } | null = null;
    if (item.price || item.discountPrice !== undefined) {
      const target = variant ?? product;
      const decision = decidePrice({
        target: variant ? "variant" : "product",
        sentPrice: item.price, sentDiscount: item.discountPrice,
        current: { price: target.price, discountPrice: target.discountPrice },
        productPrice: product.price,
        inheritingVariantDiscounts: variant ? [] : product.variants.filter((row) => row.price === null && row.discountPrice !== null).map((row) => row.discountPrice!),
        asOf: item.asOf, lastApiAsOf: target.apiPriceAsOf, lastOutsideChangeAt: outsidePriceChangeAt(target),
      });
      if (decision.kind === "FAILED") { results.push(fail(decision.code)); continue; }
      pricePlan = decision.kind === "SET"
        ? { price: decision.price, discountPrice: decision.discountPrice, changed: true }
        : { price: target.price, discountPrice: target.discountPrice, changed: false };
    }

    if (stockPlan?.changed) {
      await tx.inventory.update({ where: { id: stockPlan.inventoryId }, data: { quantity: stockPlan.quantity, apiStockAsOf: item.asOf ?? now } });
      await tx.inventoryAdjustment.create({ data: {
        inventoryId: stockPlan.inventoryId, actorUserId: context.actorUserId, delta: stockPlan.delta, previousQuantity: stockPlan.previous,
        newQuantity: stockPlan.quantity, reason: sellerApiStockReason(context.prefix), sellerApiKeyId: context.keyId,
      } });
    }
    if (pricePlan?.changed) {
      const data = { price: pricePlan.price, discountPrice: pricePlan.discountPrice, apiPriceAt: now, apiPriceAsOf: item.asOf ?? now, updatedAt: now };
      if (variant) await tx.productVariant.update({ where: { id: variant.id }, data });
      else await tx.product.update({ where: { id: product.id }, data: { ...data, price: pricePlan.price ?? product.price } });
    }
    const changed = Boolean(stockPlan?.changed || pricePlan?.changed);
    results.push({
      index: item.index,
      status: changed ? "UPDATED" : "UNCHANGED",
      productId: product.id,
      variantId: item.variantId,
      ...(stockPlan ? { stock: { sent: item.stock!, openUnits: stockPlan.openUnits, quantity: stockPlan.quantity, previous: stockPlan.previous } } : {}),
      ...(pricePlan ? { price: { price: money(pricePlan.price), discountPrice: money(pricePlan.discountPrice) } } : {}),
      ...(pricePlan?.changed && product.promotionProducts.length ? { warnings: ["CAMPAIGN_ACTIVE"] } : {}),
    });
  }
  return results;
}

/** A lock that could not be taken in time (55P03), a deadlock (40P01) or a serialization failure: retry later. */
export function isBusyError(error: unknown): boolean {
  const text = error && typeof error === "object" ? JSON.stringify({ code: (error as { code?: unknown }).code, meta: (error as { meta?: unknown }).meta, message: String((error as { message?: unknown }).message ?? "") }) : "";
  return /55P03|40P01|40001|P2034|lock timeout|deadlock/i.test(text);
}
