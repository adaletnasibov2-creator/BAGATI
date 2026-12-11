/**
 * SELLER-API-1: GET /api/seller/v1/catalog?cursor=&limit=100&updatedSince= — scope catalog:read.
 * This store's products with their variants, prices and stock (lib/seller-api-catalog.ts), ordered by id.
 * `limit` 1..200 products (default 100). `updatedSince` (ISO-8601 with zone): only products whose own row, a variant or a
 * stock row changed since then. `nextCursor` is null on the last page.
 */
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { runSellerApiRoute } from "@/lib/seller-api-route";
import { decodeCursor, encodeCursor, parseIsoTime, queryInteger, sellerApiError, sellerApiJson } from "@/lib/seller-api-http";
import {
  catalogFindArgs, catalogProductView, loadOpenUnits, SELLER_API_CATALOG_DEFAULT_LIMIT, SELLER_API_CATALOG_MAX_LIMIT, type CatalogProductRow,
} from "@/lib/seller-api-catalog";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return runSellerApiRoute(request, { endpoint: "catalog", scopes: ["catalog:read"] }, async (context) => {
    const params = request.nextUrl.searchParams;
    const limit = queryInteger(params.get("limit"), SELLER_API_CATALOG_DEFAULT_LIMIT, 1, SELLER_API_CATALOG_MAX_LIMIT);
    if (limit === null) return { response: sellerApiError("VALIDATION", context.requestId) };
    const rawCursor = params.get("cursor");
    const cursor = rawCursor ? decodeCursor(rawCursor, ["id"]) : null;
    if (rawCursor && !cursor) return { response: sellerApiError("INVALID_CURSOR", context.requestId) };
    const rawSince = params.get("updatedSince");
    const since = rawSince ? parseIsoTime(rawSince) : null;
    if (rawSince && !since) return { response: sellerApiError("INVALID_DATE", context.requestId) };

    const rows = await prisma.product.findMany(catalogFindArgs(context.storeId, { afterId: cursor?.id, since: since ?? undefined, limit })) as unknown as CatalogProductRow[];
    const page = rows.slice(0, limit);
    const openUnits = await loadOpenUnits(prisma, context.storeId, page.map((row) => row.id));
    const items = page.map((row) => catalogProductView(row, openUnits));
    const nextCursor = rows.length > limit ? encodeCursor({ id: page[page.length - 1].id }) : null;
    return { response: sellerApiJson({ items, nextCursor, requestId: context.requestId }, context.requestId), itemsReceived: items.length };
  });
}
