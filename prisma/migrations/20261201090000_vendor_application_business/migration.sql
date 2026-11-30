-- SELLER-APPLY-1: what a seller applicant sells (a top-level category and a short description).
-- Additive only: three nullable columns on "VendorApplication", one index, one foreign key and one length CHECK.
-- No existing row is rewritten: older applications keep NULL in the new columns and are never backfilled.
-- Written with IF NOT EXISTS / guarded constraints, so running it twice changes nothing the second time.

-- AlterTable
ALTER TABLE "VendorApplication" ADD COLUMN IF NOT EXISTS "businessCategoryId" TEXT;
ALTER TABLE "VendorApplication" ADD COLUMN IF NOT EXISTS "businessCategoryName" VARCHAR(120);
ALTER TABLE "VendorApplication" ADD COLUMN IF NOT EXISTS "businessDescription" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VendorApplication_businessCategoryId_idx" ON "VendorApplication"("businessCategoryId");

-- AddForeignKey + CHECK (Postgres has no ADD CONSTRAINT IF NOT EXISTS: add each one only when it is missing).
-- The CHECK is not modelled by Prisma ("prisma migrate diff" ignores it), like the other VendorApplication checks.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'VendorApplication_businessCategoryId_fkey' AND t.relname = 'VendorApplication' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "VendorApplication" ADD CONSTRAINT "VendorApplication_businessCategoryId_fkey" FOREIGN KEY ("businessCategoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.conname = 'VendorApplication_business_description_length_check' AND t.relname = 'VendorApplication' AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "VendorApplication" ADD CONSTRAINT "VendorApplication_business_description_length_check" CHECK ("businessDescription" IS NULL OR char_length("businessDescription") <= 500);
  END IF;
END
$$;
