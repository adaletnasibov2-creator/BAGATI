-- SIZE-2 S8-1: "sizeKey" / "colourKey" of a variant = its size / colour in plain lower-case letters ("XL" -> xl,
-- "Tək ölçü" -> tek olcu, 38 -> 38, "Qırmızı" -> qirmizi), taken from "options". Kept by a trigger on every
-- insert/update; the app never writes them. Same rules as lib/variant-option-keys.ts (pinned by a unit test):
--  - option names, compared folded: size = Ölçü, Size, Ayaqqabı ölçüsü; colour = Rəng, Color, Colour (in this order);
--  - only text or number values; empty values and values longer than 40 characters give NULL (an index entry is limited);
--  - 2XL = XXL, 3XL = XXXL, "one size" = "Tək ölçü" (owner decision D3).
-- Needs bagati_search_fold() of 20261202120000_product_search_text. PostgreSQL 13+. No extension.
-- Additive. Every statement can run twice safely. Run it BEFORE deploying the code that knows the columns.

-- PL/pgSQL on purpose: on 780,000 variants 4 times faster than the same rule as one SQL query.
CREATE OR REPLACE FUNCTION bagati_variant_option_key(options jsonb, option_names text[]) RETURNS text
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE
  entry record;
  place integer;
  best integer;
  folded text;
  result text;
BEGIN
  IF options IS NULL OR jsonb_typeof(options) <> 'object' THEN
    RETURN NULL;
  END IF;
  FOR entry IN SELECT item.key, item.value FROM jsonb_each(options) AS item ORDER BY item.key COLLATE "C" LOOP
    IF jsonb_typeof(entry.value) IN ('string', 'number') THEN
      place := array_position(option_names, bagati_search_fold(entry.key));
      IF place IS NOT NULL AND (best IS NULL OR place < best) THEN
        folded := bagati_search_fold(entry.value #>> '{}');
        IF folded <> '' AND char_length(folded) <= 40 THEN
          best := place;
          result := folded;
        END IF;
      END IF;
    END IF;
  END LOOP;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION bagati_variant_size_key(options jsonb) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE size."key" WHEN '2xl' THEN 'xxl' WHEN '3xl' THEN 'xxxl' WHEN 'one size' THEN 'tek olcu' ELSE size."key" END
  FROM (SELECT bagati_variant_option_key(options, ARRAY['olcu', 'size', 'ayaqqabi olcusu']) AS "key") AS size
$$;

CREATE OR REPLACE FUNCTION bagati_variant_colour_key(options jsonb) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT bagati_variant_option_key(options, ARRAY['reng', 'color', 'colour'])
$$;

ALTER TABLE "ProductVariant" ADD COLUMN IF NOT EXISTS "sizeKey" TEXT;
ALTER TABLE "ProductVariant" ADD COLUMN IF NOT EXISTS "colourKey" TEXT;

-- Backfill: one statement, before the trigger exists (each value is computed once). Only rows that are not filled yet and
-- have a size or colour are written, so a second run changes nothing. It does not change the time of the last update.
UPDATE "ProductVariant" AS variant SET "sizeKey" = filled."sizeKey", "colourKey" = filled."colourKey"
  FROM (
    SELECT "id", bagati_variant_size_key("options") AS "sizeKey", bagati_variant_colour_key("options") AS "colourKey"
    FROM "ProductVariant" WHERE "sizeKey" IS NULL AND "colourKey" IS NULL
    OFFSET 0
  ) AS filled
  WHERE variant."id" = filled."id" AND (filled."sizeKey" IS NOT NULL OR filled."colourKey" IS NOT NULL);

CREATE OR REPLACE FUNCTION bagati_variant_filter_keys() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."sizeKey" := bagati_variant_size_key(NEW."options");
  NEW."colourKey" := bagati_variant_colour_key(NEW."options");
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "ProductVariant_filterKeys_trigger" ON "ProductVariant";

CREATE TRIGGER "ProductVariant_filterKeys_trigger"
  BEFORE INSERT OR UPDATE OF "options", "sizeKey", "colourKey" ON "ProductVariant"
  FOR EACH ROW EXECUTE FUNCTION bagati_variant_filter_keys();

-- The size / colour filter finds the products of a size; only variants on sale that have one are in the index.
CREATE INDEX IF NOT EXISTS "ProductVariant_sizeKey_productId_idx" ON "ProductVariant"("sizeKey", "productId")
  WHERE "isActive" AND "sizeKey" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "ProductVariant_colourKey_productId_idx" ON "ProductVariant"("colourKey", "productId")
  WHERE "isActive" AND "colourKey" IS NOT NULL;
