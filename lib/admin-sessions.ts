import { prisma } from "@/lib/prisma";
import { SESSION_END } from "@/lib/staff-devices-text";

export type AdminSessionView = {
  id: string;
  createdAt: Date;
  lastSeenAt: Date | null;
  expiresAt: Date;
  ipMasked: string | null;
  userAgent: string | null;
  current: boolean;
};

/** Active (not revoked, not expired) sessions of one admin, newest activity first. */
export async function listActiveSessions(userId: string, currentSessionId: string | null): Promise<AdminSessionView[]> {
  const rows = await prisma.authSession.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: 50,
    select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, ipMasked: true, userAgent: true },
  });
  return rows.map((row) => ({ ...row, current: row.id === currentSessionId }));
}

/** Only a short prefix of a session id is written to the audit log. */
export function sessionReference(sessionId: string) {
  return sessionId.slice(0, 8);
}

// ADMIN-ACTIONS-FIX-1 (F14): each revoke and its audit row are written in ONE transaction (before: two statements, so
// a failed audit write left an unaudited revoke). Same where-clauses, action names and metadata as before.
export async function revokeOwnSession(userId: string, sessionId: string, currentSessionId: string | null) {
  if (sessionId === currentSessionId) return { revoked: 0, reason: "current" as const };
  const count = await prisma.$transaction(async (tx) => {
    const result = await tx.authSession.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: SESSION_END.self } });
    if (result.count) {
      await tx.auditLog.create({ data: { actorId: userId, action: "ADMIN_SESSION_REVOKED", entityType: "AuthSession", entityId: sessionReference(sessionId), metadata: { scope: "single" } } });
    }
    return result.count;
  });
  return { revoked: count, reason: count ? null : "not-found" as const };
}

export async function revokeOtherOwnSessions(userId: string, currentSessionId: string | null, reason: "manual" | "2fa-enrolled") {
  return prisma.$transaction(async (tx) => {
    // The same rows lib/auth.ts revokeUserSessions revokes, on the transaction client.
    const revoked = (await tx.authSession.updateMany({
      where: { userId, revokedAt: null, ...(currentSessionId ? { id: { not: currentSessionId } } : {}) },
      // ADMIN-STAFF-3: the admin closed their own sessions ("Özü çıxıb").
      data: { revokedAt: new Date(), revokedReason: SESSION_END.self },
    })).count;
    await tx.auditLog.create({ data: { actorId: userId, action: "ADMIN_SESSIONS_REVOKED", entityType: "User", entityId: userId, metadata: { scope: currentSessionId ? "others" : "all", reason, count: revoked } } });
    return revoked;
  });
}
