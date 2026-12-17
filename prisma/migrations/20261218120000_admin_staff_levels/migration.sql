-- ADMIN-STAFF-2: the staff levels are CEO, MANAGER (Menecer) and HELPER (Köməkçi). OWNER stays the one site owner.
-- The unused level ADMIN is renamed to CEO, so no staff member can ever carry the name "Admin"; MANAGER is new.
-- No table, column or row is changed. Every statement can run twice safely. PostgreSQL 12 or newer.
-- The code that is live before this step reads and writes only OWNER, so it keeps working after this SQL.
-- Run it BEFORE deploying the code that writes the new levels.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid JOIN pg_namespace n ON n.oid = t.typnamespace
             WHERE n.nspname = current_schema() AND t.typname = 'AdminLevel' AND e.enumlabel = 'ADMIN') THEN
    ALTER TYPE "AdminLevel" RENAME VALUE 'ADMIN' TO 'CEO';
  END IF;
END $$;

ALTER TYPE "AdminLevel" ADD VALUE IF NOT EXISTS 'MANAGER' BEFORE 'HELPER';
