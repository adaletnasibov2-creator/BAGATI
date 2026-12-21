import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { emailVerificationRequired } from "@/lib/email-verification";
import { adminAccessOf, adminLevelOf } from "@/lib/admin-staff";
import { mayUseSection, type AdminAccess, type AdminSectionKey, type SectionNeed } from "@/lib/admin-sections";
import { logAuthFailure } from "@/lib/auth-logging";
import { requestCookieSecure } from "@/lib/cookie-security";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { maskIpAddress } from "@/lib/admin-system-status";
import { adminMayUseSession, isAdmin2faRequired } from "@/lib/admin-2fa-policy";
import { isSessionIdleExpired, sessionClientFill, sessionTtlSeconds, shouldWriteLastSeen, summarizeUserAgent } from "@/lib/session-policy";
import { DEVICE_COOKIE, deviceCookie, deviceHashOf, newDeviceToken, readDeviceToken } from "@/lib/device-cookie";
import { SESSION_END } from "@/lib/staff-devices-text";
import { queueNewDeviceEmail, staffNewDevice, trustedCloudflareCountry } from "@/lib/staff-devices";
import { enqueueEmail } from "@/lib/email-outbox";
import type { Role } from "@prisma/client";

/** DEVICES-1: thrown by createSession when this browser is blocked for this account (nothing is created). */
export class DeviceBlockedError extends Error {
  constructor() { super("DEVICE_BLOCKED"); this.name = "DeviceBlockedError"; }
}

/**
 * DEVICES-1: the device cookie that belongs to a session cookie createSession returned. Kept beside the returned object
 * (not written through cookies().set, see createSession), so the caller can send both on the same Response.
 */
const deviceCookieBySession = new WeakMap<object, ReturnType<typeof deviceCookie>>();

/** DEVICES-1: sends the browser's device cookie with the session cookie (call after response.cookies.set(session)). */
export function attachDeviceCookie(response: { cookies: { set(cookie: ReturnType<typeof deviceCookie>): unknown } }, session: object) {
  const cookie = deviceCookieBySession.get(session);
  if (cookie) response.cookies.set(cookie);
}

export const AUTH_SESSION_COOKIE = "bagati_session";
/** Longest session lifetime (non-admin roles). Admin sessions use ADMIN_SESSION_TTL_SECONDS (12 hours). */
const SESSION_TTL_SECONDS = sessionTtlSeconds("CUSTOMER");
function secret() { const value = process.env.SESSION_SECRET; if (!value || value.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters"); return new TextEncoder().encode(value); }
function cookieOptions(maxAge = SESSION_TTL_SECONDS, secure = process.env.NODE_ENV === "production") {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
    // Max-Age=0 is dropped when Next re-parses Set-Cookie. A past Expires still deletes the cookie.
    ...(maxAge <= 0 ? { expires: new Date(0) } : {}),
  };
}

/** Session cookies are signed HS256 only; any other `alg` header is rejected before claims are read. */
export async function readSessionClaims(token: string) {
  const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"], issuer: "bagati", audience: "bagati-session" });
  if (typeof payload.sub !== "string" || typeof payload.jti !== "string") return null;
  return { userId: payload.sub, sessionId: payload.jti };
}

async function revokeCookieSession(token?: string) {
  if (!token) return;
  let claims: Awaited<ReturnType<typeof readSessionClaims>> = null;
  try {
    claims = await readSessionClaims(token);
  } catch { /* Invalid/expired cookies are still cleared during login and logout. */ }
  // ADMIN-STAFF-3: logout, or a new login in the same browser: the person ended it.
  if (claims) await prisma.authSession.updateMany({ where: { id: claims.sessionId, userId: claims.userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: SESSION_END.self } });
}

function sessionCookie(value: string, maxAge = SESSION_TTL_SECONDS, secure?: boolean) {
  return { name: AUTH_SESSION_COOKIE, value, ...cookieOptions(maxAge, secure) };
}

/**
 * Masked IP and short browser summary for the session lists; never the full User-Agent. DEVICES-2 (R4): also the full
 * IP, only from the trusted Cloudflare header (shown to admins only after the audited reveal; cleared after 30 days).
 */
/** ADMIN-STAFF-3: Cloudflare's country of this request (trusted Cloudflare IP only), else null. */
async function sessionCountry(): Promise<string | null> {
  try { return trustedCloudflareCountry(await headers()); } catch { return null; }
}

async function sessionClientMetadata() {
  try {
    const list = await headers();
    const ip = trustedCloudflareClientIp(list);
    return { ipMasked: ip ? maskIpAddress(ip) : null, ipFull: ip ?? null, userAgent: summarizeUserAgent(list.get("user-agent")) };
  } catch {
    return { ipMasked: null, ipFull: null, userAgent: null };
  }
}

/**
 * Creates a new session and revokes the session currently held by this browser.
 * The cookie is returned instead of being written with cookies().set: Next merges
 * that store before response cookies and drops Max-Age=0 when it re-parses Set-Cookie.
 * Callers must set the returned cookie on the Response they actually send.
 * Lifetime depends on the role: 12 hours for ADMIN, 7 days otherwise.
 * DEVICES-1: throws DeviceBlockedError (before creating anything) when this browser is blocked for this account.
 */
export async function createSession(userId: string) {
  const cookieStore = await cookies();
  const account = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  const role: Role = account?.role ?? "CUSTOMER";
  const ttlSeconds = sessionTtlSeconds(role);
  const sessionId = randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const token = await new SignJWT({ sub: userId, jti: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("bagati")
    .setAudience("bagati-session")
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(secret());
  // DEVICES-1: this browser's device cookie (a new one when it has none). A blocked device of this account gets no session.
  const existingDevice = readDeviceToken(cookieStore.get(DEVICE_COOKIE)?.value);
  const deviceToken = existingDevice ?? newDeviceToken();
  const deviceHash = deviceHashOf(deviceToken);
  if (existingDevice && await prisma.deviceBlock.findFirst({ where: { userId, deviceHash, unblockedAt: null }, select: { id: true } })) throw new DeviceBlockedError();
  // DEVICES-1: browser summary, masked IP and first activity for every role (before: admin only). The 2-hour idle
  // timeout stays admin-only (isSessionIdleExpired).
  const activity = { lastSeenAt: now, ...(await sessionClientMetadata()) };
  // ADMIN-STAFF-3 (ADMIN accounts only; other roles write exactly what they wrote before): the login's country and whether
  // it is a staff login from a never-seen device (the owner's alert). Neither can fail or block the login.
  const staffFacts = role === "ADMIN" ? { country: await sessionCountry(), newDevice: await staffNewDevice(prisma, { userId, deviceHash }) } : null;
  await prisma.authSession.create({ data: { id: sessionId, userId, expiresAt, deviceHash, ...activity, ...(staffFacts ?? {}) } });
  // The owner's e-mail goes to the outbox after the session exists and is never awaited here: a slow or failing outbox
  // write cannot delay or fail the login (the panel alert does not depend on it).
  if (staffFacts?.newDevice) void queueNewDeviceEmail(prisma, enqueueEmail, { sessionId }).catch((error) => logAuthFailure("staff_new_device_email", error));
  await revokeCookieSession(cookieStore.get(AUTH_SESSION_COOKIE)?.value);
  const secure = await requestCookieSecure();
  const session = sessionCookie(token, ttlSeconds, secure);
  deviceCookieBySession.set(session, deviceCookie(deviceToken, secure));
  return session;
}

export async function currentUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(AUTH_SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const claims = await readSessionClaims(token);
    if (!claims) return null;
    const session = await prisma.authSession.findUnique({ where: { id: claims.sessionId }, select: { userId: true, expiresAt: true, revokedAt: true, createdAt: true, lastSeenAt: true, deviceHash: true, userAgent: true, ipMasked: true, ipFull: true } });
    const now = new Date();
    if (!session || session.userId !== claims.userId || session.revokedAt || session.expiresAt <= new Date()) return null;
    const user = await prisma.user.findUnique({
      where: { id: claims.userId, isActive: true },
      select: { id: true, email: true, role: true, emailVerifiedAt: true, customerProfile: { select: { firstName: true, lastName: true } }, vendorProfile: { select: { displayName: true } }, adminTwoFactor: { select: { enrolledAt: true } } },
    });
    if (!user || emailVerificationRequired(user.role, user.emailVerifiedAt)) return null;
    if (user.role === "ADMIN") {
      if (isSessionIdleExpired({ role: user.role, lastSeenAt: session.lastSeenAt, createdAt: session.createdAt, now })) {
        await prisma.authSession.updateMany({ where: { id: claims.sessionId, revokedAt: null }, data: { revokedAt: now, revokedReason: SESSION_END.expired } });
        return null;
      }
      // With BAGATI_ADMIN_2FA_REQUIRED=true an admin without 2FA cannot use any admin page or API, even with an older session.
      if (!adminMayUseSession({ required: isAdmin2faRequired(), enrolled: Boolean(user.adminTwoFactor?.enrolledAt) })) return null;
      // ADMIN-STAFF-1: the block is checked on every admin request, so a session created in the same moment as the block
      // does not survive it.
      if (session.deviceHash && await prisma.deviceBlock.findFirst({ where: { userId: user.id, deviceHash: session.deviceHash, unblockedAt: null }, select: { id: true } })) {
        // ADMIN-STAFF-3: only the owner blocks admin devices.
        await prisma.authSession.updateMany({ where: { id: claims.sessionId, revokedAt: null }, data: { revokedAt: now, revokedReason: SESSION_END.owner } });
        return null;
      }
    }
    // DEVICES-1: a session from before DEVICES-1 (no device hash) is linked once to the device cookie the middleware
    // gave its browser; from then on it is a normal device (can be blocked). Should that device be blocked for this
    // account, the session ends here.
    let linkHash: string | null = null;
    if (!session.deviceHash) {
      const deviceToken = readDeviceToken(cookieStore.get(DEVICE_COOKIE)?.value);
      if (deviceToken) {
        const deviceHash = deviceHashOf(deviceToken);
        if (await prisma.deviceBlock.findFirst({ where: { userId: user.id, deviceHash, unblockedAt: null }, select: { id: true } })) {
          await prisma.authSession.updateMany({ where: { id: claims.sessionId, revokedAt: null }, data: { revokedAt: now } });
          return null;
        }
        linkHash = deviceHash;
      }
    }
    // DEVICES-1: last activity for every role (before: admin only), written at most every 5 minutes per session.
    // DEVICES-2 (R2): the same single write links an old session (only while its hash is still empty) and fills the
    // browser summary / masked IP it lacks, from this request. No extra read: the fields come with the session above.
    // R4: the full IP follows the device (replaced when the trusted IP changed), at most as often as this write.
    const writeSeen = shouldWriteLastSeen(session.lastSeenAt, now);
    if (writeSeen || linkHash) {
      const fill = sessionClientFill(session, await sessionClientMetadata());
      await prisma.authSession.updateMany({
        where: { id: claims.sessionId, revokedAt: null, ...(linkHash ? { deviceHash: null } : {}) },
        data: { ...(writeSeen ? { lastSeenAt: now } : {}), ...fill, ...(linkHash ? { deviceHash: linkHash } : {}) },
      });
    }
    const displayName = user.role === "VENDOR"
      ? user.vendorProfile?.displayName
      : [user.customerProfile?.firstName, user.customerProfile?.lastName].filter(Boolean).join(" ");
    return { id: user.id, email: user.email, role: user.role, displayName: displayName || user.email };
  } catch { return null; }
}
/**
 * The signed-in user when the role fits, else null. ADMIN-STAFF-1: an ADMIN account passes only as the OWNER (closed by
 * default for staff; no row, or a failed read, is "no").
 */
export async function requireRole(...roles: Role[]) {
  const user = await currentUser();
  if (!user || !roles.includes(user.role)) return null;
  if (user.role === "ADMIN") {
    try { if (await adminLevelOf(prisma, user.id) !== "OWNER") return null; }
    catch (error) { logAuthFailure("admin_level", error); return null; }
  }
  return user;
}
export type AdminAccount = NonNullable<Awaited<ReturnType<typeof currentUser>>> & { access: AdminAccess };

/**
 * ADMIN-STAFF-2: the signed-in owner or staff member with level and ticks, else null (not an admin, no AdminStaff row, staff
 * without 2-step login, or a failed read). It gives no right by itself: for pages about the person's OWN account only.
 */
export async function adminAccount(): Promise<AdminAccount | null> {
  const user = await currentUser();
  if (!user || user.role !== "ADMIN") return null;
  try {
    const access = await adminAccessOf(prisma, user.id);
    return access ? { ...user, access } : null;
  } catch (error) { logAuthFailure("admin_level", error); return null; }
}

/** The owner, or a staff member who has this tick; else null. Everything that does not ask this stays owner-only. */
export async function requireStaff(section: AdminSectionKey, need: SectionNeed): Promise<AdminAccount | null> {
  const account = await adminAccount();
  return account && mayUseSection(account.access, section, need) ? account : null;
}

/** Where a refused visitor of an admin page goes: staff to their start page (with "closed" note), everybody else to the login. */
export async function adminDeniedPath(): Promise<string> {
  return (await adminAccount()) ? "/admin?closed=1" : "/admin/login";
}
export async function requireStoreAccess(storeId: string) { const user = await currentUser(); if (!user || user.role !== "VENDOR") return null; const owned = await prisma.store.findFirst({ where: { id: storeId, vendor: { userId: user.id } }, select: { id: true } }); return owned ? { user, storeId: owned.id } : null; }
/** ADMIN-STAFF-1: is this browser blocked for the account? Asked before one-time data is created or shown. */
export async function isCurrentDeviceBlocked(userId: string): Promise<boolean> {
  const token = readDeviceToken((await cookies()).get(DEVICE_COOKIE)?.value);
  return Boolean(token && await prisma.deviceBlock.findFirst({ where: { userId, deviceHash: deviceHashOf(token), unblockedAt: null }, select: { id: true } }));
}
/** `secure` must match how the cookie was set, or browsers on plain-HTTP LAN pages refuse the deletion. */
export function expiredSessionCookie(secure?: boolean) {
  return sessionCookie("", 0, secure);
}

/** Id of the session this request is authenticated with, or null. Used to mark and protect the current session. */
export async function currentSessionId(): Promise<string | null> {
  const token = (await cookies()).get(AUTH_SESSION_COOKIE)?.value;
  if (!token) return null;
  try { return (await readSessionClaims(token))?.sessionId ?? null; } catch { return null; }
}

/** Revokes every active session of the user except `keepSessionId` (null revokes all). Returns the number revoked. */
export async function revokeUserSessions(userId: string, keepSessionId: string | null) {
  const result = await prisma.authSession.updateMany({
    where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) },
    data: { revokedAt: new Date() },
  });
  return result.count;
}

/** Revokes the database session only. The route expires bagati_session on its Response. */
export async function destroySession() {
  const cookieStore = await cookies();
  await revokeCookieSession(cookieStore.get(AUTH_SESSION_COOKIE)?.value);
}
