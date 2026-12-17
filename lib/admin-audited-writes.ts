/**
 * ADMIN-3-SAFETY-1: admin writes whose audit row used to be written AFTER the change, outside any transaction (a failed
 * audit write left an unaudited change). Each function now runs the change and its audit row in ONE transaction, so
 * either both are saved or neither. Action names, entity types, entity ids and metadata are exactly as before
 * (app/api/admin/[...resource]/route.ts), so the audit log and the security summary read the same rows.
 */

type AuditRow = { actorId: string; action: string; entityType: string; entityId: string; metadata?: Record<string, unknown> };
type UserStatusRow = { id: string; isActive: boolean; role: string };
/** The parts of a Prisma transaction client these writes use. */
export type AuditedWriteTx = {
  auditLog: { create(args: { data: AuditRow }): Promise<unknown> };
  user: {
    updateMany(args: { where: { id: string; role: { in: string[] }; isActive: boolean }; data: { isActive: boolean } }): Promise<{ count: number }>;
    findFirst(args: { where: { id: string; role: { in: string[] } }; select: { id: true; isActive: true; role: true } }): Promise<UserStatusRow | null>;
  };
  authSession: { updateMany(args: { where: { userId: string; revokedAt: null }; data: { revokedAt: Date } }): Promise<{ count: number }> };
  brand: { update(args: { where: { id: string }; data: { name: string } }): Promise<unknown> };
  city: { update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown> };
  supportTicket: {
    updateMany(args: { where: { id: string; status: { not: string } }; data: { status: string } }): Promise<{ count: number }>;
    findUnique(args: { where: { id: string }; select: { id: true; status: true } }): Promise<{ id: string; status: string } | null>;
  };
};
export type AuditedWriteDb = { $transaction<T>(run: (tx: AuditedWriteTx) => Promise<T>): Promise<T> };

const MANAGED_USER_ROLES = ["CUSTOMER", "VENDOR"];

export type UserStatusOutcome =
  | { kind: "UPDATED"; item: UserStatusRow; sessionsRevoked: number }
  | { kind: "UNCHANGED"; item: UserStatusRow }
  | { kind: "NOT_FOUND" }
  | { kind: "SELF" };

/**
 * Customer / seller account activate or deactivate (audit USER_ACTIVATE / USER_DEACTIVATE on User).
 * ADMIN-ACTIONS-FIX-1 (F1 + F8): only CUSTOMER / VENDOR accounts; an admin never changes his own account here. The row
 * is written (compare-and-set on the current value) and audited only when the value really changes, so a repeated or
 * stale click writes nothing. Deactivating also ends every open session of that user in the same transaction, so a
 * later re-activation does not bring old browser cookies back to life.
 */
export async function setUserActiveAudited(db: AuditedWriteDb, adminId: string, userId: string, isActive: boolean, roles: readonly string[] = MANAGED_USER_ROLES): Promise<UserStatusOutcome> {
  if (userId === adminId) return { kind: "SELF" };
  // ADMIN-STAFF-2: `roles` can only narrow the list; an ADMIN account is never a target here.
  const managed = MANAGED_USER_ROLES.filter((role) => roles.includes(role));
  return db.$transaction(async (tx) => {
    const changed = await tx.user.updateMany({ where: { id: userId, role: { in: managed }, isActive: !isActive }, data: { isActive } });
    const item = await tx.user.findFirst({ where: { id: userId, role: { in: managed } }, select: { id: true, isActive: true, role: true } });
    if (!item) return { kind: "NOT_FOUND" as const };
    if (!changed.count) return { kind: "UNCHANGED" as const, item };
    const sessionsRevoked = isActive ? 0 : (await tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })).count;
    await tx.auditLog.create({ data: { actorId: adminId, action: isActive ? "USER_ACTIVATE" : "USER_DEACTIVATE", entityType: "User", entityId: userId, metadata: { previousIsActive: !isActive, nextIsActive: isActive, sessionsRevoked } } });
    return { kind: "UPDATED" as const, item, sessionsRevoked };
  });
}

/** Brand rename (audit UPDATE on Brand). */
export function renameBrandAudited(db: AuditedWriteDb, adminId: string, brandId: string, name: string) {
  return db.$transaction(async (tx) => {
    const item = await tx.brand.update({ where: { id: brandId }, data: { name } });
    await tx.auditLog.create({ data: { actorId: adminId, action: "UPDATE", entityType: "Brand", entityId: brandId } });
    return item;
  });
}

/** City name / slug / country code / active change (audit UPDATE on City). `data` is the update as built by the route. */
export function updateCityAudited(db: AuditedWriteDb, adminId: string, cityId: string, auditEntityId: string, data: Record<string, unknown>) {
  return db.$transaction(async (tx) => {
    const item = await tx.city.update({ where: { id: cityId }, data });
    await tx.auditLog.create({ data: { actorId: adminId, action: "UPDATE", entityType: "City", entityId: auditEntityId } });
    return item;
  });
}

export type TicketStatusOutcome = { kind: "UPDATED" | "UNCHANGED"; item: { id: string; status: string } } | { kind: "NOT_FOUND" };

/**
 * Support ticket status (audit TICKET_<STATUS> on SupportTicket).
 * ADMIN-ACTIONS-FIX-1 (F8): compare-and-set; saving the status the ticket already has writes nothing and no audit row.
 */
export function setTicketStatusAudited(db: AuditedWriteDb, adminId: string, ticketId: string, status: string): Promise<TicketStatusOutcome> {
  return db.$transaction(async (tx) => {
    const changed = await tx.supportTicket.updateMany({ where: { id: ticketId, status: { not: status } }, data: { status } });
    const item = await tx.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true, status: true } });
    if (!item) return { kind: "NOT_FOUND" as const };
    if (!changed.count) return { kind: "UNCHANGED" as const, item };
    await tx.auditLog.create({ data: { actorId: adminId, action: `TICKET_${status}`, entityType: "SupportTicket", entityId: ticketId } });
    return { kind: "UPDATED" as const, item };
  });
}
