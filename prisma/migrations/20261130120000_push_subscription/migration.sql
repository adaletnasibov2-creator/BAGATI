-- PUSH-1: seller Web Push subscriptions (one row per browser/device that switched notifications on).
-- Additive only: one new empty table, two indexes and two foreign keys. No existing row is read or rewritten.
-- Written with IF NOT EXISTS / guarded constraints, so running it twice changes nothing the second time.

-- CreateTable
CREATE TABLE IF NOT EXISTS "PushSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "storeId" TEXT,
    "endpoint" VARCHAR(1024) NOT NULL,
    "p256dh" VARCHAR(512) NOT NULL,
    "auth" VARCHAR(256) NOT NULL,
    "userAgent" VARCHAR(160),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastSuccessAt" TIMESTAMP(3),
    "failureCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PushSubscription_userId_updatedAt_idx" ON "PushSubscription"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PushSubscription_storeId_idx" ON "PushSubscription"("storeId");

-- AddForeignKey (Postgres has no ADD CONSTRAINT IF NOT EXISTS: add each one only when it is missing)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'PushSubscription_userId_fkey' AND t.relname = 'PushSubscription' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'PushSubscription_storeId_fkey' AND t.relname = 'PushSubscription' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END
$$;
