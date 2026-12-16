import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import bcrypt from "@/lib/password-hash";
import { answerWhenPasswordQueueIsFull } from "@/lib/password-queue-response";
import { prisma } from "@/lib/prisma";
import { findUserByLoginEmail } from "@/lib/login-user-lookup";
import { attachDeviceCookie, createSession, DeviceBlockedError } from "@/lib/auth";
import { DEVICES_1_TEXT } from "@/lib/devices-text";
import { logAuthFailure, logAuthRejection } from "@/lib/auth-logging";
import { vendorLoginCustomerBody, wrongPortalBody } from "@/lib/login-portal";
import { clearAuthRateLimit, consumeAuthRateLimit, LOGIN_RATE_LIMIT, loginRateLimitKey } from "@/lib/auth-rate-limit";
import { checkLoginAddress, type LoginAddressCheck } from "@/lib/login-address-limit";
import { equalizeLoginTiming } from "@/lib/login-timing";
import { auditAdminLoginFailure } from "@/lib/admin-login-audit";
import { loginSchema } from "@/lib/validation";
import { attachEmailVerificationContext, clearEmailVerificationContext, createEmailVerificationContext, emailVerificationRequired, mayUseVendorLogin } from "@/lib/email-verification";
import { captureApplicationSecurityEvent } from "@/lib/security-events";
import { applyGoogleLink, expiredGoogleLinkCookie } from "@/lib/google-link";
import { withSecurityTelemetry } from "@/lib/security-monitoring/runtime";

async function vendorLogin(request: NextRequest) {
  let data: unknown;
  try {
    data = await readJsonCapped(request, JSON_BODY_LIMITS.small);
  } catch (error) {
    return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Yanlış JSON" }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(data);
  if (!parsed.success) {
    return NextResponse.json({ error: "E-poçt və ya şifrə yanlışdır" }, { status: 400 });
  }

  const email = parsed.data.email.trim().toLowerCase();
  let rateKey: string;
  let address: LoginAddressCheck;
  try {
    // SPEED-AND-HARDEN-1: the address first, so an address over its limit does not use up this e-mail's attempts.
    address = await checkLoginAddress(request.headers);
    if (!address.allowed) {
      await captureApplicationSecurityEvent({ request, eventType: "RATE_LIMIT_VIOLATION", path: "/api/auth/vendor-login" });
      return NextResponse.json({ error: "Çox sayda giriş cəhdi edildi. Bir müddət sonra yenidən yoxlayın." }, { status: 429, headers: { "Cache-Control": "no-store" } });
    }
    rateKey = loginRateLimitKey("vendor", email);
    if (!await consumeAuthRateLimit(rateKey, LOGIN_RATE_LIMIT.limit, LOGIN_RATE_LIMIT.windowMs)) {
      await captureApplicationSecurityEvent({ request, eventType: "RATE_LIMIT_VIOLATION", path: "/api/auth/vendor-login" });
      return NextResponse.json({ error: "Çox sayda giriş cəhdi edildi. Bir müddət sonra yenidən yoxlayın." }, { status: 429, headers: { "Cache-Control": "no-store" } });
    }
  } catch (error) {
    logAuthFailure("vendor_login_rate_limit", error);
    return NextResponse.json({ error: "Giriş xidməti hazırda əlçatan deyil. Bir az sonra yenidən cəhd edin." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  let user;
  try {
    user = await findUserByLoginEmail(prisma, email) /* unique-index lookup (lib/login-user-lookup.ts, SCALE-FIX-2 A8) */;
  } catch (error) {
    logAuthFailure("vendor_login_user_lookup", error);
    return NextResponse.json({ error: "Giriş xidməti hazırda əlçatan deyil. Bir az sonra yenidən cəhd edin." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const invalid = NextResponse.json({ error: "E-poçt və ya şifrə yanlışdır" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  if (!user) {
    await equalizeLoginTiming(parsed.data.password);
    logAuthRejection("vendor_login", "absent");
    await captureApplicationSecurityEvent({ request, eventType: "LOGIN_FAILURE", path: "/api/auth/vendor-login" });
    return invalid;
  }
  if (!user.isActive) {
    await equalizeLoginTiming(parsed.data.password);
    logAuthRejection("vendor_login", "inactive");
    auditAdminLoginFailure(request, user, "vendor", "inactive"); // SECURITY-PAGE-1: admin accounts only, background
    await captureApplicationSecurityEvent({ request, eventType: "LOGIN_FAILURE", path: "/api/auth/vendor-login" });
    return invalid;
  }
  if (!user.passwordAuthEnabled) await equalizeLoginTiming(parsed.data.password);
  if (!user.passwordAuthEnabled || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
    logAuthRejection("vendor_login", user.passwordAuthEnabled ? "password-mismatch" : "password-disabled");
    auditAdminLoginFailure(request, user, "vendor", user.passwordAuthEnabled ? "password" : "password-disabled");
    await captureApplicationSecurityEvent({ request, eventType: "LOGIN_FAILURE", path: "/api/auth/vendor-login" });
    return invalid;
  }
  // The password is right: this login does not count for its address (many people share one).
  try { await address.giveBack(); }
  catch (error) { logAuthFailure("vendor_login_address_give_back", error); }
  if (!mayUseVendorLogin(user.role)) {
    logAuthRejection("vendor_login", "wrong-portal", user.role);
    try { await clearAuthRateLimit(rateKey); }
    catch (error) { logAuthFailure("vendor_login_rate_limit_clear", error); }
    return NextResponse.json(user.role === "CUSTOMER" ? vendorLoginCustomerBody() : wrongPortalBody(user.role), { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  try { await clearAuthRateLimit(rateKey); }
  catch (error) { logAuthFailure("vendor_login_rate_limit_clear", error); }

  if (emailVerificationRequired(user.role, user.emailVerifiedAt)) {
    const context = await createEmailVerificationContext(user.id, user.role);
    const response = NextResponse.json(
      { error: "Email ünvanınızı təsdiqləyin.", requiresEmailVerification: true, verificationPath: "/vendor/verify-email" },
      { status: 403 },
    );
    await attachEmailVerificationContext(response, context);
    return response;
  }

  let vendorProfile;
  try {
    vendorProfile = await prisma.vendorProfile.findUnique({ where: { userId: user.id }, select: { id: true } });
  } catch (error) {
    logAuthFailure("vendor_login_profile_lookup", error);
    return NextResponse.json({ error: "Satıcı hesabı yoxlanıla bilmədi. Bir az sonra yenidən cəhd edin." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  if (!vendorProfile) {
    return NextResponse.json({ error: "Bu hesab üçün satıcı profili tapılmadı. Məlumatların yoxlanması üçün dəstək xidməti ilə əlaqə saxlayın." }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }

  let googleLink: string | null = null;
  let clearGoogleLink = false;
  try {
    const applied = await applyGoogleLink(request, user);
    googleLink = applied.result;
    clearGoogleLink = applied.clearCookie;
  } catch (error) {
    logAuthFailure("google_link_consume", error);
  }

  try {
    const session = await createSession(user.id);
    const response = NextResponse.json({ user: { id: user.id, email: user.email, role: user.role }, ...(googleLink ? { googleLink } : {}) }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(session);
    attachDeviceCookie(response, session); // DEVICES-1
    if (clearGoogleLink) response.cookies.set(expiredGoogleLinkCookie());
    await clearEmailVerificationContext(response);
    return response;
  } catch (error) {
    // DEVICES-1: this browser is blocked for this account (D25); nothing was created.
    if (error instanceof DeviceBlockedError) return NextResponse.json({ error: DEVICES_1_TEXT.loginBlocked }, { status: 403, headers: { "Cache-Control": "no-store" } });
    logAuthFailure("vendor_login_session_create", error);
    return NextResponse.json({ error: "Giriş tamamlana bilmədi. Bir az sonra yenidən cəhd edin." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

const handlePOST = answerWhenPasswordQueueIsFull(vendorLogin, "Giriş xidməti hazırda əlçatan deyil. Bir az sonra yenidən cəhd edin.");

/** Security Center telemetry: status and duration counted under "auth.vendor-login" (never affects the response). */
export const POST = withSecurityTelemetry("auth.vendor-login", handlePOST);
