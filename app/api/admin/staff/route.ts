/** ADMIN-STAFF-2: the owner creates a staff account; the one-time set-up link is in the answer (no e-mail is sent). */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { admin2faKeyStatus } from "@/lib/admin-2fa-crypto";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { createStaff, parseStaffInput } from "@/lib/admin-staff-manage";
import { STAFF_RATE_LIMIT, staffJson, staffSetupPath } from "@/lib/admin-staff-http";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { readJsonBodyLimited } from "@/lib/request-json";
import { logSecurityOperationFailure } from "@/lib/security-logging";
import { STAFF_REUSED_TEXT as R, STAFF_TEXT as T } from "@/lib/staff-text";

export const dynamic = "force-dynamic";
const emailSchema = z.string().trim().toLowerCase().email().max(254);

/** Order: same origin -> OWNER -> flood cap -> bounded body -> server key and owner's 2-step login -> one transaction. */
export async function POST(request: NextRequest) {
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  const admin = await requireRole("ADMIN");
  if (!admin) return staffJson({ error: R.forbidden }, 403);
  if (!allowAdminRequest("admin-staff", admin.id, request.headers, STAFF_RATE_LIMIT)) return rateLimitedResponse(60);
  const body = await readJsonBodyLimited(request, 4_096);
  const value = body.ok && body.value && typeof body.value === "object" ? body.value as Record<string, unknown> : {};
  const input = parseStaffInput(value), email = emailSchema.safeParse(value.email);
  if (!input || !email.success) return staffJson({ error: R.badRequest }, 422);
  if (admin2faKeyStatus() !== "configured") return staffJson({ error: T.keyMissing }, 409);
  try {
    const result = await createStaff(prisma as never, { ownerId: admin.id, email: email.data, ...input });
    if (!result.ok) return staffJson({ error: result.reason === "email-taken" ? T.emailTaken : T.ownerTwoFactorFirst }, 409);
    return NextResponse.json({ ok: true, userId: result.userId, link: staffSetupPath(result.token) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logSecurityOperationFailure("admin_staff_create", error);
    return staffJson({ error: R.failed }, 500);
  }
}
