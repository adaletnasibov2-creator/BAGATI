/**
 * STOCK-PRICE-EXCEL-1: the database part. A "batch" is one uploaded file: PREPARING (rows arrive in pieces) -> READY (the
 * preview; only the two batch tables are written so far) -> APPLYING -> APPLIED -> UNDOING -> UNDONE; a preview the seller
 * does not want is CANCELLED. The rules are in lib/stock-price-rules.ts.
 *
 *  - Codes and ids are looked up ONLY inside the seller's own store; everything else is "not found".
 *  - Apply and undo work in steps of about 100 rows (whole products), one ReadCommitted transaction each: first the batch
 *    row FOR UPDATE (a second tab waits and then finds the next rows, so no row is written twice), then the locks in the
 *    order of checkout: Product rows in id order (FOR UPDATE when its price may change, else FOR SHARE), then the stock
 *    rows in id order FOR UPDATE. The state is read again under these locks; a row is skipped when a value it changes is not
 *    exactly as it was in the preview (undo: as the update left it).
 *  - Stock goes through updateStockRow (lib/vendor-stock-update.ts), the same function as the "Anbar qalığı" page, with
 *    the number the seller saw. Prices: price and discountPrice of Product / ProductVariant, nothing else. No status, no
 *    new row, no delete of a product anywhere in this file.
 *  - At most one unfinished batch per store (partial unique index "StockPriceBatch_storeId_open_key").
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { findExistingProductSkuMatches } from "@/lib/catalog-import-persistence";
import { variantOptionsText } from "@/lib/order-line-variant";
import { normalizeSku } from "@/lib/sku-normalization";
import { updateStockRow } from "@/lib/vendor-stock-update";
import { STOCK_PRICE_MAX_ROWS, STOCK_PRICE_ROWS_PER_REQUEST, type StockPriceFileRow } from "@/lib/stock-price-file";
import { STOCK_PRICE_AUDIT, STOCK_PRICE_TEXT as T, type StockPriceReason } from "@/lib/stock-price-text";
import {
  decideRow, pairChanged, parseRowValues, planApply, planUndo, variantPriceScope,
  type ProductPlan, type ProductState, type SavedRow,
} from "@/lib/stock-price-rules";

export const STOCK_PRICE_STEP_ROWS = 100;
export const STOCK_PRICE_UNDO_MS = 24 * 60 * 60_000;
export const STOCK_PRICE_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const STOCK_PRICE_UPLOADS_PER_HOUR = 20;
/** Four full files of the largest size in an hour: enough to correct a mistake and upload again. */
export const STOCK_PRICE_ROWS_PER_HOUR = 4 * STOCK_PRICE_MAX_ROWS;
export const STOCK_PRICE_PAGE_SIZE = 50;
const OPEN_STATES = ["PREPARING", "READY", "APPLYING", "UNDOING"];
const DONE_STATES = ["APPLIED", "UNDOING", "UNDONE"];
/** Orders whose goods are still on the shelf (checkout already took them off the stock). */
const OPEN_ORDER_STATUSES = ["PENDING", "NEW", "CONFIRMED", "PREPARING", "PROCESSING", "READY"];

export class StockPriceError extends Error {
  constructor(readonly code: "OPEN_BATCH" | "BATCH_OVER" | "NOT_FOUND" | "LIMIT" | "INVALID" | "UNDO_TOO_LATE") {
    super(code);
    this.name = "StockPriceError";
  }
}

type Tx = Prisma.TransactionClient;
type Db = PrismaClient;
const inTransaction = <Result>(db: Db, work: (tx: Tx) => Promise<Result>) => db.$transaction(work, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });

/** The short number in the stock history and audit log ("№ 7KD2QX"). */
export const batchCode = (id: string) => id.slice(-6).toUpperCase();

/** A lock that could not be taken in time, a deadlock or a serialization failure: nothing was written, try again. */
export function isBusy(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, meta, message } = error as { code?: unknown; meta?: unknown; message?: unknown };
  return /55P03|40P01|40001|P2034|P2028|lock timeout|deadlock/i.test(`${String(code ?? "")} ${JSON.stringify(meta ?? "")} ${String(message ?? "")}`);
}

// ---- Create + rows ---------------------------------------------------------------------------------------------------

/** A new PREPARING batch. An older preview that was never applied is cancelled; a half applied one must be finished first. */
export async function createStockPriceBatch(db: Db, input: { storeId: string; actorUserId: string; sourceName: string; totalRows: number; now: Date }): Promise<{ id: string }> {
  const { storeId, now } = input;
  if (!Number.isInteger(input.totalRows) || input.totalRows < 1 || input.totalRows > STOCK_PRICE_MAX_ROWS) throw new StockPriceError("INVALID");
  const lastHour = await db.stockPriceBatch.aggregate({ _sum: { totalRows: true }, _count: true, where: { storeId, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
  if (lastHour._count >= STOCK_PRICE_UPLOADS_PER_HOUR || (lastHour._sum.totalRows ?? 0) + input.totalRows > STOCK_PRICE_ROWS_PER_HOUR) throw new StockPriceError("LIMIT");
  // Old batches of this store go away here (their rows with them, by the foreign key).
  await db.stockPriceBatch.deleteMany({ where: { storeId, createdAt: { lt: new Date(now.getTime() - STOCK_PRICE_RETENTION_MS) }, state: { in: ["APPLIED", "UNDONE", "CANCELLED"] } } });
  try {
    return await inTransaction(db, async (tx) => {
      const open = await tx.stockPriceBatch.findMany({ where: { storeId, state: { in: OPEN_STATES } }, select: { id: true } });
      for (const { id } of open) {
        const batch = await lockBatch(tx, storeId, id);
        if (batch.state === "PREPARING" || batch.state === "READY") await cancel(tx, id);
        else if (OPEN_STATES.includes(batch.state)) throw new StockPriceError("OPEN_BATCH");
      }
      return tx.stockPriceBatch.create({ data: { storeId, actorUserId: input.actorUserId, sourceName: input.sourceName.slice(0, 200), totalRows: input.totalRows, createdAt: now }, select: { id: true } });
    });
  } catch (error) {
    if (error && typeof error === "object" && (error as { code?: unknown }).code === "P2002") throw new StockPriceError("OPEN_BATCH");
    throw error;
  }
}

async function cancel(tx: Tx, batchId: string) {
  await tx.stockPriceBatchRow.deleteMany({ where: { batchId } });
  await tx.stockPriceBatch.update({ where: { id: batchId }, data: { state: "CANCELLED" } });
}

/** The store's batch, locked until the end of the transaction. Another store's batch does not exist here. */
async function lockBatch(tx: Tx, storeId: string, batchId: string) {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'");
  await tx.$queryRaw`SELECT "id" FROM "StockPriceBatch" WHERE "id" = ${batchId} AND "storeId" = ${storeId} FOR UPDATE`;
  const batch = await tx.stockPriceBatch.findFirst({ where: { id: batchId, storeId } });
  if (!batch) throw new StockPriceError("NOT_FOUND");
  return batch;
}

const CANONICAL = (column: Prisma.Sql) => Prisma.sql`(translate(btrim(normalize(${column}, NFKC), ' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13)), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') COLLATE "C")`;

/** Size/colour codes of THIS store (the comparison of lib/catalog-import-persistence.ts, so the same index is used). */
export async function storeVariantCodes(db: Pick<Tx, "$queryRaw">, storeId: string, codes: readonly string[]) {
  if (!codes.length) return [];
  return db.$queryRaw<{ id: string; productId: string; incomingSku: string }[]>(Prisma.sql`
    SELECT variant."id", variant."productId", incoming."sku" AS "incomingSku"
    FROM (VALUES ${Prisma.join(codes.map((code) => Prisma.sql`(${code}::text)`))}) AS incoming("sku")
    JOIN "ProductVariant" AS variant ON ${CANONICAL(Prisma.sql`variant."sku"`)} = ${CANONICAL(Prisma.sql`incoming."sku"`)}
    JOIN "Product" AS product ON product."id" = variant."productId" AND product."storeId" = ${storeId}
    WHERE variant."sku" IS NOT NULL
      AND btrim(normalize(variant."sku", NFKC), ' ' || chr(9) || chr(10) || chr(11) || chr(12) || chr(13)) <> ''`);
}

type Target = { productId: string; variantId: string | null };
const ID_TEXT = /^[A-Za-z0-9_-]{1,40}$/;

/** File rows -> the product or size/colour they name, or the reason why not. */
export async function resolveTargets(db: Pick<Tx, "$queryRaw" | "product" | "productVariant">, storeId: string, rows: readonly Pick<StockPriceFileRow, "id" | "code">[]): Promise<(Target | { reason: StockPriceReason })[]> {
  const ids = [...new Set(rows.flatMap((row) => (row.id && ID_TEXT.test(row.id) ? [row.id] : [])))];
  const codes = [...new Set(rows.flatMap((row) => { const code = normalizeSku(row.code ?? ""); return code && code.length <= 80 ? [code] : []; }))];
  const [products, variants, productCodes, variantCodes] = await Promise.all([
    ids.length ? db.product.findMany({ where: { id: { in: ids }, storeId }, select: { id: true } }) : [],
    ids.length ? db.productVariant.findMany({ where: { id: { in: ids }, product: { storeId } }, select: { id: true, productId: true } }) : [],
    codes.length ? findExistingProductSkuMatches(db as never, storeId, codes) : [],
    storeVariantCodes(db, storeId, codes),
  ]);
  const byId = new Map<string, Target>([
    ...products.map((row): [string, Target] => [row.id, { productId: row.id, variantId: null }]),
    ...variants.map((row): [string, Target] => [row.id, { productId: row.productId, variantId: row.id }]),
  ]);
  const byCode = new Map<string, Target[]>();
  const add = (code: string, target: Target) => { const key = normalizeSku(code)!; byCode.set(key, [...(byCode.get(key) ?? []), target]); };
  for (const match of productCodes) add(match.incomingSku, { productId: match.id, variantId: null });
  for (const match of variantCodes) add(match.incomingSku, { productId: match.productId, variantId: match.id });

  return rows.map((row): Target | { reason: StockPriceReason } => {
    const code = normalizeSku(row.code ?? "");
    const named = code ? byCode.get(code) ?? [] : [];
    if (row.id) {
      const target = byId.get(row.id);
      if (!target) return { reason: "NOT_FOUND" };
      // Only ONE column was sorted in Excel: the code next to our id then belongs to another product. The product's own
      // code next to one of its sizes is right (the download writes it when the size has no code), and a code that
      // Excel changed ("0012" -> "12") names nothing, so the id decides.
      const fits = named.some((other) => other.productId === target.productId && (other.variantId === null || other.variantId === target.variantId));
      return named.length && !fits ? { reason: "ID_MISMATCH" } : target;
    }
    if (!code) return { reason: "NO_CODE" };
    if (named.length > 1) return { reason: "AMBIGUOUS" };
    return named[0] ?? { reason: "NOT_FOUND" };
  });
}

const productSelect = {
  id: true, name: true, status: true, price: true, discountPrice: true,
  variants: { select: { id: true, name: true, options: true, isActive: true, price: true, discountPrice: true } },
  inventory: { select: { id: true, variantId: true, quantity: true, reserved: true } },
} as const;

async function loadProducts(db: Pick<Tx, "product">, storeId: string, productIds: readonly string[]) {
  const rows = await db.product.findMany({ where: { id: { in: [...productIds] }, storeId }, select: productSelect });
  return new Map(rows.map((row) => [row.id, row]));
}

async function openUnits(db: Pick<Tx, "$queryRaw">, storeId: string, productIds: readonly string[]): Promise<Map<string, number>> {
  if (!productIds.length) return new Map();
  const rows = await db.$queryRaw<{ productId: string; variantId: string | null; units: number }[]>(Prisma.sql`
    SELECT item."productId", item."variantId", SUM(item."quantity")::int AS "units"
    FROM "OrderItem" AS item JOIN "StoreOrder" AS part ON part."id" = item."storeOrderId"
    WHERE part."storeId" = ${storeId} AND part."status"::text IN (${Prisma.join(OPEN_ORDER_STATUSES)})
      AND item."productId" = ANY(${[...productIds]}::text[]) AND NOT (item."variantId" IS NULL AND item."variantName" IS NOT NULL)
    GROUP BY item."productId", item."variantId"`);
  return new Map(rows.map((row) => [`${row.productId}:${row.variantId ?? ""}`, Number(row.units)]));
}

/** "Rəng: Qara · Ölçü: M", or the variant's name when it has no options. */
export function variantOptionsLabel(variant: { name: string; options: unknown }): string {
  return variantOptionsText(variant.options) || variant.name.trim();
}

/** Saves one piece of the file with today's values next to the new ones. Sending the same piece twice changes nothing. */
export async function addStockPriceRows(db: Db, input: { storeId: string; batchId: string; rows: readonly StockPriceFileRow[] }): Promise<{ received: number }> {
  const { storeId, batchId, rows } = input;
  if (!rows.length || rows.length > STOCK_PRICE_ROWS_PER_REQUEST) throw new StockPriceError("INVALID");
  const batch = await db.stockPriceBatch.findFirst({ where: { id: batchId, storeId }, select: { state: true } });
  if (!batch) throw new StockPriceError("NOT_FOUND");
  if (batch.state !== "PREPARING") throw new StockPriceError("BATCH_OVER");
  const targets = await resolveTargets(db, storeId, rows);
  const productIds = [...new Set(targets.flatMap((target) => ("reason" in target ? [] : [target.productId])))];
  const [products, units] = await Promise.all([loadProducts(db, storeId, productIds), openUnits(db, storeId, productIds)]);
  const data = rows.map((row, index): Prisma.StockPriceBatchRowCreateManyInput => {
    const target = targets[index];
    const head = { batchId, rowNumber: row.n, code: row.code?.slice(0, 100) ?? null };
    if ("reason" in target) return { ...head, status: target.reason === "NOT_FOUND" ? "NOT_FOUND" : "REFUSED", reason: target.reason };
    const product = products.get(target.productId);
    if (!product) return { ...head, status: "NOT_FOUND", reason: "NOT_FOUND" };
    const variant = target.variantId ? product.variants.find((item) => item.id === target.variantId) : null;
    const decision = decideRow(parseRowValues(row), product, target.variantId);
    const open = units.get(`${target.productId}:${target.variantId ?? ""}`) ?? 0;
    return {
      ...head, ...target, ...decision, openUnits: decision.newQuantity !== null && open > 0 ? open : null,
      label: [product.name, variant ? variantOptionsLabel(variant) : ""].filter(Boolean).join(" — ").slice(0, 300),
    };
  });
  return inTransaction(db, async (tx) => {
    const locked = await lockBatch(tx, storeId, batchId);
    if (locked.state !== "PREPARING") throw new StockPriceError("BATCH_OVER");
    await tx.stockPriceBatchRow.createMany({ data, skipDuplicates: true });
    const received = await tx.stockPriceBatchRow.count({ where: { batchId } });
    if (received > locked.totalRows) throw new StockPriceError("INVALID");
    return { received };
  });
}

// ---- Preview ---------------------------------------------------------------------------------------------------------

const rowSelect = {
  id: true, rowNumber: true, productId: true, variantId: true, inventoryId: true, status: true, oldQuantity: true, newQuantity: true,
  oldPrice: true, newPrice: true, oldDiscountPrice: true, newDiscountPrice: true, ownPrice: true, ownDiscountPrice: true, priceScope: true,
} as const;

function slices<Item>(items: readonly Item[], size: number): Item[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}
function grouped<Item>(items: readonly Item[], key: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) { const group = groups.get(key(item)); if (group) group.push(item); else groups.set(key(item), [item]); }
  return groups;
}

/** All pieces are here: the checks that need the whole file (repeated products, prices of whole products), the counts, READY. */
export async function finishStockPricePreview(db: Db, input: { storeId: string; batchId: string }): Promise<void> {
  const { storeId, batchId } = input;
  await inTransaction(db, async (tx) => {
    const batch = await lockBatch(tx, storeId, batchId);
    if (batch.state === "READY") return;
    if (batch.state !== "PREPARING") throw new StockPriceError("BATCH_OVER");
    const all = await tx.stockPriceBatchRow.findMany({ where: { batchId }, select: rowSelect });
    if (all.length !== batch.totalRows) throw new StockPriceError("INVALID");

    const named = grouped(all.filter((row) => row.productId), (row) => `${row.productId}:${row.variantId ?? ""}`);
    const repeated = new Set([...named.values()].filter((rows) => rows.length > 1).flat().map((row) => row.id));
    const accepted = all.filter((row) => !repeated.has(row.id) && (row.status === "CHANGE" || row.status === "UNCHANGED"));
    const pricedVariants = grouped(accepted.filter((row) => row.variantId && row.newPrice !== null), (row) => row.productId!);
    const priceOnVariants = accepted.filter((row) => !row.variantId && pairChanged(row) && pricedVariants.has(row.productId!)).map((row) => row.id);
    const wholeProduct: string[] = [];
    const candidates = [...pricedVariants].filter(([, rows]) => rows.some(pairChanged)).map(([productId]) => productId);
    for (const ids of slices(candidates, 1000)) {
      const products = await loadProducts(tx, storeId, ids);
      for (const id of ids) {
        const product = products.get(id), rows = pricedVariants.get(id)!;
        if (product && variantPriceScope(product, rows) === "PRODUCT") wholeProduct.push(...rows.map((row) => row.id));
      }
    }
    for (const ids of slices([...repeated], 5000)) await tx.stockPriceBatchRow.updateMany({ where: { id: { in: ids } }, data: { status: "REFUSED", reason: "DUPLICATE" } });
    for (const ids of slices(priceOnVariants, 5000)) await tx.stockPriceBatchRow.updateMany({ where: { id: { in: ids } }, data: { status: "REFUSED", reason: "PRICE_ON_VARIANTS" } });
    for (const ids of slices(wholeProduct, 5000)) await tx.stockPriceBatchRow.updateMany({ where: { id: { in: ids } }, data: { priceScope: "PRODUCT" } });

    const counts = await tx.stockPriceBatchRow.groupBy({ by: ["status"], where: { batchId }, _count: { _all: true } });
    const count = (status: string) => counts.find((row) => row.status === status)?._count._all ?? 0;
    // Rows without a change are only counted; keeping them would store the whole catalogue with every file.
    await tx.stockPriceBatchRow.deleteMany({ where: { batchId, status: "UNCHANGED" } });
    await tx.stockPriceBatch.update({ where: { id: batchId }, data: { state: "READY", changeRows: count("CHANGE"), unchangedRows: count("UNCHANGED"), notFoundRows: count("NOT_FOUND"), refusedRows: count("REFUSED") } });
  });
}

export type StockPriceFilter = "changes" | "problems" | "untouched";
const FILTER_STATUSES: Record<StockPriceFilter, string[]> = { changes: ["CHANGE"], problems: ["NOT_FOUND", "REFUSED"], untouched: ["SKIPPED"] };

/** One page of rows of the store's batch, in file order. */
export async function loadStockPriceRows(db: Pick<Db, "stockPriceBatch" | "stockPriceBatchRow">, input: { storeId: string; batchId: string; filter: StockPriceFilter; page: number }) {
  const batch = await db.stockPriceBatch.findFirst({ where: { id: input.batchId, storeId: input.storeId } });
  if (!batch) throw new StockPriceError("NOT_FOUND");
  // After an undo "untouched" means the undo's own skipped rows.
  const statuses = input.filter === "untouched" && batch.state === "UNDONE" ? ["UNDO_SKIPPED"] : FILTER_STATUSES[input.filter];
  const where = { batchId: batch.id, status: { in: statuses } };
  const [total, rows] = await Promise.all([
    db.stockPriceBatchRow.count({ where }),
    db.stockPriceBatchRow.findMany({ where, orderBy: { rowNumber: "asc" }, skip: (input.page - 1) * STOCK_PRICE_PAGE_SIZE, take: STOCK_PRICE_PAGE_SIZE }),
  ]);
  const money = (value: Prisma.Decimal | null) => value?.toFixed(2) ?? null;
  return {
    batch: batchView(batch), total, page: input.page, pages: Math.max(1, Math.ceil(total / STOCK_PRICE_PAGE_SIZE)),
    rows: rows.map((row) => ({
      n: row.rowNumber, code: row.code, label: row.label, reason: row.reason, openUnits: row.openUnits,
      stock: { old: row.oldQuantity, new: row.newQuantity ?? row.oldQuantity },
      price: { old: money(row.oldPrice), new: money(row.newPrice ?? row.oldPrice) },
      discount: { old: money(row.oldDiscountPrice), new: money(row.newPrice === null ? row.oldDiscountPrice : row.newDiscountPrice) },
    })),
  };
}
export type StockPriceRowsPage = Awaited<ReturnType<typeof loadStockPriceRows>>;

type BatchRecord = NonNullable<Awaited<ReturnType<Db["stockPriceBatch"]["findFirst"]>>>;
export function batchView(batch: BatchRecord) {
  return {
    id: batch.id, state: batch.state, sourceName: batch.sourceName, createdAt: batch.createdAt.toISOString(), appliedAt: batch.appliedAt?.toISOString() ?? null,
    changeRows: batch.changeRows, unchangedRows: batch.unchangedRows, notFoundRows: batch.notFoundRows, refusedRows: batch.refusedRows,
    appliedRows: batch.appliedRows, skippedRows: batch.skippedRows, undoneRows: batch.undoneRows, undoSkippedRows: batch.undoSkippedRows,
  };
}
export type StockPriceBatchView = ReturnType<typeof batchView>;

const latestApplied = (db: Pick<Tx, "stockPriceBatch">, storeId: string) =>
  db.stockPriceBatch.findFirst({ where: { storeId, state: { in: DONE_STATES }, appliedAt: { not: null } }, orderBy: [{ appliedAt: "desc" }, { id: "desc" }] });

/** What the page starts with: the unfinished batch, the batch that can be undone (with the last moment), the last ten. */
export async function loadStockPriceOverview(db: Pick<Tx, "stockPriceBatch">, storeId: string, now: Date) {
  const [open, recent, latest] = await Promise.all([
    db.stockPriceBatch.findFirst({ where: { storeId, state: { in: ["READY", "APPLYING", "UNDOING"] } } }),
    db.stockPriceBatch.findMany({ where: { storeId, state: { in: ["APPLYING", "APPLIED", "UNDOING", "UNDONE"] } }, orderBy: { createdAt: "desc" }, take: 10 }),
    latestApplied(db, storeId),
  ]);
  const undoable = latest?.state === "APPLIED" && latest.appliedRows > 0 && latest.appliedAt && now.getTime() - latest.appliedAt.getTime() <= STOCK_PRICE_UNDO_MS;
  return {
    open: open ? batchView(open) : null,
    undo: !open && undoable ? { id: latest.id, rows: latest.appliedRows, until: new Date(latest.appliedAt!.getTime() + STOCK_PRICE_UNDO_MS).toISOString() } : null,
    recent: recent.map(batchView),
  };
}
export type StockPriceOverview = Awaited<ReturnType<typeof loadStockPriceOverview>>;

// ---- Apply, undo, stop -----------------------------------------------------------------------------------------------

type BatchRow = SavedRow & { id: string; productId: string | null };

/** The next rows with this status: about 100, but always every row of a product together. */
async function nextRows(tx: Tx, batchId: string, status: string): Promise<BatchRow[]> {
  const orderBy = [{ productId: "asc" as const }, { rowNumber: "asc" as const }];
  const rows = await tx.stockPriceBatchRow.findMany({ where: { batchId, status }, orderBy, take: STOCK_PRICE_STEP_ROWS, select: rowSelect });
  if (rows.length < STOCK_PRICE_STEP_ROWS) return rows;
  const last = rows[rows.length - 1].productId;
  const rest = await tx.stockPriceBatchRow.findMany({ where: { batchId, status, productId: last, id: { notIn: rows.map((row) => row.id) } }, orderBy, select: rowSelect });
  return [...rows, ...rest];
}

/** Locks, fresh state, the plan of each product, and its writes. */
async function writeStep(tx: Tx, input: { storeId: string; actorUserId: string; rows: BatchRow[]; reason: string; plan: (product: ProductState | null, rows: readonly BatchRow[]) => ProductPlan<BatchRow> }) {
  const byProduct = grouped(input.rows, (row) => row.productId!);
  const productIds = [...byProduct.keys()].sort();
  for (const id of productIds) {
    if (byProduct.get(id)!.some(pairChanged)) await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${id} AND "storeId" = ${input.storeId} FOR UPDATE`;
    else await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${id} AND "storeId" = ${input.storeId} FOR SHARE`;
  }
  // Every stock row of the batch rows, so a step always takes the same locks; a price-only row neither compares nor writes it.
  const inventoryIds = input.rows.flatMap((row) => (row.inventoryId ? [row.inventoryId] : []));
  if (inventoryIds.length) await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Inventory" WHERE "id" = ANY(${inventoryIds}::text[]) ORDER BY "id" FOR UPDATE`);
  const products = await loadProducts(tx, input.storeId, productIds);
  const applied: string[] = [], skipped: string[] = [];
  for (const id of productIds) {
    const plan = input.plan(products.get(id) ?? null, byProduct.get(id)!);
    for (const stock of plan.stock) await updateStockRow(tx, { inventoryId: stock.inventoryId, actorUserId: input.actorUserId, reason: input.reason, quantity: stock.to, seenQuantity: stock.from });
    if (plan.product) await tx.product.update({ where: { id }, data: { price: plan.product.price, discountPrice: plan.product.discountPrice } });
    for (const variant of plan.variants) await tx.productVariant.update({ where: { id: variant.id }, data: { price: variant.price, discountPrice: variant.discountPrice } });
    applied.push(...plan.applied.map((row) => row.id));
    skipped.push(...plan.skipped.map((row) => row.id));
  }
  return { applied, skipped };
}

const audit = (tx: Tx, action: string, input: StepInput, counts: Record<string, number>) =>
  tx.auditLog.create({ data: { actorId: input.actorUserId, action, entityType: "Store", entityId: input.storeId, metadata: { storeId: input.storeId, batchId: input.batchId, number: batchCode(input.batchId), ...counts } } });

type StepInput = { storeId: string; batchId: string; actorUserId: string; now: Date };
export type StepResult = { done: boolean; batch: StockPriceBatchView };

/** One step of the apply. Called again and again until `done`. */
export async function applyStockPriceStep(db: Db, input: StepInput): Promise<StepResult> {
  const { storeId, batchId, actorUserId, now } = input;
  return inTransaction(db, async (tx) => {
    const batch = await lockBatch(tx, storeId, batchId);
    if (batch.state === "APPLIED") return { done: true, batch: batchView(batch) };
    if (batch.state !== "READY" && batch.state !== "APPLYING") throw new StockPriceError("BATCH_OVER");
    const rows = await nextRows(tx, batchId, "CHANGE");
    const { applied, skipped } = await writeStep(tx, { storeId, actorUserId, rows, reason: T.stockReason(batchCode(batchId)), plan: planApply });
    if (applied.length) await tx.stockPriceBatchRow.updateMany({ where: { id: { in: applied } }, data: { status: "APPLIED" } });
    if (skipped.length) await tx.stockPriceBatchRow.updateMany({ where: { id: { in: skipped } }, data: { status: "SKIPPED", reason: "CHANGED" } });
    const done = (await tx.stockPriceBatchRow.count({ where: { batchId, status: "CHANGE" } })) === 0;
    const saved = await tx.stockPriceBatch.update({ where: { id: batchId }, data: {
      state: done ? "APPLIED" : "APPLYING", appliedRows: { increment: applied.length }, skippedRows: { increment: skipped.length }, ...(done ? { appliedAt: now } : {}),
    } });
    if (done) await audit(tx, STOCK_PRICE_AUDIT.applied, input, { changed: saved.appliedRows, untouched: saved.skippedRows });
    return { done, batch: batchView(saved) };
  });
}

/** One step of the undo: only the store's latest update, at most 24 hours after it was applied. */
export async function undoStockPriceStep(db: Db, input: StepInput): Promise<StepResult> {
  const { storeId, batchId, actorUserId, now } = input;
  return inTransaction(db, async (tx) => {
    const batch = await lockBatch(tx, storeId, batchId);
    if (batch.state === "UNDONE") return { done: true, batch: batchView(batch) };
    if (batch.state === "APPLIED") {
      if (!batch.appliedAt || now.getTime() - batch.appliedAt.getTime() > STOCK_PRICE_UNDO_MS) throw new StockPriceError("UNDO_TOO_LATE");
      if ((await latestApplied(tx, storeId))?.id !== batchId || batch.appliedRows === 0) throw new StockPriceError("BATCH_OVER");
      if (await tx.stockPriceBatch.count({ where: { storeId, state: { in: OPEN_STATES } } })) throw new StockPriceError("OPEN_BATCH");
    } else if (batch.state !== "UNDOING") throw new StockPriceError("BATCH_OVER");
    const rows = await nextRows(tx, batchId, "APPLIED");
    const { applied, skipped } = await writeStep(tx, { storeId, actorUserId, rows, reason: T.undoStockReason(batchCode(batchId)), plan: planUndo });
    if (applied.length) await tx.stockPriceBatchRow.updateMany({ where: { id: { in: applied } }, data: { status: "UNDONE" } });
    if (skipped.length) await tx.stockPriceBatchRow.updateMany({ where: { id: { in: skipped } }, data: { status: "UNDO_SKIPPED", reason: "CHANGED_AFTER" } });
    const done = (await tx.stockPriceBatchRow.count({ where: { batchId, status: "APPLIED" } })) === 0;
    const saved = await tx.stockPriceBatch.update({ where: { id: batchId }, data: {
      state: done ? "UNDONE" : "UNDOING", undoneRows: { increment: applied.length }, undoSkippedRows: { increment: skipped.length }, ...(done ? { undoneAt: now } : {}),
    } });
    if (done) await audit(tx, STOCK_PRICE_AUDIT.undone, input, { restored: saved.undoneRows, untouched: saved.undoSkippedRows });
    return { done, batch: batchView(saved) };
  });
}

/** "Ləğv et" on a preview (nothing was written), "Dayandır" on a half applied or half undone batch (the rest stays as it is). */
export async function stopStockPriceBatch(db: Db, input: StepInput): Promise<StepResult> {
  const { storeId, batchId, now } = input;
  return inTransaction(db, async (tx) => {
    const batch = await lockBatch(tx, storeId, batchId);
    if (batch.state === "PREPARING" || batch.state === "READY") {
      await cancel(tx, batchId);
    } else if (batch.state === "APPLYING") {
      const { count } = await tx.stockPriceBatchRow.updateMany({ where: { batchId, status: "CHANGE" }, data: { status: "SKIPPED", reason: "STOPPED" } });
      const saved = await tx.stockPriceBatch.update({ where: { id: batchId }, data: { state: "APPLIED", appliedAt: now, skippedRows: { increment: count } } });
      await audit(tx, STOCK_PRICE_AUDIT.applied, input, { changed: saved.appliedRows, untouched: saved.skippedRows });
    } else if (batch.state === "UNDOING") {
      const { count } = await tx.stockPriceBatchRow.updateMany({ where: { batchId, status: "APPLIED" }, data: { status: "UNDO_SKIPPED", reason: "STOPPED" } });
      const saved = await tx.stockPriceBatch.update({ where: { id: batchId }, data: { state: "UNDONE", undoneAt: now, undoSkippedRows: { increment: count } } });
      await audit(tx, STOCK_PRICE_AUDIT.undone, input, { restored: saved.undoneRows, untouched: saved.undoSkippedRows });
    }
    return { done: true, batch: batchView(await tx.stockPriceBatch.findUniqueOrThrow({ where: { id: batchId } })) };
  });
}
