import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { csrfRejection } from "@/lib/csrf";
import { priorityBcrypt as bcrypt } from "@/lib/password-hash";
import { z } from "zod";
import { attachDeviceCookie, createSession, currentUser, DeviceBlockedError } from "@/lib/auth";
import { DEVICES_1_TEXT } from "@/lib/devices-text";
import { prisma } from "@/lib/prisma";
import { enqueueEmail } from "@/lib/email-outbox";
import { consumeAuthRateLimit, PASSWORD_CHECK_RATE_LIMIT, passwordCheckRateLimitKey } from "@/lib/auth-rate-limit";
import { checkCurrentPassword } from "@/lib/password-check";
import { SESSION_END } from "@/lib/staff-devices-text";

const schema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(12).max(128) });

export async function PATCH(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Giriş tələb olunur" }, { status: 401 });
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Yanlış JSON" }, { status: 400 }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success || parsed.data.newPassword === parsed.data.currentPassword) return NextResponse.json({ error: "Şifrə məlumatlarını yoxlayın; yeni şifrə ən azı 12 simvol olmalı və köhnədən fərqlənməlidir" }, { status: 422 });
  const record = await prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true, passwordAuthEnabled: true } });
  if (!record?.passwordAuthEnabled) return NextResponse.json({ error: "Bu hesab Google ilə idarə olunur. Dəyişiklik üçün Google hesabınızdan istifadə edin." }, { status: 409 });
  // SEC-FIX-1 L3: the attempt is counted before bcrypt, so a stolen session cannot guess the password without limit.
  const check = await checkCurrentPassword({
    consumeAttempt: () => consumeAuthRateLimit(passwordCheckRateLimitKey("password-change", user.id), PASSWORD_CHECK_RATE_LIMIT.limit, PASSWORD_CHECK_RATE_LIMIT.windowMs),
    compare: () => bcrypt.compare(parsed.data.currentPassword, record.passwordHash),
  });
  if (check === "rate-limited") return NextResponse.json({ error: "Çox sayda cəhd edildi. Bir müddət sonra yenidən yoxlayın." }, { status: 429, headers: { "Cache-Control": "no-store" } });
  if (check === "invalid") return NextResponse.json({ error: "Cari şifrə yanlışdır" }, { status: 400 });
  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await prisma.$transaction(async (transaction) => {
    // ADMIN-STAFF-3: own password change = the person ended the other sessions ("Özü çıxıb").
    await transaction.authSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: SESSION_END.self } });
    const updated = await transaction.user.update({ where: { id: user.id }, data: { passwordHash }, select: { id: true, email: true, updatedAt: true } });
    if (user.role === "ADMIN") await transaction.auditLog.create({ data: { actorId: user.id, action: "PASSWORD_CHANGE", entityType: "User", entityId: user.id } });
    await enqueueEmail(transaction, { eventKey: `account-security:${updated.id}:${updated.updatedAt.toISOString()}`, recipient: updated.email, template: "ACCOUNT_SECURITY", payload: {} });
  });
  const response = NextResponse.json({ ok: true, message: "Şifrə yeniləndi və digər aktiv sessiyalar bağlandı." });
  let session: Awaited<ReturnType<typeof createSession>>;
  try { session = await createSession(user.id); }
  catch (error) {
    // ADMIN-STAFF-1: this browser was blocked in the same moment. The password is changed; the browser stays signed out.
    if (!(error instanceof DeviceBlockedError)) throw error;
    return NextResponse.json({ error: DEVICES_1_TEXT.loginBlocked }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  response.cookies.set(session);
  attachDeviceCookie(response, session); // DEVICES-1
  return response;
}
