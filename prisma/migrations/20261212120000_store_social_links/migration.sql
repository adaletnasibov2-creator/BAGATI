-- STORE-FRONT-1 (commit 7): optional social links of a store, shown as icons on the public store page.
-- Additive only: four new nullable columns on "Store", no default, no index, no constraint, no trigger.
-- No existing row is read or rewritten (no backfill): every store starts with all four empty, and the page shows
-- nothing for an empty link. Every statement can run twice safely (IF NOT EXISTS).
-- Values are written only by the seller panel / admin store editor after the app normalises them: https only, the
-- platform's own host (instagram.com, facebook.com, tiktok.com; any https host for the website), at most 300 characters.
-- Run it BEFORE deploying the code that reads these columns.

ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "instagramUrl" VARCHAR(300);
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "facebookUrl" VARCHAR(300);
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "tiktokUrl" VARCHAR(300);
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "websiteUrl" VARCHAR(300);
