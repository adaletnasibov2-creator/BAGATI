/**
 * SELLER-API-1 Stage B: POST /api/admin/seller-api/switch {enabled, reason} — the GLOBAL emergency switch of the seller
 * API (A3-A6), with a required reason (A7, 8-500 characters) and an audit row (A8). ADMIN only, same-origin.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { adminReason, setSellerApiEnabled } from "@/lib/seller-api-admin";
import { SELLER_API_ADMIN_EXISTING_TEXT as EXISTING } from "@/lib/seller-api-admin-text";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  const admin = await requireRole("ADMIN");
  if (!admin) return NextResponse.json({ error: EXISTING.forbidden }, { status: 403, headers: noStore });
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  let raw: unknown;
  try { raw = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: EXISTING.failed }, { status: 400, headers: noStore }); }
  const body = (raw && typeof raw === "object" ? raw : {}) as { enabled?: unknown; reason?: unknown };
  if (typeof body.enabled !== "boolean") return NextResponse.json({ error: EXISTING.failed }, { status: 422, headers: noStore });
  const reason = adminReason(body.reason);
  if (!reason) return NextResponse.json({ error: EXISTING.reasonRequired }, { status: 422, headers: noStore });
  const enabled = body.enabled;
  const changed = await prisma.$transaction((tx) => setSellerApiEnabled(tx, { enabled, adminId: admin.id, reason }));
  return NextResponse.json({ ok: true, enabled, changed }, { headers: noStore });
}
