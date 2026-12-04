/** DEVICES-1: the seller closes one of their OTHER devices or all other devices (logic in lib/user-devices-http.ts). */
import { NextRequest, NextResponse } from "next/server";
import { currentSessionId, requireRole } from "@/lib/auth";
import { consumeAuthProcessRateLimit } from "@/lib/auth-rate-limit";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { handleSellerDevices, SELLER_DEVICES_RATE_LIMIT } from "@/lib/user-devices-http";
import type { DevicesDb } from "@/lib/user-devices";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return handleSellerDevices({
    csrf: () => csrfRejection(request),
    requireSeller: () => requireRole("VENDOR"),
    allow: (userId) => consumeAuthProcessRateLimit(`seller-devices:${userId}`, SELLER_DEVICES_RATE_LIMIT.limit, SELLER_DEVICES_RATE_LIMIT.windowMs),
    body: async () => {
      try { return { ok: true, value: await readJsonCapped(request, JSON_BODY_LIMITS.small) }; }
      catch (error) { return { ok: false, response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: 400, headers: { "Cache-Control": "no-store" } }) }; }
    },
    currentSessionId,
    db: prisma as unknown as DevicesDb,
  });
}
