import { randomUUID } from "node:crypto";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { logAuthFailure } from "@/lib/auth-logging";
import { authRateLimitKey, consumeAuthRateLimit, PASSWORD_RESET_IP_RATE_LIMIT, PASSWORD_RESET_RATE_LIMIT, PASSWORD_RESET_UNKNOWN_ADDRESS_RATE_LIMIT, UNKNOWN_ADDRESS } from "@/lib/auth-rate-limit";
import { rateLimitedResponse } from "@/lib/rate-limit-response";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { prisma } from "@/lib/prisma";
import { findUserIdsByNormalizedEmail } from "@/lib/login-user-lookup";
import { generatePasswordResetToken, getPublicAppUrl, hashPasswordResetToken, PASSWORD_RESET_TTL_MS } from "@/lib/password-reset";
import { enqueueEmail } from "@/lib/email-outbox";
import { withSecurityTelemetry } from "@/lib/security-monitoring/runtime";

const schema = z.object({ email: z.string().trim().email().max(254) });
const genericResponse = {
  message: "Əgər bu ünvan şifrə ilə qorunan aktiv BAGATI hesabına aiddirsə, bərpa məktubu göndəriləcək. Google ilə yaradılmış və şifrə girişi bağlı olan hesablar Google girişi ilə istifadə olunur.",
};

async function handlePOST(request: NextRequest) {
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.small); }
  catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Sorğu məlumatları yanlışdır." }, { status: 400, headers: { "Cache-Control": "no-store" } }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "E-poçt ünvanını yoxlayın." }, { status: 400, headers: { "Cache-Control": "no-store" } });

  const email = parsed.data.email.trim().toLowerCase();
  try {
    const publicUrl = getPublicAppUrl();
    // SPEED-AND-HARDEN-1: one person must not make us write to many customers. Counted for every request, so the answer says
    // nothing about an account; before the e-mail's own limit, so a refused request does not use up somebody else's.
    const clientIp = trustedCloudflareClientIp(request.headers);
    const addressLimit = clientIp ? PASSWORD_RESET_IP_RATE_LIMIT : PASSWORD_RESET_UNKNOWN_ADDRESS_RATE_LIMIT;
    if (!await consumeAuthRateLimit(authRateLimitKey("password-reset", clientIp ? `ip:${clientIp}` : UNKNOWN_ADDRESS), addressLimit.limit, addressLimit.windowMs)) return rateLimitedResponse(addressLimit.windowMs / 1000);
    const rateKey = authRateLimitKey("password-reset", email);
    if (!await consumeAuthRateLimit(rateKey, PASSWORD_RESET_RATE_LIMIT.limit, PASSWORD_RESET_RATE_LIMIT.windowMs)) {
      return NextResponse.json(genericResponse, { status: 202, headers: { "Cache-Control": "no-store" } });
    }
    // Index probe on lower(btrim(email)) (SCALE-FIX-3, A8 follow-up; was an ILIKE scan), then the active user by id.
    const [userId] = await findUserIdsByNormalizedEmail(prisma, email);
    const user = userId ? await prisma.user.findFirst({
      where: { id: userId, isActive: true },
      select: { id: true, email: true, passwordAuthEnabled: true },
    }) : null;
    if (!user || !user.passwordAuthEnabled) return NextResponse.json(genericResponse, { status: 202, headers: { "Cache-Control": "no-store" } });

    const token = generatePasswordResetToken();
    const tokenHash = hashPasswordResetToken(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);
    await prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw(Prisma.sql`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`);
      await transaction.$executeRaw(Prisma.sql`DELETE FROM "PasswordResetToken" WHERE "expiresAt" < ${now}`);
      await transaction.$executeRaw(Prisma.sql`
        DELETE FROM "PasswordResetToken" WHERE "userId" = ${user.id}
      `);
      await transaction.$executeRaw(Prisma.sql`
        INSERT INTO "PasswordResetToken" ("id", "userId", "tokenHash", "expiresAt", "createdAt")
        VALUES (${randomUUID()}, ${user.id}, ${tokenHash}, ${expiresAt}, ${now})
      `);
      await enqueueEmail(transaction, {
        eventKey: `password-reset:${user.id}:${tokenHash}`,
        recipient: user.email,
        template: "PASSWORD_RESET",
        payload: { tokenHash, expiresAt: expiresAt.toISOString(), resetUrl: `${publicUrl}/reset-password#token=${encodeURIComponent(token)}` },
      });
    });
    return NextResponse.json(genericResponse, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logAuthFailure("password_reset_request", error);
    return NextResponse.json({ error: "Sorğunu emal etmək mümkün olmadı. Bir az sonra yenidən cəhd edin." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

/** Security Center telemetry: status and duration counted under "auth.password-reset" (never affects the response). */
export const POST = withSecurityTelemetry("auth.password-reset", handlePOST);
