-- STORE-FRONT-1 (commit 9): the store's own conditions, written by the seller and shown as plain text at the bottom of
-- the public store page ("Mağaza şərtləri"): returns/exchange in the store, and a delivery note.
-- Additive only: two new nullable columns on "Store", no default, no index, no constraint, no trigger.
-- No existing row is read or rewritten (no backfill): every store starts with both empty, and the page then shows no
-- section at all. Every statement can run twice safely (IF NOT EXISTS).
-- The app trims the text, removes control characters (line breaks are kept) and refuses more than 1000 characters.
-- The site's own order, refund and delivery rules do not read these columns.
-- Run it BEFORE deploying the code that reads these columns.

ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "returnPolicy" VARCHAR(1000);
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "deliveryNote" VARCHAR(1000);
