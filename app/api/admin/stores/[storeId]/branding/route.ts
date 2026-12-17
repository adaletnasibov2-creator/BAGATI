/** ADMIN-STORE-BRANDING-1: save or remove a store's logo and cover image from /admin/stores/<id> (logic in lib/admin-store-branding.ts). */
import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { ADMIN_STORE_BRANDING_ERRORS, ADMIN_STORE_BRANDING_RATE_LIMIT, handleStoreBranding } from "@/lib/admin-store-branding";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handleStoreBranding(storeId, {
    requireAdmin: () => requireStaff("stores", "change"),
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-store-branding", adminId, request.headers, ADMIN_STORE_BRANDING_RATE_LIMIT),
    body: async () => {
      try { return { ok: true, value: await readJsonCapped(request, JSON_BODY_LIMITS.small) }; }
      catch (error) { return { ok: false, response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: ADMIN_STORE_BRANDING_ERRORS.badBody }, { status: 400 }) }; }
    },
    transaction: (fn) => prisma.$transaction((tx) => fn(tx)),
  });
}
