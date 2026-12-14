/**
 * STOCK-PRICE-EXCEL-1: one batch of the store. GET ?filter=changes|problems|untouched&page=N = its rows (the preview).
 * POST { action }: "ready" (all pieces sent), "apply" / "undo" (one step of about 100 rows; repeated until `done`),
 * "stop" (cancel a preview, or end a half finished apply / undo).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { prisma } from "@/lib/prisma";
import { applyStockPriceStep, finishStockPricePreview, loadStockPriceRows, StockPriceError, stopStockPriceBatch, undoStockPriceStep } from "@/lib/stock-price-batch";
import { runStockPriceRoute } from "@/lib/stock-price-route";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ storeId: string; batchId: string }> };
const query = z.object({ filter: z.enum(["changes", "problems", "untouched"]).catch("changes"), page: z.coerce.number().int().min(1).max(1000).catch(1) });
const body = z.object({ action: z.enum(["ready", "apply", "undo", "stop"]) });

export async function GET(request: NextRequest, { params }: Context) {
  const { storeId: requested, batchId } = await params;
  return runStockPriceRoute(requested, async ({ storeId }) => {
    const search = request.nextUrl.searchParams;
    return NextResponse.json(await loadStockPriceRows(prisma, { storeId, batchId, ...query.parse({ filter: search.get("filter"), page: search.get("page") ?? 1 }) }));
  });
}

export async function POST(request: NextRequest, { params }: Context) {
  const { storeId: requested, batchId } = await params;
  return runStockPriceRoute(requested, async ({ storeId, userId }) => {
    const parsed = body.safeParse(await readJsonCapped(request, JSON_BODY_LIMITS.small));
    if (!parsed.success) throw new StockPriceError("INVALID");
    const input = { storeId, batchId, actorUserId: userId, now: new Date() };
    if (parsed.data.action === "ready") {
      await finishStockPricePreview(prisma, input);
      return NextResponse.json({ done: true });
    }
    const step = { apply: applyStockPriceStep, undo: undoStockPriceStep, stop: stopStockPriceBatch }[parsed.data.action];
    return NextResponse.json(await step(prisma, input));
  });
}
