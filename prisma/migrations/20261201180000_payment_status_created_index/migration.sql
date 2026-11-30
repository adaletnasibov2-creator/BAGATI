-- EPOINT-F: index for the admin payments overview (/admin/payments): newest first, optionally filtered by status.
-- Additive only: one index on "Payment". No row is changed. IF NOT EXISTS, so running it twice changes nothing.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Payment_status_createdAt_idx" ON "Payment"("status", "createdAt");
