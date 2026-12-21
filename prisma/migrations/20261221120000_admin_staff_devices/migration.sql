-- ADMIN-STAFF-3: staff devices in the security center and the new-device alert.
-- Additive only: four new columns on "AuthSession" (all empty or false for existing rows), two CHECK constraints and one
-- small partial index. No row is changed, nothing is deleted. Every statement can run twice safely.
-- The code that is live before this step never reads or writes these columns, so it keeps working after this SQL.
-- Run it BEFORE deploying the code of step 3 (that code reads the new columns).

ALTER TABLE "AuthSession" ADD COLUMN IF NOT EXISTS "revokedReason" VARCHAR(16);
ALTER TABLE "AuthSession" ADD COLUMN IF NOT EXISTS "country" VARCHAR(2);
ALTER TABLE "AuthSession" ADD COLUMN IF NOT EXISTS "newDevice" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AuthSession" ADD COLUMN IF NOT EXISTS "newDeviceSeenAt" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuthSession_revokedReason_check' AND conrelid = format('%I.%I', current_schema(), 'AuthSession')::regclass) THEN
    ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_revokedReason_check" CHECK ("revokedReason" IS NULL OR "revokedReason" IN ('SELF', 'OWNER', 'EXPIRED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuthSession_country_check' AND conrelid = format('%I.%I', current_schema(), 'AuthSession')::regclass) THEN
    ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_country_check" CHECK ("country" IS NULL OR "country" ~ '^[A-Z]{2}$');
  END IF;
END $$;

-- The owner's open alerts (newest first). Only rows with an open alert are in the index.
CREATE INDEX IF NOT EXISTS "AuthSession_newDevice_open_idx" ON "AuthSession" ("createdAt") WHERE "newDevice" AND "newDeviceSeenAt" IS NULL;
