/** ADMIN-STAFF-3: the owner's new-device alerts and "Tanıyıram" (logic in lib/staff-alerts-http.ts). Owner only. */
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { acknowledgeNewDevice, loadNewDeviceAlerts } from "@/lib/staff-devices";
import { ADMIN_STAFF_ALERTS_RATE_LIMIT, handleStaffAlertsAck, handleStaffAlertsGet } from "@/lib/staff-alerts-http";

export const dynamic = "force-dynamic";

export async function GET() {
  return handleStaffAlertsGet({ requireOwner: () => requireRole("ADMIN"), load: () => loadNewDeviceAlerts(prisma) });
}

export async function POST(request: NextRequest) {
  return handleStaffAlertsAck({
    requireOwner: () => requireRole("ADMIN"),
    csrf: () => csrfRejection(request),
    allow: (ownerId) => allowAdminRequest("admin-staff-alerts", ownerId, request.headers, ADMIN_STAFF_ALERTS_RATE_LIMIT),
    body: async () => {
      try { return { ok: true, value: await readJsonCapped(request, JSON_BODY_LIMITS.small) }; }
      catch (error) { return { ok: false, response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: 400, headers: { "Cache-Control": "no-store" } }) }; }
    },
    load: () => loadNewDeviceAlerts(prisma),
    acknowledge: (input) => acknowledgeNewDevice(prisma, input),
  });
}
