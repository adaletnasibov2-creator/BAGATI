/** EPOINT-A: save or clear a store's Epoint ID from /admin/stores/<id> (logic in lib/admin-store-epoint-id.ts). */
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { ADMIN_STORE_EPOINT_ID_RATE_LIMIT, handleStoreEpointId } from "@/lib/admin-store-epoint-id";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handleStoreEpointId(storeId, {
    requireAdmin: () => requireRole("ADMIN"),
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-store-epoint-id", adminId, request.headers, ADMIN_STORE_EPOINT_ID_RATE_LIMIT),
    body: async () => {
      try { return { ok: true, value: await readJsonCapped(request, JSON_BODY_LIMITS.small) }; }
      catch (error) { return { ok: false, response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Invalid JSON" }, { status: 400 }) }; }
    },
    transaction: (fn) => prisma.$transaction((tx) => fn(tx)),
  });
}
