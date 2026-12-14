-- REVIEWS-1: a review belongs to ONE bought order line ("orderItemId"), and one order line has at most one review.
-- Before: one review per buyer and product ("Review_userId_productId_key"). That rule is dropped, because a buyer who
-- buys the same product twice may review each purchase (owner rule 1).
-- Reviews written before this migration (if any) keep "orderItemId" NULL and stay as they are: no row is rewritten.
-- When an order is removed from the database, the reviews of its lines go with it (a review always has a real purchase);
-- no seller action ever removes an order.
-- Every statement can run twice safely. Run it BEFORE deploying the code that reads the column.

ALTER TABLE "Review" ADD COLUMN IF NOT EXISTS "orderItemId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Review_orderItemId_key" ON "Review"("orderItemId");

DROP INDEX IF EXISTS "Review_userId_productId_key";

ALTER TABLE "Review" DROP CONSTRAINT IF EXISTS "Review_orderItemId_fkey";
ALTER TABLE "Review" ADD CONSTRAINT "Review_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
