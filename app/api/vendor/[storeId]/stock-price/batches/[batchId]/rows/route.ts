/** STOCK-PRICE-EXCEL-1: POST { rows } = one piece of the file (at most 250 rows) into a batch that is being prepared. */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { prisma } from "@/lib/prisma";
import { addStockPriceRows, StockPriceError } from "@/lib/stock-price-batch";
import { STOCK_PRICE_MAX_CELL, STOCK_PRICE_ROWS_PER_REQUEST } from "@/lib/stock-price-file";
import { runStockPriceRoute } from "@/lib/stock-price-route";

export const dynamic = "force-dynamic";
// Plain text cells only; no NUL character (PostgreSQL cannot store it).
const cell = z.string().max(STOCK_PRICE_MAX_CELL).refine((text) => !text.includes("\u0000")).optional();
const fields = z.array(z.enum(["price", "discount", "stock"])).max(3).optional();
const schema = z.object({
  rows: z.array(z.object({ n: z.number().int().min(1).max(2_000_000), id: cell, code: cell, price: cell, discount: cell, stock: cell, num: fields, merged: fields }).strict()).min(1).max(STOCK_PRICE_ROWS_PER_REQUEST),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string; batchId: string }> }) {
  const { storeId: requested, batchId } = await params;
  return runStockPriceRoute(requested, async ({ storeId }) => {
    const parsed = schema.safeParse(await readJsonCapped(request, JSON_BODY_LIMITS.large));
    if (!parsed.success) throw new StockPriceError("INVALID");
    return NextResponse.json(await addStockPriceRows(prisma, { storeId, batchId, rows: parsed.data.rows }));
  });
}
