/**
 * ADMIN-STAFF-1: the level of an ADMIN account (table AdminStaff).
 *  - OWNER: the site owner, exactly one. The database refuses to delete, demote or switch off this account
 *    (migration 20261217120000_admin_staff), whatever the code does.
 *  - ADMIN / HELPER: staff. Closed by default: requireRole("ADMIN") lets only the OWNER through, so a page or route is
 *    open to staff only where it asks for them explicitly.
 *  - No row: an ADMIN account without any admin right.
 */
import type { AdminLevel } from "@prisma/client";

export type AdminStaffReader = { adminStaff: { findUnique(args: { where: { userId: string }; select: { level: true } }): Promise<{ level: AdminLevel } | null> } };

/** The stored level, or null when the account is not registered as owner or staff. Read on every request, never cached. */
export async function adminLevelOf(db: AdminStaffReader, userId: string): Promise<AdminLevel | null> {
  return (await db.adminStaff.findUnique({ where: { userId }, select: { level: true } }))?.level ?? null;
}
