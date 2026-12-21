/** DEVICES-1: admin closes / blocks / unblocks a seller's or customer's devices (logic in lib/user-devices-http.ts). */
import { NextRequest, NextResponse } from "next/server";
import { currentSessionId, requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { ADMIN_USER_DEVICES_RATE_LIMIT, handleAdminDevices } from "@/lib/user-devices-http";
import type { DevicesDb } from "@/lib/user-devices";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return handleAdminDevices(userId, {
    csrf: () => csrfRejection(request),
    requireAdmin: () => requireRole("ADMIN"),
    allow: (adminId) => allowAdminRequest("admin-user-devices", adminId, request.headers, ADMIN_USER_DEVICES_RATE_LIMIT),
    body: async () => {
      try { return { ok: true, value: await readJsonCapped(request, JSON_BODY_LIMITS.small) }; }
      catch (error) { return { ok: false, response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: 400, headers: { "Cache-Control": "no-store" } }) }; }
    },
    // ADMIN-STAFF-3: the AdminStaff level decides whether an ADMIN account is a target (staff, or the owner's own).
    findUser: async (id) => {
      const user = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true, adminStaff: { select: { level: true } } } });
      return user ? { id: user.id, role: user.role, staffLevel: user.adminStaff?.level ?? null } : null;
    },
    currentSessionId: () => currentSessionId(),
    db: prisma as unknown as DevicesDb,
  });
}
