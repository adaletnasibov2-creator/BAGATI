import { NextRequest, NextResponse } from "next/server";
import { csrfRejection } from "@/lib/csrf";
import { attachDeviceCookie, createSession, currentSessionId, DeviceBlockedError, isCurrentDeviceBlocked } from "@/lib/auth";
import { DEVICES_1_TEXT } from "@/lib/devices-text";
import { readJsonBodyLimited } from "@/lib/request-json";
import { Admin2faError, activateEnrollment, admin2faErrorMessage, assertEnrollmentPassword, expiredChallengeCookie, resolveEnrollmentActor } from "@/lib/admin-2fa";
import { revokeOtherOwnSessions } from "@/lib/admin-sessions";
import { auditAdminLogin } from "@/lib/admin-login-audit";
import { withSecurityTelemetry } from "@/lib/security-monitoring/runtime";

const headers = { "Cache-Control": "no-store" };

/**
 * Activates 2FA with one valid code and returns the 10 recovery codes once. Other sessions are revoked.
 * In forced enrollment (no session yet) the admin is signed in only after activation succeeds.
 */
async function handlePOST(request: NextRequest) {
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  const actor = await resolveEnrollmentActor(request); // signed-in ADMIN session, or the ADMIN-only enrollment challenge
  if (!actor) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403, headers });
  const body = await readJsonBodyLimited(request, 1_024);
  const value = body.ok && body.value && typeof body.value === "object" ? body.value as Record<string, unknown> : null;
  if (!value) return NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: 400, headers });
  try {
    await assertEnrollmentPassword(request, actor, value.password); // session path only (SEC-FIX-1 M1)
    // ADMIN-STAFF-1: asked before 2FA is switched on, or the recovery codes (shown once) would be lost with the refusal.
    if (await isCurrentDeviceBlocked(actor.userId)) throw new DeviceBlockedError();
    const recoveryCodes = await activateEnrollment(request, actor, value.code);
    if (actor.via === "session") {
      const revoked = await revokeOtherOwnSessions(actor.userId, await currentSessionId(), "2fa-enrolled");
      return NextResponse.json({ recoveryCodes, revokedOtherSessions: revoked }, { headers });
    }
    await revokeOtherOwnSessions(actor.userId, null, "2fa-enrolled"); // null = every existing session; audited
    const response = NextResponse.json({ recoveryCodes, signedIn: true }, { headers });
    const session = await createSession(actor.userId);
    response.cookies.set(session);
    attachDeviceCookie(response, session); // DEVICES-1
    response.cookies.set(await expiredChallengeCookie());
    auditAdminLogin(request, actor.userId, session.value, "2fa-enroll"); // SECURITY-PAGE-1: forced enrollment signs in
    return response;
  } catch (error) {
    if (error instanceof DeviceBlockedError) return NextResponse.json({ error: DEVICES_1_TEXT.loginBlocked }, { status: 403, headers });
    if (error instanceof Admin2faError) {
      const { status, error: message } = admin2faErrorMessage(error.code);
      return NextResponse.json({ error: message, code: error.code }, { status, headers });
    }
    throw error;
  }
}

/** Security Center telemetry: status and duration counted under "admin.2fa" (never affects the response). */
export const POST = withSecurityTelemetry("admin.2fa", handlePOST);
