/**
 * STOCK-PRICE-EXCEL-1: what every /api/vendor/{storeId}/stock-price route does first (the store's own seller, then the plan
 * gate of the bulk import: BASIC, PRO or the free grant, an approved store) and how a refusal is answered.
 */
import { NextResponse } from "next/server";
import { requireStoreAccess } from "@/lib/auth";
import { bodyTooLargeResponse } from "@/lib/json-body";
import { prisma } from "@/lib/prisma";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { assertFeature, EntitlementError, entitlementErrorResponse, getStoreEntitlements } from "@/lib/subscription-entitlements";
import { isBusy, StockPriceError } from "@/lib/stock-price-batch";
import { STOCK_PRICE_EXISTING_TEXT as EXISTING, STOCK_PRICE_TEXT as T } from "@/lib/stock-price-text";

export type StockPriceAccess = { storeId: string; userId: string };

const refusal = (error: string, status: number, code?: string) => NextResponse.json({ error, ...(code ? { code } : {}) }, { status, headers: { "Cache-Control": "private, no-store" } });

const ANSWERS: Record<Exclude<StockPriceError["code"], "LIMIT">, [string, number]> = {
  OPEN_BATCH: [T.openBatch, 409],
  BATCH_OVER: [T.batchOver, 409],
  NOT_FOUND: [T.batchOver, 404],
  UNDO_TOO_LATE: [T.undoTooLate, 409],
  INVALID: [EXISTING.failed, 422],
};

/** 503 + BUSY: nothing was written, the page sends the same step again. */
export function stockPriceErrorResponse(error: unknown): Response {
  if (error instanceof EntitlementError) return entitlementErrorResponse(error);
  if (error instanceof StockPriceError) return error.code === "LIMIT" ? rateLimitedResponse(3600) : refusal(...ANSWERS[error.code], error.code);
  if (isBusy(error)) return refusal(EXISTING.failed, 503, "BUSY");
  const tooLarge = bodyTooLargeResponse(error);
  if (tooLarge) return tooLarge;
  if (error instanceof SyntaxError) return refusal(EXISTING.failed, 400);
  console.error(JSON.stringify({ event: "stock_price.error", name: error instanceof Error ? error.name : typeof error }));
  return refusal(EXISTING.failed, 500);
}

export async function runStockPriceRoute(storeId: string, work: (access: StockPriceAccess) => Promise<Response>): Promise<Response> {
  try {
    const access = await requireStoreAccess(storeId);
    if (!access) return refusal(EXISTING.noAccess, 403);
    assertFeature(await getStoreEntitlements(access.storeId, prisma), "BULK_IMPORT");
    return await work({ storeId: access.storeId, userId: access.user.id });
  } catch (error) {
    return stockPriceErrorResponse(error);
  }
}
