-- STOCK-PRICE-EXCEL-1: one Excel/CSV stock-and-price update of a store ("batch") and its rows, with the old and the new
-- values, for the preview, the apply, the result and the undo.
-- Additive only: two new empty tables, their indexes and foreign keys. No existing table or row is changed.
-- Every statement can run twice safely. Run it BEFORE deploying the code that uses the tables.
--
-- StockPriceBatch."state": PREPARING | READY | APPLYING | APPLIED | UNDOING | UNDONE | CANCELLED
-- StockPriceBatchRow."status": CHANGE | UNCHANGED | NOT_FOUND | REFUSED | APPLIED | SKIPPED | UNDONE | UNDO_SKIPPED
-- Row prices are what a buyer's base price is (a size or colour without its own price uses the product's); "ownPrice" and
-- "ownDiscountPrice" keep what the size/colour row itself held before (NULL = it used the product's), for the undo.
-- Rows keep plain ids (no foreign keys to Product / Inventory), so an old batch never blocks deleting a product.

CREATE TABLE IF NOT EXISTS "StockPriceBatch" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "sourceName" VARCHAR(200) NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'PREPARING',
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "changeRows" INTEGER NOT NULL DEFAULT 0,
    "unchangedRows" INTEGER NOT NULL DEFAULT 0,
    "notFoundRows" INTEGER NOT NULL DEFAULT 0,
    "refusedRows" INTEGER NOT NULL DEFAULT 0,
    "appliedRows" INTEGER NOT NULL DEFAULT 0,
    "skippedRows" INTEGER NOT NULL DEFAULT 0,
    "undoneRows" INTEGER NOT NULL DEFAULT 0,
    "undoSkippedRows" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),
    "undoneAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StockPriceBatch_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "StockPriceBatch_storeId_createdAt_idx" ON "StockPriceBatch"("storeId", "createdAt");

-- At most one unfinished batch per store, so two tabs or two devices can never apply and undo at the same time.
CREATE UNIQUE INDEX IF NOT EXISTS "StockPriceBatch_storeId_open_key" ON "StockPriceBatch"("storeId")
  WHERE "state" IN ('PREPARING', 'READY', 'APPLYING', 'UNDOING');

CREATE TABLE IF NOT EXISTS "StockPriceBatchRow" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "code" VARCHAR(100),
    "label" VARCHAR(300),
    "productId" TEXT,
    "variantId" TEXT,
    "inventoryId" TEXT,
    "status" VARCHAR(16) NOT NULL,
    "reason" VARCHAR(40),
    "openUnits" INTEGER,
    "oldQuantity" INTEGER,
    "newQuantity" INTEGER,
    "oldPrice" DECIMAL(12,2),
    "newPrice" DECIMAL(12,2),
    "oldDiscountPrice" DECIMAL(12,2),
    "newDiscountPrice" DECIMAL(12,2),
    "ownPrice" DECIMAL(12,2),
    "ownDiscountPrice" DECIMAL(12,2),
    "priceScope" VARCHAR(8),
    CONSTRAINT "StockPriceBatchRow_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StockPriceBatchRow_batchId_rowNumber_key" ON "StockPriceBatchRow"("batchId", "rowNumber");

CREATE INDEX IF NOT EXISTS "StockPriceBatchRow_batchId_status_productId_idx" ON "StockPriceBatchRow"("batchId", "status", "productId");

ALTER TABLE "StockPriceBatch" DROP CONSTRAINT IF EXISTS "StockPriceBatch_storeId_fkey";
ALTER TABLE "StockPriceBatch" ADD CONSTRAINT "StockPriceBatch_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StockPriceBatch" DROP CONSTRAINT IF EXISTS "StockPriceBatch_actorUserId_fkey";
ALTER TABLE "StockPriceBatch" ADD CONSTRAINT "StockPriceBatch_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StockPriceBatchRow" DROP CONSTRAINT IF EXISTS "StockPriceBatchRow_batchId_fkey";
ALTER TABLE "StockPriceBatchRow" ADD CONSTRAINT "StockPriceBatchRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "StockPriceBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
