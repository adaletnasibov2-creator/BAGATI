/**
 * ADMIN-STAFF-2: a staff member uses the one-time link and chooses a password. No session is created here: the answer only
 * carries the forced 2-step enrolment challenge (lib/admin-2fa.ts), and the session exists after the phone is connected.
 * Every refusal has the same text, so the answer says nothing about accounts or links.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { admin2faKeyStatus } from "@/lib/admin-2fa-crypto";
import { admin2faErrorMessage, challengeCookie } from "@/lib/admin-2fa";
import { completeStaffSetup, findStaffSetup } from "@/lib/admin-staff-manage";
import { staffJson } from "@/lib/admin-staff-http";
import { authRateLimitKey, consumeAuthRateLimit, PASSWORD_RESET_IP_RATE_LIMIT, PASSWORD_RESET_UNKNOWN_ADDRESS_RATE_LIMIT, UNKNOWN_ADDRESS } from "@/lib/auth-rate-limit";
import { csrfRejection } from "@/lib/csrf";
import { priorityBcrypt as bcrypt } from "@/lib/password-hash";
import { prisma } from "@/lib/prisma";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { readJsonBodyLimited } from "@/lib/request-json";
import { logSecurityOperationFailure } from "@/lib/security-logging";
import { withSecurityTelemetry } from "@/lib/security-monitoring/runtime";
import { STAFF_REUSED_TEXT as R, STAFF_TEXT as T } from "@/lib/staff-text";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";

export const dynamic = "force-dynamic";
const schema = z.object({ token: z.string().max(100), password: z.string().min(12).max(128) });

async function handlePOST(request: NextRequest) {
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  const body = await readJsonBodyLimited(request, 2_048);
  const parsed = schema.safeParse(body.ok ? body.value : null);
  if (!parsed.success) return staffJson({ error: R.badRequest }, 400);
  try {
    const ip = trustedCloudflareClientIp(request.headers);
    const limit = ip ? PASSWORD_RESET_IP_RATE_LIMIT : PASSWORD_RESET_UNKNOWN_ADDRESS_RATE_LIMIT;
    if (!await consumeAuthRateLimit(authRateLimitKey("staff-setup", ip ? `ip:${ip}` : UNKNOWN_ADDRESS), limit.limit, limit.windowMs)) return rateLimitedResponse(limit.windowMs / 1000);
    // Before the link is used up: without the server key the phone could not be connected.
    if (admin2faKeyStatus() !== "configured") return staffJson({ error: admin2faErrorMessage("KEY_UNAVAILABLE").error }, 503);
    const staff = await findStaffSetup(prisma as never, parsed.data.token);
    if (!staff) return staffJson({ error: T.badLink }, 400);
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    if (!await completeStaffSetup(prisma as never, { token: parsed.data.token, userId: staff.userId, passwordHash })) return staffJson({ error: T.badLink }, 400);
    const response = staffJson({ next: "enroll" });
    response.cookies.set(await challengeCookie(staff.userId, passwordHash, "enroll"));
    return response;
  } catch (error) {
    logSecurityOperationFailure("admin_staff_setup", error);
    return staffJson({ error: R.failed }, 503);
  }
}

/** Security Center telemetry: counted under "admin.login" (never affects the response). */
export const POST = withSecurityTelemetry("admin.login", handlePOST);
