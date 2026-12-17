-- ADMIN-STAFF-1: who an ADMIN account is. OWNER = the site owner (exactly one), ADMIN and HELPER = staff.
-- An ADMIN account without a row here has no admin rights at all (lib/auth.ts requireRole).
-- The database itself protects the owner, whatever the application code does: only one OWNER row can exist, and the
-- owner can never be removed, demoted or switched off.
-- Additive: one new type, one new table, two triggers. The only row written is the OWNER row, and only when the database
-- has exactly one ACTIVE ADMIN account and no owner yet (an inactive ADMIN account can not sign in: it is not counted,
-- not changed and gets no row). Every statement can run twice safely.
-- Run it BEFORE deploying the code that reads the table.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'AdminLevel' AND n.nspname = current_schema()) THEN
    CREATE TYPE "AdminLevel" AS ENUM ('OWNER', 'ADMIN', 'HELPER');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "AdminStaff" (
    "userId" TEXT NOT NULL,
    "level" "AdminLevel" NOT NULL,
    "displayName" VARCHAR(100),
    "sections" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT,
    "setupTokenHash" VARCHAR(64),
    "setupExpiresAt" TIMESTAMP(3),
    "setupUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdminStaff_pkey" PRIMARY KEY ("userId")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AdminStaff_setupTokenHash_key" ON "AdminStaff"("setupTokenHash");

-- At most one owner (not expressible in prisma/schema.prisma).
CREATE UNIQUE INDEX IF NOT EXISTS "AdminStaff_one_owner_key" ON "AdminStaff"("level") WHERE "level" = 'OWNER';

ALTER TABLE "AdminStaff" DROP CONSTRAINT IF EXISTS "AdminStaff_userId_fkey";
ALTER TABLE "AdminStaff" ADD CONSTRAINT "AdminStaff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The OWNER row can not be deleted, demoted or moved to another account.
CREATE OR REPLACE FUNCTION "bagati_protect_owner_row"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."level" = 'OWNER' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'ADMIN_OWNER_PROTECTED: the owner can not be removed';
    ELSIF NEW."level" <> 'OWNER' OR NEW."userId" <> OLD."userId" THEN
      RAISE EXCEPTION 'ADMIN_OWNER_PROTECTED: the owner can not be demoted or replaced';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "AdminStaff_protect_owner" ON "AdminStaff";
CREATE TRIGGER "AdminStaff_protect_owner" BEFORE UPDATE OR DELETE ON "AdminStaff"
  FOR EACH ROW EXECUTE FUNCTION "bagati_protect_owner_row"();

-- The owner's account keeps the ADMIN role and stays active, and is never deleted. The table is read in the trigger's own
-- schema, so it does not depend on the connection's search_path.
CREATE OR REPLACE FUNCTION "bagati_protect_owner_account"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  is_owner boolean;
BEGIN
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I."AdminStaff" WHERE "userId" = $1 AND "level" = ''OWNER'')', TG_TABLE_SCHEMA) INTO is_owner USING OLD."id";
  IF is_owner THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'ADMIN_OWNER_PROTECTED: the owner account can not be deleted';
    ELSIF NEW."role" <> 'ADMIN' OR NEW."isActive" IS NOT TRUE THEN
      RAISE EXCEPTION 'ADMIN_OWNER_PROTECTED: the owner account can not be demoted or switched off';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "User_protect_owner" ON "User";
CREATE TRIGGER "User_protect_owner" BEFORE DELETE OR UPDATE OF "role", "isActive" ON "User"
  FOR EACH ROW EXECUTE FUNCTION "bagati_protect_owner_account"();

-- The single ACTIVE ADMIN account becomes the owner. None or several active ones: nobody is chosen here.
INSERT INTO "AdminStaff" ("userId", "level")
SELECT u."id", 'OWNER' FROM "User" u
WHERE u."role" = 'ADMIN' AND u."isActive"
  AND (SELECT count(*) FROM "User" WHERE "role" = 'ADMIN' AND "isActive") = 1
  AND NOT EXISTS (SELECT 1 FROM "AdminStaff" WHERE "level" = 'OWNER')
ON CONFLICT DO NOTHING;
