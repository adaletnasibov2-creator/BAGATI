-- SELLER-API-1: per-store API keys for a store's own system (e.g. 1C), request idempotency, the request journal,
-- "as of" times for stock and price sent by the API, the API marker on stock history, and a change time for store orders.
-- Additive only: three new empty tables, seven new nullable columns, indexes, guarded foreign keys, value checks and one
-- trigger (on "StoreOrder", it sets only the new "updatedAt" column).
-- No existing row is read or rewritten (no backfill). Every statement can run twice safely.
-- Run it BEFORE deploying the code. The API stays off until the setting sellerApi.enabled is switched on.

-- 1. Keys --------------------------------------------------------------------------------------------------------------
-- The secret is never stored: only "secretHash" = HMAC-SHA256(server pepper, secret), hex. "prefix" is the public part
-- used to find the key. A key belongs to exactly one store.
CREATE TABLE IF NOT EXISTS "SellerApiKey" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "prefix" VARCHAR(16) NOT NULL,
    "secretHash" VARCHAR(64) NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "stockMode" VARCHAR(16) NOT NULL DEFAULT 'ON_HAND',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "lastUsedIpMasked" VARCHAR(64),
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "revokeReason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SellerApiKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SellerApiKey_prefix_key" ON "SellerApiKey"("prefix");
CREATE INDEX IF NOT EXISTS "SellerApiKey_storeId_revokedAt_idx" ON "SellerApiKey"("storeId", "revokedAt");
CREATE INDEX IF NOT EXISTS "SellerApiKey_createdByUserId_idx" ON "SellerApiKey"("createdByUserId");
CREATE INDEX IF NOT EXISTS "SellerApiKey_revokedByUserId_idx" ON "SellerApiKey"("revokedByUserId");

-- 2. Idempotency of POST requests (kept 24 hours) -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "SellerApiRequest" (
    "id" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "idempotencyKey" VARCHAR(80) NOT NULL,
    "endpoint" VARCHAR(40) NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'PROCESSING',
    "responseStatus" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SellerApiRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SellerApiRequest_keyId_idempotencyKey_key" ON "SellerApiRequest"("keyId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "SellerApiRequest_expiresAt_idx" ON "SellerApiRequest"("expiresAt");

-- 3. Request journal (one row per authenticated API request; no secrets, no request body) ---------------------------------
-- Read by the seller's "sync journal" (own store, last 50) and the admin overview (24-hour counts). Old rows are deleted
-- by the API's own cleanup (kept 30 days).
CREATE TABLE IF NOT EXISTS "SellerApiLog" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "requestId" VARCHAR(40) NOT NULL,
    "method" VARCHAR(8) NOT NULL,
    "endpoint" VARCHAR(40) NOT NULL,
    "httpStatus" INTEGER NOT NULL,
    "itemsReceived" INTEGER NOT NULL DEFAULT 0,
    "itemsChanged" INTEGER NOT NULL DEFAULT 0,
    "itemsRefused" INTEGER NOT NULL DEFAULT 0,
    "errorCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SellerApiLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SellerApiLog_storeId_createdAt_idx" ON "SellerApiLog"("storeId", "createdAt");
CREATE INDEX IF NOT EXISTS "SellerApiLog_keyId_createdAt_idx" ON "SellerApiLog"("keyId", "createdAt");
CREATE INDEX IF NOT EXISTS "SellerApiLog_createdAt_idx" ON "SellerApiLog"("createdAt");

-- 4. Columns on existing tables (all nullable, no default: instant, existing rows stay NULL) -----------------------------
-- The "as of" time of the last stock count the API applied to this stock row (refuses an older, delayed count).
ALTER TABLE "Inventory" ADD COLUMN IF NOT EXISTS "apiStockAsOf" TIMESTAMP(3);

-- Which API key made a stock history row (NULL for every other change).
ALTER TABLE "InventoryAdjustment" ADD COLUMN IF NOT EXISTS "sellerApiKeyId" TEXT;
CREATE INDEX IF NOT EXISTS "InventoryAdjustment_sellerApiKeyId_createdAt_idx"
    ON "InventoryAdjustment"("sellerApiKeyId", "createdAt") WHERE "sellerApiKeyId" IS NOT NULL;

-- When the API last wrote the price of this product / variant ("apiPriceAt", equal to "updatedAt" of that write) and the
-- "as of" time it sent. A later "updatedAt" means a change made outside the API (latest change wins).
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "apiPriceAt" TIMESTAMP(3);
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "apiPriceAsOf" TIMESTAMP(3);
ALTER TABLE "ProductVariant" ADD COLUMN IF NOT EXISTS "apiPriceAt" TIMESTAMP(3);
ALTER TABLE "ProductVariant" ADD COLUMN IF NOT EXISTS "apiPriceAsOf" TIMESTAMP(3);

-- 5. Store order change time (D8), kept ONLY by the trigger below; the app never writes it ------------------------------
-- Old rows stay NULL (the API then uses "createdAt"). UTC wall-clock time like every Prisma DateTime.
ALTER TABLE "StoreOrder" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3);

CREATE OR REPLACE FUNCTION bagati_store_order_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."updatedAt" := (clock_timestamp() AT TIME ZONE 'UTC');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "StoreOrder_updatedAt_trigger" ON "StoreOrder";

CREATE TRIGGER "StoreOrder_updatedAt_trigger"
  BEFORE INSERT OR UPDATE ON "StoreOrder"
  FOR EACH ROW EXECUTE FUNCTION bagati_store_order_updated_at();

-- "Orders changed since" for one store: old rows (NULL) sort by their creation time.
CREATE INDEX IF NOT EXISTS "StoreOrder_storeId_changedAt_idx"
    ON "StoreOrder"("storeId", (COALESCE("updatedAt", "createdAt")), "id");

-- 6. Foreign keys (Postgres has no ADD CONSTRAINT IF NOT EXISTS: add each one only when it is missing) -----------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'SellerApiKey_storeId_fkey' AND t.relname = 'SellerApiKey' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "SellerApiKey" ADD CONSTRAINT "SellerApiKey_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'SellerApiKey_createdByUserId_fkey' AND t.relname = 'SellerApiKey' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "SellerApiKey" ADD CONSTRAINT "SellerApiKey_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'SellerApiKey_revokedByUserId_fkey' AND t.relname = 'SellerApiKey' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "SellerApiKey" ADD CONSTRAINT "SellerApiKey_revokedByUserId_fkey" FOREIGN KEY ("revokedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'SellerApiRequest_keyId_fkey' AND t.relname = 'SellerApiRequest' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "SellerApiRequest" ADD CONSTRAINT "SellerApiRequest_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "SellerApiKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'SellerApiLog_storeId_fkey' AND t.relname = 'SellerApiLog' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "SellerApiLog" ADD CONSTRAINT "SellerApiLog_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'SellerApiLog_keyId_fkey' AND t.relname = 'SellerApiLog' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "SellerApiLog" ADD CONSTRAINT "SellerApiLog_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "SellerApiKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'InventoryAdjustment_sellerApiKeyId_fkey' AND t.relname = 'InventoryAdjustment' AND n.nspname = current_schema()
  ) THEN
    -- NOT VALID: the existing rows (all NULL) are not scanned now; every new row is checked.
    ALTER TABLE "InventoryAdjustment" ADD CONSTRAINT "InventoryAdjustment_sellerApiKeyId_fkey" FOREIGN KEY ("sellerApiKeyId") REFERENCES "SellerApiKey"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
END $$;

-- 7. Value checks (added only when missing) -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
                 WHERE c.conname = 'SellerApiKey_stockMode_check' AND t.relname = 'SellerApiKey' AND n.nspname = current_schema()) THEN
    ALTER TABLE "SellerApiKey" ADD CONSTRAINT "SellerApiKey_stockMode_check" CHECK ("stockMode" IN ('ON_HAND', 'AVAILABLE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
                 WHERE c.conname = 'SellerApiKey_scopes_check' AND t.relname = 'SellerApiKey' AND n.nspname = current_schema()) THEN
    ALTER TABLE "SellerApiKey" ADD CONSTRAINT "SellerApiKey_scopes_check" CHECK ("scopes" <@ ARRAY['catalog:read', 'stock:write', 'price:write', 'orders:read', 'products:write', 'orders:write']::TEXT[]);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
                 WHERE c.conname = 'SellerApiRequest_state_check' AND t.relname = 'SellerApiRequest' AND n.nspname = current_schema()) THEN
    ALTER TABLE "SellerApiRequest" ADD CONSTRAINT "SellerApiRequest_state_check" CHECK ("state" IN ('PROCESSING', 'DONE'));
  END IF;
END $$;
