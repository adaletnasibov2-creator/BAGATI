-- EPOINT-B1: one Payment per store order (goods only) with the expected Epoint split snapshot.
-- Additive only: five nullable columns on "Payment", one index and one foreign key. No existing row is rewritten:
-- older whole-order payments keep "storeOrderId" NULL and are never backfilled.
-- Written with IF NOT EXISTS / a guarded constraint, so running it twice changes nothing the second time.

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "storeOrderId" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "sellerAmount" DECIMAL(12,2);
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "platformAmount" DECIMAL(12,2);
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "commissionRateSnapshot" DECIMAL(5,4);
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "splitRefusal" VARCHAR(40);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payment_storeOrderId_status_idx" ON "Payment"("storeOrderId", "status");

-- AddForeignKey (Postgres has no ADD CONSTRAINT IF NOT EXISTS: add it only when it is missing)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'Payment_storeOrderId_fkey' AND t.relname = 'Payment' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "Payment" ADD CONSTRAINT "Payment_storeOrderId_fkey" FOREIGN KEY ("storeOrderId") REFERENCES "StoreOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END
$$;
