-- SEARCH-FILTERS-1: "listPrice" = the price a buyer sees without a campaign
-- (a valid manual discount, else the price). Kept by a trigger on every insert/update; the app never writes it.
-- Additive. Every statement can run twice safely. Run it BEFORE deploying the code that reads "listPrice".

ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "listPrice" DECIMAL(12,2);

CREATE OR REPLACE FUNCTION bagati_product_list_price() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."listPrice" := CASE
    WHEN NEW."discountPrice" IS NOT NULL AND NEW."discountPrice" > 0 AND NEW."discountPrice" < NEW."price"
      THEN NEW."discountPrice"
    ELSE NEW."price"
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "Product_listPrice_trigger" ON "Product";

CREATE TRIGGER "Product_listPrice_trigger"
  BEFORE INSERT OR UPDATE OF "price", "discountPrice", "listPrice" ON "Product"
  FOR EACH ROW EXECUTE FUNCTION bagati_product_list_price();

-- Backfill existing rows (does not change "updatedAt").
UPDATE "Product" SET "listPrice" = CASE
    WHEN "discountPrice" IS NOT NULL AND "discountPrice" > 0 AND "discountPrice" < "price" THEN "discountPrice"
    ELSE "price" END
  WHERE "listPrice" IS NULL;

CREATE INDEX IF NOT EXISTS "Product_status_listPrice_id_idx" ON "Product"("status", "listPrice", "id");
