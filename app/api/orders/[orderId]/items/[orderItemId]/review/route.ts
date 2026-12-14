import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { prisma } from "@/lib/prisma";
import { readEpointConfig } from "@/lib/payments/epoint-config";
import { REVIEW_CREATE_IP_RATE_LIMIT, REVIEW_CREATE_RATE_LIMIT, withinFormRateLimits } from "@/lib/form-rate-limit";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { createOrderItemReview, parseReviewInput, ReviewError, type ReviewErrorCode } from "@/lib/reviews";
import { REVIEW_TEXT } from "@/lib/review-text";

export const dynamic = "force-dynamic";

const REFUSALS: Record<ReviewErrorCode, { status: number; error: string }> = {
  NOT_FOUND: { status: 404, error: "Sifariş tapılmadı" },
  OWN_STORE: { status: 403, error: REVIEW_TEXT.ownStore },
  NOT_ALLOWED: { status: 409, error: REVIEW_TEXT.notAllowed },
  ALREADY_REVIEWED: { status: 409, error: REVIEW_TEXT.alreadyReviewed },
};

/**
 * REVIEWS-1: the buyer reviews ONE bought order line. Same CSRF, login and rate-limit order as the other customer order
 * POST routes; a seller or admin account is refused (401). There is no GET, PATCH or DELETE: a review is never edited.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ orderId: string; orderItemId: string }> }) {
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  const customer = await requireRole("CUSTOMER");
  if (!customer) return NextResponse.json({ error: "Daxil olmaq tələb olunur" }, { status: 401 });
  const clientIp = trustedCloudflareClientIp(request.headers);
  const allowed = await withinFormRateLimits([
    { scope: "review-create", identity: `user:${customer.id}`, ...REVIEW_CREATE_RATE_LIMIT },
    ...(clientIp ? [{ scope: "review-create" as const, identity: `ip:${clientIp}`, ...REVIEW_CREATE_IP_RATE_LIMIT }] : []),
  ], "review_create_rate_limit");
  if (!allowed) return rateLimitedResponse(60 * 60);
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) {
    return bodyTooLargeResponse(error) ?? NextResponse.json({ error: REVIEW_TEXT.failed }, { status: 400 });
  }
  const input = parseReviewInput(body);
  if (!input.ok) return NextResponse.json({ error: input.message }, { status: 422 });
  const { orderId, orderItemId } = await params;
  try {
    const review = await createOrderItemReview(prisma, { ...input.value, customerId: customer.id, orderId, orderItemId, epointEnabled: Boolean(readEpointConfig()) });
    return NextResponse.json({ ok: true, review: { rating: review.rating, comment: review.comment } }, { status: 201 });
  } catch (error) {
    if (error instanceof ReviewError) return NextResponse.json({ error: REFUSALS[error.code].error, code: error.code }, { status: REFUSALS[error.code].status });
    console.error(JSON.stringify({ event: "review_create.failed", error: error instanceof Error ? error.name : "unknown" }));
    return NextResponse.json({ error: REVIEW_TEXT.failed }, { status: 500 });
  }
}
