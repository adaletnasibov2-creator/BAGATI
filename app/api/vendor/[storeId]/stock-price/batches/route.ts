/** STOCK-PRICE-EXCEL-1: GET = unfinished batch, undo, last updates; POST = a new file starts (its rows follow in pieces). */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { prisma } from "@/lib/prisma";
import { createStockPriceBatch, loadStockPriceOverview, StockPriceError } from "@/lib/stock-price-batch";
import { STOCK_PRICE_MAX_ROWS } from "@/lib/stock-price-file";
import { runStockPriceRoute } from "@/lib/stock-price-route";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ storeId: string }> };
const schema = z.object({ sourceName: z.string().trim().min(1).max(255), totalRows: z.number().int().min(1).max(STOCK_PRICE_MAX_ROWS) });

export async function GET(_request: NextRequest, { params }: Context) {
  return runStockPriceRoute((await params).storeId, async ({ storeId }) => NextResponse.json(await loadStockPriceOverview(prisma, storeId, new Date())));
}

export async function POST(request: NextRequest, { params }: Context) {
  return runStockPriceRoute((await params).storeId, async ({ storeId, userId }) => {
    const parsed = schema.safeParse(await readJsonCapped(request, JSON_BODY_LIMITS.small));
    if (!parsed.success) throw new StockPriceError("INVALID");
    return NextResponse.json(await createStockPriceBatch(prisma, { storeId, actorUserId: userId, ...parsed.data, now: new Date() }), { status: 201 });
  });
}
