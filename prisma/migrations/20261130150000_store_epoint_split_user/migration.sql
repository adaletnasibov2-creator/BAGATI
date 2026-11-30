-- EPOINT-A: the seller's Epoint ID on a store (set by an admin only; Epoint stays off).
-- Additive only: three nullable columns on "Store". No existing row is rewritten, no index, no constraint.
-- Written with IF NOT EXISTS, so running it twice changes nothing the second time.

-- AlterTable
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "epointSplitUser" VARCHAR(32);
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "epointSplitUserSetAt" TIMESTAMP(3);
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "epointSplitUserSetById" TEXT;
