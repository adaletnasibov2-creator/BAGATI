/**
 * SELLER-API-1: GET /api/seller/v1/ping — any valid key. Answers also when the store may not use the API right now
 * (`store.allowed: false`), so the seller's developer can see why the other calls are refused.
 */
import type { NextRequest } from "next/server";
import { runSellerApiRoute } from "@/lib/seller-api-route";
import { sellerApiJson } from "@/lib/seller-api-http";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return runSellerApiRoute(request, { endpoint: "ping", scopes: [], allowBlockedStore: true }, async (context) => ({
    response: sellerApiJson({
      ok: true,
      store: { id: context.storeId, name: context.storeName, status: context.storeStatus, allowed: context.storeAllowed, eligible: context.eligible, plan: context.plan },
      key: { prefix: context.prefix, scopes: context.scopes, stockMode: context.stockMode, expiresAt: context.expiresAt.toISOString() },
      serverTime: new Date().toISOString(),
      requestId: context.requestId,
    }, context.requestId),
  }));
}
