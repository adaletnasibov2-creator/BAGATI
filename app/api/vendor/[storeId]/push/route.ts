/**
 * PUSH-1: POST = switch seller push notifications on for this browser, DELETE = off. The store's own seller only.
 * Rules (validation, push-service allow-list, 5 devices, limits) in lib/seller-push.ts. Personal API path: middleware
 * adds private, no-store and checks CSRF. 404 while the VAPID settings are missing (feature OFF).
 */
import { NextRequest, NextResponse } from "next/server";
import { currentUser, requireStoreAccess } from "@/lib/auth";
import { authRateLimitKey, consumeAuthRateLimit } from "@/lib/auth-rate-limit";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { sellerPushConfig } from "@/lib/push-config";
import { handleSellerPushSubscribe, handleSellerPushUnsubscribe, SELLER_PUSH_RATE_LIMIT, type SellerPushBody, type SellerPushRouteDeps } from "@/lib/seller-push";
import { prismaPushRepo, sellerPushEncrypt } from "@/lib/seller-push-runtime";

export const dynamic = "force-dynamic";

async function readBody(request: NextRequest): Promise<SellerPushBody> {
  try {
    return { ok: true, value: await readJsonCapped(request, JSON_BODY_LIMITS.small) };
  } catch (error) {
    return { ok: false, response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Invalid JSON", code: "INVALID_JSON" }, { status: 400, headers: { "Cache-Control": "no-store" } }) };
  }
}

function deps(request: NextRequest, storeId: string): SellerPushRouteDeps {
  return {
    enabled: sellerPushConfig() !== null,
    requireSeller: () => requireStoreAccess(storeId),
    signedIn: async () => Boolean(await currentUser()),
    allow: (userId) => consumeAuthRateLimit(authRateLimitKey("seller-push", userId), SELLER_PUSH_RATE_LIMIT.limit, SELLER_PUSH_RATE_LIMIT.windowMs),
    readBody: () => readBody(request),
    userAgent: request.headers.get("user-agent"),
    repo: prismaPushRepo,
    encrypt: sellerPushEncrypt,
  };
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handleSellerPushSubscribe(deps(request, storeId));
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handleSellerPushUnsubscribe(deps(request, storeId));
}
