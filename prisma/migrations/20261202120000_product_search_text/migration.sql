-- SEARCH-QUALITY-1: folded ("plain letters") search columns, kept by a trigger on every insert/update; the app never
-- writes them. "searchName" = the folded name; "searchText" = the folded name + SKU + the first 1000 characters of the
-- description. Folding = lib/search-fold.ts SEARCH_FOLD_TABLE (a unit test pins the two lists below to that table):
-- NFC, then Ə ə I ı İ Ö ö Ü ü Ş ş Ç ç Ğ ğ -> e e i i i o o u u s s c c g g, no-break space -> space, U+0307 removed
-- (no partner in the second list), then lower(), runs of spaces -> one space, trimmed. Needs PostgreSQL 13+
-- (normalize()). No extension needed.
-- Additive. Every statement can run twice safely. Run it BEFORE deploying the code that reads the columns.

CREATE OR REPLACE FUNCTION bagati_search_fold(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(lower(translate(normalize(coalesce(value, ''), NFC),
    U&'\018F\0259\0049\0131\0130\00D6\00F6\00DC\00FC\015E\015F\00C7\00E7\011E\011F\00A0\0307',
    U&'\0065\0065\0069\0069\0069\006F\006F\0075\0075\0073\0073\0063\0063\0067\0067\0020')), '\s+', ' ', 'g'))
$$;

ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "searchName" TEXT;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "searchText" TEXT;

CREATE OR REPLACE FUNCTION bagati_product_search_text() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."searchName" := bagati_search_fold(NEW."name");
  NEW."searchText" := bagati_search_fold(concat_ws(' ', NEW."name", NEW."sku", left(NEW."description", 1000)));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "Product_searchText_trigger" ON "Product";

CREATE TRIGGER "Product_searchText_trigger"
  BEFORE INSERT OR UPDATE OF "name", "sku", "description", "searchName", "searchText" ON "Product"
  FOR EACH ROW EXECUTE FUNCTION bagati_product_search_text();

-- Backfill existing rows: one set-based statement (no per-row loop). It does not fire the listPrice trigger and does
-- not change "updatedAt".
UPDATE "Product" SET
    "searchName" = bagati_search_fold("name"),
    "searchText" = bagati_search_fold(concat_ws(' ', "name", "sku", left("description", 1000)))
  WHERE "searchName" IS NULL OR "searchText" IS NULL;
