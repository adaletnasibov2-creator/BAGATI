import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import bcrypt from "@/lib/password-hash";
import { answerWhenPasswordQueueIsFull } from "@/lib/password-queue-response";
import { prisma } from "@/lib/prisma";
import { findUserIdsByNormalizedEmail } from "@/lib/login-user-lookup";
import { logAuthFailure } from "@/lib/auth-logging";
import { registerSchema } from "@/lib/validation";
import { attachDeviceCookie, createSession } from "@/lib/auth";
import { isDuplicateEmailError } from "@/lib/registration-errors";
import { authRateLimitKey, consumeAuthProcessRateLimit, consumeAuthRateLimit, REGISTRATION_IP_RATE_LIMIT, REGISTRATION_RATE_LIMIT, REGISTRATION_UNKNOWN_ADDRESS_RATE_LIMIT, UNKNOWN_ADDRESS } from "@/lib/auth-rate-limit";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { clearEmailVerificationContext } from "@/lib/email-verification";
import { withSecurityTelemetry } from "@/lib/security-monitoring/runtime";
import { recordAcceptance } from "@/lib/legal-acceptance";
import { LEGAL_GATE_MESSAGES, TERMS_REQUIRED } from "@/lib/legal-gates";
import { SIGNUP_SIMPLE_TEXT } from "@/lib/signup-simple-text";

/** True when ANY account (customer, seller or admin) has this email: one probe of the unique index on lower(btrim(email)). */
async function emailHasAccount(email: string) {
  return (await findUserIdsByNormalizedEmail(prisma, email)).length > 0;
}

const noStore = { "Cache-Control": "no-store" };
const unavailable = () => NextResponse.json({ error: "Qeydiyyat xidməti hazırda əlçatan deyil. Bir az sonra yenidən cəhd edin." }, { status: 503, headers: noStore });
const tooMany = () => NextResponse.json({ error: SIGNUP_SIMPLE_TEXT.tooManyAttempts }, { status: 429, headers: noStore });
/**
 * The same answer for every existing account: its role, state and whether the typed password fits are never revealed,
 * and nobody is signed in to an existing account from here (that is the login's job, with its own limits).
 */
const emailTaken = () => NextResponse.json({ error: SIGNUP_SIMPLE_TEXT.emailTaken, code: "EMAIL_TAKEN" }, { status: 409, headers: noStore });

/**
 * SIGNUP-SIMPLE-1 (owner decision 2026-12-16): creates a CUSTOMER from e-mail + password and signs them in at once. No
 * code and no code e-mail; emailVerifiedAt stays empty. The rate limits come before the first account lookup.
 */
async function register(request: NextRequest) {
  let data: unknown;
  try {
    data = await readJsonCapped(request, JSON_BODY_LIMITS.small);
  } catch (error) {
    return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Sorğu məlumatları yanlışdır." }, { status: 400 });
  }

  const parsed = registerSchema.safeParse(data);
  if (!parsed.success) {
    const termsMissing = parsed.error.issues.some((issue) => issue.path[0] === "acceptTerms");
    return NextResponse.json(
      termsMissing
        ? { error: LEGAL_GATE_MESSAGES.registerTerms, code: TERMS_REQUIRED, details: parsed.error.flatten() }
        : { error: "Məlumatları yoxlayın.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const email = parsed.data.email.toLowerCase();
  if (!consumeAuthProcessRateLimit("registration", 120, 60_000)) {
    return tooMany();
  }
  try {
    const emailAllowed = await consumeAuthRateLimit(
      authRateLimitKey("registration", email),
      REGISTRATION_RATE_LIMIT.limit,
      REGISTRATION_RATE_LIMIT.windowMs,
    );
    const clientIp = trustedCloudflareClientIp(request.headers);
    // SPEED-AND-HARDEN-1: without a known address one wide shared limit counts (before: none).
    const addressLimit = clientIp ? REGISTRATION_IP_RATE_LIMIT : REGISTRATION_UNKNOWN_ADDRESS_RATE_LIMIT;
    const ipAllowed = await consumeAuthRateLimit(
      authRateLimitKey("registration", clientIp ? `ip:${clientIp}` : UNKNOWN_ADDRESS),
      addressLimit.limit,
      addressLimit.windowMs,
    );
    if (!emailAllowed || !ipAllowed) return tooMany();
  } catch (error) {
    logAuthFailure("customer_registration_rate_limit", error);
    return unavailable();
  }
  try {
    if (await emailHasAccount(email)) return emailTaken();
  } catch (error) {
    logAuthFailure("customer_registration_lookup", error);
    return unavailable();
  }
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  let user: { id: string };
  try {
    user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email, passwordHash, role: "CUSTOMER", emailVerifiedAt: null,
          // The name is asked at checkout (recipient) or on the profile page, not here.
          customerProfile: { create: {} },
          cart: { create: {} },
        },
        select: { id: true },
      });
      // Same transaction as the account: no account without its acceptance row, and no row without the account.
      await recordAcceptance(tx, { userId: created.id, document: "CUSTOMER_TERMS", source: "REGISTER_EMAIL" });
      return created;
    });
  } catch (error) {
    if (isDuplicateEmailError(error)) return emailTaken(); // a parallel request created it first
    logAuthFailure("customer_registration_create", error);
    return NextResponse.json({ error: "Qeydiyyatı tamamlamaq mümkün olmadı. Bir az sonra yenidən cəhd edin." }, { status: 503, headers: noStore });
  }

  try {
    const session = await createSession(user.id);
    const response = NextResponse.json({ registered: true, signedIn: true }, { status: 201, headers: noStore });
    response.cookies.set(session);
    attachDeviceCookie(response, session); // DEVICES-1
    await clearEmailVerificationContext(response);
    return response;
  } catch (error) {
    // The account exists: the form asks the person to sign in.
    logAuthFailure("customer_registration_session", error);
    return NextResponse.json({ registered: true, signedIn: false }, { status: 201, headers: noStore });
  }
}

const handlePOST = answerWhenPasswordQueueIsFull(register, "Qeydiyyat xidməti hazırda əlçatan deyil. Bir az sonra yenidən cəhd edin.");

/** Security Center telemetry: status and duration counted under "auth.register" (never affects the response). */
export const POST = withSecurityTelemetry("auth.register", handlePOST);
