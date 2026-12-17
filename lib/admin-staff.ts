/**
 * ADMIN-STAFF-1 / -2: the access of an ADMIN account (table AdminStaff).
 *  - OWNER: the site owner, exactly one. The database refuses to delete, demote or switch off this account
 *    (migration 20261217120000_admin_staff), whatever the code does.
 *  - CEO / MANAGER / HELPER: staff. Closed by default: requireRole("ADMIN") lets only the OWNER through; a page or route is
 *    open to staff only where it asks requireStaff(section, need) (lib/admin-sections.ts).
 *  - 2-step login is part of the right: staff without it have no access at all, whatever the server settings say.
 *  - No row: an ADMIN account without any admin right.
 */
import type { AdminLevel } from "@prisma/client";
import type { AdminAccess } from "@/lib/admin-sections";

export type AdminStaffReader = { adminStaff: { findUnique(args: { where: { userId: string }; select: { level: true } }): Promise<{ level: AdminLevel } | null> } };

/** The stored level, or null when the account is not registered as owner or staff. Read on every request, never cached. */
export async function adminLevelOf(db: AdminStaffReader, userId: string): Promise<AdminLevel | null> {
  return (await db.adminStaff.findUnique({ where: { userId }, select: { level: true } }))?.level ?? null;
}

const ACCESS_SELECT = { level: true, sections: true, user: { select: { adminTwoFactor: { select: { enrolledAt: true } } } } } as const;
type AccessRow = { level: AdminLevel; sections: string[]; user: { adminTwoFactor: { enrolledAt: Date | null } | null } };
export type AdminAccessReader = { adminStaff: { findUnique(args: { where: { userId: string }; select: typeof ACCESS_SELECT }): Promise<AccessRow | null> } };

/** Level and ticks, or null (no row, or staff without 2-step login). Read on every request, never cached. */
export async function adminAccessOf(db: AdminAccessReader, userId: string): Promise<AdminAccess | null> {
  const row = await db.adminStaff.findUnique({ where: { userId }, select: ACCESS_SELECT });
  if (!row) return null;
  if (row.level === "OWNER") return { level: "OWNER", sections: [] };
  if (!row.user.adminTwoFactor?.enrolledAt) return null;
  return { level: row.level, sections: row.sections };
}
