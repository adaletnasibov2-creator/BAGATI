/**
 * SELLER-API-1: POST /api/seller/v1/stock-price — stock and/or price of up to 500 products/variants of the key's store.
 * Needs stock:write or price:write (each field is checked per item), the Idempotency-Key header and a JSON body
 * `{ "items": [...] }` of at most 256 KB. Answers 200 whenever the batch was accepted: every item has its own status
 * (UPDATED / UNCHANGED / FAILED with a code). Rules: lib/seller-api-stock-price.ts; writes:
 * lib/seller-api-stock-price-write.ts; replays: lib/seller-api-idempotency.ts.
 */
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { JSON_BODY_LIMITS, JsonBodyTooLargeError, readJsonCapped } from "@/lib/json-body";
import { runSellerApiRoute } from "@/lib/seller-api-route";
import { sellerApiError, sellerApiJson } from "@/lib/seller-api-http";
import { claimIdempotency, finishIdempotency, readIdempotencyKey, releaseIdempotency, requestHash } from "@/lib/seller-api-idempotency";
import { isItemFailure, itemFailure, parseStockPriceItem, SELLER_API_BATCH_MAX_ITEMS, SELLER_API_STORE_ITEMS_PER_HOUR, type ItemFailure } from "@/lib/seller-api-stock-price";
import { isBusyError, resolveItems, SELLER_API_CHUNK_SIZE, writeChunk, type ItemResult, type ResolvedItem } from "@/lib/seller-api-stock-price-write";

export const dynamic = "force-dynamic";

export function POST(request: NextRequest) {
  return runSellerApiRoute(request, { endpoint: "stock-price", scopes: [] }, async (context) => {
    const { requestId } = context;
    if (!context.scopes.includes("stock:write") && !context.scopes.includes("price:write")) return { response: sellerApiError("SCOPE_MISSING", requestId) };
    const idempotencyKey = readIdempotencyKey(request.headers);
    if (!idempotencyKey) return { response: sellerApiError("IDEMPOTENCY_KEY_REQUIRED", requestId) };
    let body: unknown;
    try { body = await readJsonCapped(request, JSON_BODY_LIMITS.large); } catch (error) {
      return { response: sellerApiError(error instanceof JsonBodyTooLargeError ? "BODY_TOO_LARGE" : "INVALID_JSON", requestId) };
    }
    const rawItems = body && typeof body === "object" && !Array.isArray(body) ? (body as { items?: unknown }).items : undefined;
    if (!Array.isArray(rawItems) || rawItems.length === 0) return { response: sellerApiError("VALIDATION", requestId) };
    if (rawItems.length > SELLER_API_BATCH_MAX_ITEMS) return { response: sellerApiError("BATCH_TOO_LARGE", requestId), itemsReceived: rawItems.length };

    const now = new Date();
    const lastHour = await prisma.sellerApiLog.aggregate({ _sum: { itemsReceived: true }, where: { storeId: context.storeId, endpoint: "stock-price", createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
    if ((lastHour._sum.itemsReceived ?? 0) + rawItems.length > SELLER_API_STORE_ITEMS_PER_HOUR) {
      return { response: sellerApiError("HOURLY_ITEM_LIMIT", requestId, { "Retry-After": "600" }), itemsReceived: 0 };
    }

    const claim = await claimIdempotency(prisma, { keyId: context.keyId, idempotencyKey, endpoint: "stock-price", hash: requestHash(body), now });
    if (claim.kind === "REUSED") return { response: sellerApiError("IDEMPOTENCY_KEY_REUSED", requestId) };
    if (claim.kind === "IN_PROGRESS") return { response: sellerApiError("IDEMPOTENCY_IN_PROGRESS", requestId, { "Retry-After": "5" }) };
    if (claim.kind === "REPLAY") return { response: sellerApiJson(claim.body, requestId, claim.status, { "Idempotent-Replayed": "true" }) };

    try {
      const parsed = rawItems.map((raw, index) => parseStockPriceItem(raw, index, context, now));
      const valid = parsed.filter((item) => !isItemFailure(item)) as Exclude<(typeof parsed)[number], ItemFailure>[];
      const resolved = await resolveItems(prisma, context.storeId, valid);
      const results = new Map<number, ItemResult>();
      for (const item of [...parsed.filter(isItemFailure), ...resolved.filter(isItemFailure)]) results.set(item.index, item);
      const writable = resolved.filter((item): item is ResolvedItem => !isItemFailure(item));
      for (let start = 0; start < writable.length; start += SELLER_API_CHUNK_SIZE) {
        const chunk = writable.slice(start, start + SELLER_API_CHUNK_SIZE);
        try {
          const written = await prisma.$transaction((tx) => writeChunk(tx, context, chunk, new Date()), { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 30_000 });
          for (const result of written) results.set(result.index, result);
        } catch (error) {
          if (!isBusyError(error)) throw error;
          for (const item of chunk) results.set(item.index, itemFailure(item.index, "BUSY_RETRY"));
        }
      }
      const items = rawItems.map((_, index) => results.get(index)!);
      const count = (status: string) => items.filter((item) => item.status === status).length;
      const summary = { received: items.length, updated: count("UPDATED"), unchanged: count("UNCHANGED"), failed: count("FAILED") };
      const responseBody = { summary, items, requestId };
      await finishIdempotency(prisma, claim.rowId, 200, responseBody);
      return {
        response: sellerApiJson(responseBody, requestId),
        itemsReceived: summary.received,
        itemsChanged: summary.updated,
        itemsRefused: summary.failed,
        errorCodes: items.flatMap((item) => (item.status === "FAILED" ? [item.code] : [])),
      };
    } catch (error) {
      await releaseIdempotency(prisma, claim.rowId).catch(() => undefined);
      throw error;
    }
  });
}
