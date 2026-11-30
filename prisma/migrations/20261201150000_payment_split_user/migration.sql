-- EPOINT-B3: the seller's Epoint ID snapshot of one payment (the Epoint `split_user`).
-- Additive only: one nullable column on "Payment". No existing row is rewritten: older payments keep it NULL and are
-- never backfilled. Written with IF NOT EXISTS, so running it twice changes nothing the second time.

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "splitUser" VARCHAR(32);
