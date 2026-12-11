/**
 * SELLER-API-1 Stage B: POST /api/admin/seller-api/keys/{keyId}/revoke {reason} — an admin revokes any store's key, with
 * a required reason (A7) and an audit row (T15 "API açarı ləğv edildi (admin)"); the seller gets the T16/T17 e-mail.
 * ADMIN only, same-origin. Revoking twice changes nothing.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { adminReason } from "@/lib/seller-api-admin";
import { revokeSellerApiKey, SellerApiPanelError } from "@/lib/seller-api-panel";
import { SELLER_API_ADMIN_EXISTING_TEXT as EXISTING } from "@/lib/seller-api-admin-text";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest, { params }: { params: Promise<{ keyId: string }> }) {
  const admin = await requireRole("ADMIN");
  if (!admin) return NextResponse.json({ error: EXISTING.forbidden }, { status: 403, headers: noStore });
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  const { keyId } = await params;
  let raw: unknown;
  try { raw = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: EXISTING.failed }, { status: 400, headers: noStore }); }
  const reason = adminReason((raw && typeof raw === "object" ? raw as { reason?: unknown } : {}).reason);
  if (!reason) return NextResponse.json({ error: EXISTING.reasonRequired }, { status: 422, headers: noStore });
  try {
    const revoked = await prisma.$transaction((tx) => revokeSellerApiKey(tx, { keyId, actorUserId: admin.id, by: "ADMIN", reason }));
    return NextResponse.json({ ok: true, revoked }, { headers: noStore });
  } catch (error) {
    if (error instanceof SellerApiPanelError) return NextResponse.json({ error: EXISTING.failed }, { status: 404, headers: noStore });
    throw error;
  }
}
