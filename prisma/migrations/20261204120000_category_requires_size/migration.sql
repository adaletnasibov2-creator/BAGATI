-- SIZE-1 S2: one yes/no column per category, ticked by the admin ("Ölçü tələb olunur"). Every existing category gets
-- false, so nothing changes until a category is ticked. Instant on PostgreSQL 11+ (constant default, no table rewrite).
-- Additive. Can run twice safely. Run it BEFORE deploying the code that reads the column.
ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "requiresSize" BOOLEAN NOT NULL DEFAULT false;
