/**
 * ADMIN-STAFF-2: what the owner does with staff accounts, and the one-time set-up link. No request objects here: the routes
 * (app/api/admin/staff, app/api/admin/setup) check who asks; every function runs in ONE transaction with its audit row.
 *  - The target is always locked first and must be a staff row: the OWNER can never be a target (the database refuses too).
 *  - The link's token is 32 random bytes; only its SHA-256 is stored, with an end time (24 h). Using it clears the hash in
 *    one conditional UPDATE, so two people can never both use it. A new link replaces the old one.
 *  - A new link for an existing person is a full restart (forgotten password, lost phone): password sign-in off, 2-step
 *    login and recovery codes removed, reset links removed, every session closed.
 *  - Nothing is ever deleted from User: a blocked person stays in the list and in the audit log.
 */
import { randomBytes } from "node:crypto";
import { generatePasswordResetToken, hashPasswordResetToken } from "@/lib/password-reset";
import { parseStaffSections, STAFF_LEVELS, type StaffLevel } from "@/lib/admin-sections";
import { STAFF_AUDIT } from "@/lib/staff-text";
import { SESSION_END, type SessionEndReason } from "@/lib/staff-devices-text";

export const STAFF_LINK_TTL_MS = 24 * 60 * 60 * 1000;
export const STAFF_NAME_MAX = 100;

/* eslint-disable @typescript-eslint/no-explicit-any -- a Prisma transaction client, or an in-memory stand-in in tests */
type Tx = any;
export type StaffDb = { $transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> };
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Not a bcrypt hash, so no password ever matches it; sign-in is off as well (passwordAuthEnabled = false). */
const unusablePassword = () => `!${randomBytes(24).toString("base64url")}`;
const newLink = (now: Date) => {
  const token = generatePasswordResetToken();
  return { token, data: { setupTokenHash: hashPasswordResetToken(token), setupExpiresAt: new Date(now.getTime() + STAFF_LINK_TTL_MS), setupUsedAt: null } };
};
const isUniqueError = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");

export function parseStaffInput(input: { name?: unknown; level?: unknown; sections?: unknown }): { name: string; level: StaffLevel; sections: string[] } | null {
  const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim() : "";
  const level = STAFF_LEVELS.find((value) => value === input.level);
  const sections = parseStaffSections(input.sections);
  return name.length >= 2 && name.length <= STAFF_NAME_MAX && level && sections ? { name, level, sections } : null;
}

/** The staff row, locked, or null for an unknown account and for the OWNER. */
async function lockStaff(tx: Tx, userId: string): Promise<{ level: StaffLevel; sections: string[]; displayName: string | null; user: { isActive: boolean; role: string } } | null> {
  await tx.$queryRaw`SELECT "userId" FROM "AdminStaff" WHERE "userId" = ${userId} FOR UPDATE`;
  const row = await tx.adminStaff.findUnique({ where: { userId }, select: { level: true, sections: true, displayName: true, user: { select: { isActive: true, role: true } } } });
  return row && row.level !== "OWNER" && row.user.role === "ADMIN" ? row : null;
}
const audit = (tx: Tx, actorId: string, action: string, userId: string, metadata: Record<string, unknown> = {}) =>
  tx.auditLog.create({ data: { actorId, action, entityType: "User", entityId: userId, metadata } });
/** ADMIN-STAFF-3: `reason` = who ended the sessions (OWNER: block / new link; SELF: the person's own set-up). */
const closeSessions = (tx: Tx, userId: string, now: Date, reason: SessionEndReason) => tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now, revokedReason: reason } });

export type CreateStaffResult = { ok: true; userId: string; token: string } | { ok: false; reason: "email-taken" | "owner-2fa" };

/** `email` is validated, trimmed and lower-cased. An address that has any account (customer, seller, admin) is refused. */
export async function createStaff(db: StaffDb, input: { ownerId: string; email: string; name: string; level: StaffLevel; sections: string[]; now?: Date }): Promise<CreateStaffResult> {
  const now = input.now ?? new Date();
  try {
    return await db.$transaction(async (tx) => {
      const own = await tx.adminTwoFactor.findUnique({ where: { userId: input.ownerId }, select: { enrolledAt: true } });
      if (!own?.enrolledAt) return { ok: false, reason: "owner-2fa" } as const;
      const taken: unknown[] = await tx.$queryRaw`SELECT "id" FROM "User" WHERE lower(btrim("email")) = ${input.email} LIMIT 1`;
      if (taken.length) return { ok: false, reason: "email-taken" } as const;
      const link = newLink(now);
      const user = await tx.user.create({ data: { email: input.email, passwordHash: unusablePassword(), passwordAuthEnabled: false, role: "ADMIN" }, select: { id: true } });
      await tx.adminStaff.create({ data: { userId: user.id, level: input.level, sections: input.sections, displayName: input.name, createdById: input.ownerId, ...link.data } });
      await audit(tx, input.ownerId, STAFF_AUDIT.created, user.id, { level: input.level, sections: input.sections });
      return { ok: true, userId: user.id, token: link.token } as const;
    });
  } catch (error) {
    if (isUniqueError(error)) return { ok: false, reason: "email-taken" };
    throw error;
  }
}

/** Name, level and ticks. Works on the person's next request (rights are read every time). */
export function updateStaff(db: StaffDb, input: { ownerId: string; userId: string; name: string; level: StaffLevel; sections: string[] }): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const row = await lockStaff(tx, input.userId);
    if (!row) return false;
    const same = row.level === input.level && row.displayName === input.name && JSON.stringify(row.sections) === JSON.stringify(input.sections);
    if (same) return true;
    await tx.adminStaff.update({ where: { userId: input.userId }, data: { level: input.level, sections: input.sections, displayName: input.name } });
    await audit(tx, input.ownerId, STAFF_AUDIT.accessChanged, input.userId, { previousLevel: row.level, level: input.level, previousSections: row.sections, sections: input.sections });
    return true;
  });
}

/** A fresh link; null for an unknown, owner or blocked account. */
export function replaceStaffLink(db: StaffDb, input: { ownerId: string; userId: string; now?: Date }): Promise<string | null> {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const row = await lockStaff(tx, input.userId);
    if (!row || !row.user.isActive) return null;
    const link = newLink(now);
    await tx.adminStaff.update({ where: { userId: input.userId }, data: link.data });
    await tx.user.update({ where: { id: input.userId }, data: { passwordHash: unusablePassword(), passwordAuthEnabled: false } });
    await tx.adminRecoveryCode.deleteMany({ where: { userId: input.userId } });
    await tx.adminTwoFactor.deleteMany({ where: { userId: input.userId } });
    await tx.passwordResetToken.deleteMany({ where: { userId: input.userId } });
    const { count } = await closeSessions(tx, input.userId, now, SESSION_END.owner);
    await audit(tx, input.ownerId, STAFF_AUDIT.linkCreated, input.userId, { sessionsRevoked: count });
    return link.token;
  });
}

/** Block: no sign-in, no session, no link. Unblock: the old password and 2-step login work again (or make a new link). */
export function setStaffBlocked(db: StaffDb, input: { ownerId: string; userId: string; blocked: boolean; now?: Date }): Promise<boolean> {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const row = await lockStaff(tx, input.userId);
    if (!row) return false;
    if (row.user.isActive !== input.blocked) return true;
    await tx.user.update({ where: { id: input.userId }, data: { isActive: !input.blocked } });
    let sessionsRevoked = 0;
    if (input.blocked) {
      await tx.adminStaff.update({ where: { userId: input.userId }, data: { setupTokenHash: null, setupExpiresAt: null } });
      await tx.passwordResetToken.deleteMany({ where: { userId: input.userId } });
      sessionsRevoked = (await closeSessions(tx, input.userId, now, SESSION_END.owner)).count;
    }
    await audit(tx, input.ownerId, input.blocked ? STAFF_AUDIT.blocked : STAFF_AUDIT.unblocked, input.userId, input.blocked ? { sessionsRevoked } : {});
    return true;
  });
}

type SetupRow = { userId: string; level: string; setupUsedAt: Date | null; setupExpiresAt: Date | null; user: { isActive: boolean; role: string } } | null;
export type SetupReader = { adminStaff: { findUnique(args: unknown): Promise<unknown> } };

/** The account a link still opens, or null (unknown, used, replaced, expired, blocked; never the OWNER). */
export async function findStaffSetup(db: SetupReader, token: unknown, now = new Date()): Promise<{ userId: string } | null> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = await db.adminStaff.findUnique({ where: { setupTokenHash: hashPasswordResetToken(token) }, select: { userId: true, level: true, setupUsedAt: true, setupExpiresAt: true, user: { select: { isActive: true, role: true } } } }) as SetupRow;
  if (!row || row.level === "OWNER" || row.setupUsedAt || !row.setupExpiresAt || row.setupExpiresAt <= now || !row.user.isActive || row.user.role !== "ADMIN") return null;
  return { userId: row.userId };
}

/** Uses the link up and stores the person's own password. False when the link stopped working in the meantime. */
export function completeStaffSetup(db: StaffDb, input: { token: string; userId: string; passwordHash: string; now?: Date }): Promise<boolean> {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const used = await tx.adminStaff.updateMany({
      where: { userId: input.userId, setupTokenHash: hashPasswordResetToken(input.token), setupUsedAt: null, setupExpiresAt: { gt: now }, level: { not: "OWNER" }, user: { isActive: true, role: "ADMIN" } },
      data: { setupTokenHash: null, setupUsedAt: now },
    });
    if (used.count !== 1) return false;
    await tx.user.update({ where: { id: input.userId }, data: { passwordHash: input.passwordHash, passwordAuthEnabled: true } });
    await tx.adminRecoveryCode.deleteMany({ where: { userId: input.userId } });
    await tx.adminTwoFactor.deleteMany({ where: { userId: input.userId } });
    await closeSessions(tx, input.userId, now, SESSION_END.self);
    await audit(tx, input.userId, STAFF_AUDIT.setupDone, input.userId);
    return true;
  });
}

export type StaffState = "active" | "waiting" | "expired" | "blocked";
export function staffState(row: { isActive: boolean; passwordAuthEnabled: boolean; setupExpiresAt: Date | null }, now: Date): StaffState {
  if (!row.isActive) return "blocked";
  if (row.passwordAuthEnabled) return "active";
  return row.setupExpiresAt && row.setupExpiresAt > now ? "waiting" : "expired";
}
