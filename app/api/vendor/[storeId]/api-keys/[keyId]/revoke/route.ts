/**
 * SELLER-API-1 Stage B: POST /api/vendor/{storeId}/api-keys/{keyId}/revoke — the store's seller revokes one of the
 * store's keys (T10). Cookie session + CSRF (middleware). A key of another store is 404. Revoking twice changes nothing.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireStoreAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revokeSellerApiKey, SellerApiPanelError } from "@/lib/seller-api-panel";
import { SELLER_API_EXISTING_TEXT as EXISTING } from "@/lib/seller-api-text";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

export async function POST(_request: NextRequest, { params }: { params: Promise<{ storeId: string; keyId: string }> }) {
  const { storeId, keyId } = await params;
  const access = await requireStoreAccess(storeId);
  if (!access) return NextResponse.json({ error: EXISTING.noAccess }, { status: 403, headers: noStore });
  try {
    const revoked = await prisma.$transaction((tx) => revokeSellerApiKey(tx, { storeId: access.storeId, keyId, actorUserId: access.user.id, by: "SELLER" }));
    return NextResponse.json({ ok: true, revoked }, { headers: noStore });
  } catch (error) {
    if (error instanceof SellerApiPanelError) return NextResponse.json({ error: EXISTING.failed }, { status: 404, headers: noStore });
    throw error;
  }
}
