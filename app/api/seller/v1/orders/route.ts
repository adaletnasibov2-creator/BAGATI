/**
 * SELLER-API-1: GET /api/seller/v1/orders?status=&createdFrom=&createdTo=&updatedSince=&cursor=&limit=50 — scope
 * orders:read. This store's orders, oldest change first, without buyer contact data (lib/seller-api-orders.ts).
 * `limit` 1..100 (default 50). Times are ISO-8601 with a zone. `nextCursor` is null on the last page.
 */
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { runSellerApiRoute } from "@/lib/seller-api-route";
import { decodeCursor, encodeCursor, parseIsoTime, queryInteger, sellerApiError, sellerApiJson } from "@/lib/seller-api-http";
import {
  orderDetailArgs, orderPageQuery, orderView, SELLER_API_ORDER_STATUSES, SELLER_API_ORDERS_DEFAULT_LIMIT, SELLER_API_ORDERS_MAX_LIMIT, type OrderDetailRow,
} from "@/lib/seller-api-orders";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return runSellerApiRoute(request, { endpoint: "orders", scopes: ["orders:read"] }, async (context) => {
    const params = request.nextUrl.searchParams;
    const limit = queryInteger(params.get("limit"), SELLER_API_ORDERS_DEFAULT_LIMIT, 1, SELLER_API_ORDERS_MAX_LIMIT);
    const status = params.get("status") ?? undefined;
    if (limit === null || (status !== undefined && !(SELLER_API_ORDER_STATUSES as readonly string[]).includes(status))) {
      return { response: sellerApiError("VALIDATION", context.requestId) };
    }
    const times: Record<string, Date | undefined> = {};
    for (const name of ["createdFrom", "createdTo", "updatedSince"] as const) {
      const raw = params.get(name);
      if (!raw) continue;
      const parsed = parseIsoTime(raw);
      if (!parsed) return { response: sellerApiError("INVALID_DATE", context.requestId) };
      times[name] = parsed;
    }
    const rawCursor = params.get("cursor");
    const cursor = rawCursor ? decodeCursor(rawCursor, ["at", "id"]) : null;
    const cursorAt = cursor ? parseIsoTime(cursor.at) : null;
    if (rawCursor && (!cursor || !cursorAt)) return { response: sellerApiError("INVALID_CURSOR", context.requestId) };

    const page = await prisma.$queryRaw<Array<{ id: string; changedAt: Date }>>(orderPageQuery(context.storeId, {
      status, createdFrom: times.createdFrom, createdTo: times.createdTo, updatedSince: times.updatedSince,
      after: cursor && cursorAt ? { at: cursorAt, id: cursor.id } : undefined, limit,
    }));
    const ids = page.slice(0, limit).map((row) => row.id);
    const details = ids.length ? await prisma.storeOrder.findMany(orderDetailArgs(context.storeId, ids)) as unknown as OrderDetailRow[] : [];
    const byId = new Map(details.map((row) => [row.id, row]));
    const items = ids.flatMap((id) => { const row = byId.get(id); return row ? [orderView(row)] : []; });
    const last = page[limit - 1];
    const nextCursor = page.length > limit && last ? encodeCursor({ at: new Date(last.changedAt).toISOString(), id: last.id }) : null;
    return { response: sellerApiJson({ items, nextCursor, requestId: context.requestId }, context.requestId), itemsReceived: items.length };
  });
}
