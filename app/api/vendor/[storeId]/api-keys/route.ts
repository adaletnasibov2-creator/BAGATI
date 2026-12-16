/**
 * SELLER-API-1 Stage B: POST /api/vendor/{storeId}/api-keys — the store's seller creates a seller API key.
 * Cookie session + the middleware's CSRF check (a normal seller panel API). The current password is asked again for
 * accounts that have one (counted before bcrypt, 10 tries per 15 minutes; Google-only accounts have no password, see
 * the Stage B report). The answer carries the full key ONCE (`private, no-store` from the middleware); it is never
 * stored or logged. Logic: lib/seller-api-panel.ts.
 */
import { NextRequest, NextResponse } from "next/server";
import { priorityBcrypt as bcrypt } from "@/lib/password-hash";
import { requireStoreAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { consumeAuthRateLimit, PASSWORD_CHECK_RATE_LIMIT } from "@/lib/auth-rate-limit";
import { checkCurrentPassword } from "@/lib/password-check";
import { RATE_LIMITED_MESSAGE } from "@/lib/rate-limit-response";
import { sellerApiPepper } from "@/lib/seller-api-key";
import { sellerApiRateLimitKey } from "@/lib/seller-api-auth";
import { createSellerApiKey, parseCreateKeyInput, SellerApiPanelError } from "@/lib/seller-api-panel";
import { SELLER_API_EXISTING_TEXT as EXISTING } from "@/lib/seller-api-text";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const access = await requireStoreAccess(storeId);
  if (!access) return NextResponse.json({ error: EXISTING.noAccess }, { status: 403, headers: noStore });
  let raw: unknown;
  try { raw = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: EXISTING.failed }, { status: 400, headers: noStore }); }
  const input = parseCreateKeyInput(raw);
  if (!input) return NextResponse.json({ error: EXISTING.failed }, { status: 422, headers: noStore });
  const pepper = sellerApiPepper();
  if (!pepper) return NextResponse.json({ error: EXISTING.failed }, { status: 503, headers: noStore });

  const account = await prisma.user.findUnique({ where: { id: access.user.id }, select: { passwordHash: true, passwordAuthEnabled: true } });
  if (!account) return NextResponse.json({ error: EXISTING.noAccess }, { status: 403, headers: noStore });
  if (account.passwordAuthEnabled) {
    const currentPassword = typeof (raw as { currentPassword?: unknown }).currentPassword === "string" ? (raw as { currentPassword: string }).currentPassword.slice(0, 128) : "";
    const check = await checkCurrentPassword({
      consumeAttempt: () => consumeAuthRateLimit(sellerApiRateLimitKey(`password-check:${access.user.id}`), PASSWORD_CHECK_RATE_LIMIT.limit, PASSWORD_CHECK_RATE_LIMIT.windowMs),
      compare: () => (currentPassword ? bcrypt.compare(currentPassword, account.passwordHash) : Promise.resolve(false)),
    });
    if (check === "rate-limited") return NextResponse.json({ error: RATE_LIMITED_MESSAGE }, { status: 429, headers: noStore });
    if (check === "invalid") return NextResponse.json({ error: EXISTING.wrongPassword }, { status: 400, headers: noStore });
  }

  try {
    const created = await prisma.$transaction((tx) => createSellerApiKey(tx, { ...input, storeId: access.storeId, actorUserId: access.user.id, pepper }));
    return NextResponse.json({ key: created.key, prefix: created.prefix, expiresAt: created.expiresAt.toISOString() }, { status: 201, headers: noStore });
  } catch (error) {
    if (error instanceof SellerApiPanelError) return NextResponse.json({ error: EXISTING.failed }, { status: error.code === "LIMIT" ? 409 : 404, headers: noStore });
    throw error;
  }
}
