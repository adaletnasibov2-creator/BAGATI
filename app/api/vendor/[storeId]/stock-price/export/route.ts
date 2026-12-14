/** STOCK-PRICE-EXCEL-1: GET ?format=xlsx|csv: the store's own products with stock and price (lib/stock-price-export.ts). */
import { NextRequest, NextResponse } from "next/server";
import { bakuDateKey } from "@/lib/admin-power-1";
import { consumeAuthProcessRateLimit } from "@/lib/auth-rate-limit";
import { XLSX_MIME } from "@/lib/catalog-import-template";
import { prisma } from "@/lib/prisma";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { buildStockPriceCsv, buildStockPriceXlsx, loadStockPriceExport } from "@/lib/stock-price-export";
import { runStockPriceRoute } from "@/lib/stock-price-route";
import { STOCK_PRICE_TEXT as T } from "@/lib/stock-price-text";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  return runStockPriceRoute((await params).storeId, async ({ storeId, userId }) => {
    // The same flood cap as the seller's orders export: 10 downloads a minute.
    if (!consumeAuthProcessRateLimit(`stock-price-export:user:${userId}`, 10, 60_000)) return rateLimitedResponse(60);
    const extension = request.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
    const rows = await loadStockPriceExport(prisma, storeId);
    const body = extension === "csv" ? buildStockPriceCsv(rows) : await buildStockPriceXlsx(rows);
    if (body === null) return NextResponse.json({ error: T.listTooBig }, { status: 422, headers: { "Cache-Control": "private, no-store" } });
    return new NextResponse(body as BodyInit, { headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": extension === "csv" ? "text/csv; charset=utf-8" : XLSX_MIME,
      "Content-Disposition": `attachment; filename="${T.fileName(bakuDateKey(new Date()), extension)}"`,
      "X-Content-Type-Options": "nosniff",
    } });
  });
}
