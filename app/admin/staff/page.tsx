import { redirect } from "next/navigation";
import AdminShell from "@/components/admin-shell";
import { AdminStaffManager, type StaffRow } from "@/components/admin-staff-manager";
import { PageHeader } from "@/components/admin-ui/page-header";
import { admin2faKeyStatus } from "@/lib/admin-2fa-crypto";
import { formatBakuDateTime } from "@/lib/admin-audit-log";
import { staffState } from "@/lib/admin-staff-manage";
import { adminDeniedPath, requireRole } from "@/lib/auth";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import { prisma } from "@/lib/prisma";
import { STAFF_TEXT as T } from "@/lib/staff-text";

export const dynamic = "force-dynamic";

/** ADMIN-STAFF-2: İşçilər. Owner only. The owner row comes first and has no buttons. No password, hash or link is read here. */
export default async function AdminStaffPage() {
  const admin = await requireRole("ADMIN");
  if (!admin) redirect(await adminDeniedPath());
  const now = new Date();
  const [rows, logins, own] = await Promise.all([
    prisma.adminStaff.findMany({
      orderBy: { createdAt: "asc" }, take: 200,
      select: { userId: true, level: true, displayName: true, sections: true, setupExpiresAt: true, user: { select: { email: true, isActive: true, passwordAuthEnabled: true } } },
    }),
    prisma.authSession.groupBy({ by: ["userId"], where: { user: { role: "ADMIN" } }, _max: { createdAt: true } }),
    prisma.adminTwoFactor.findUnique({ where: { userId: admin.id }, select: { enrolledAt: true } }),
  ]);
  const lastLogin = new Map(logins.map((row) => [row.userId, row._max.createdAt]));
  const view = (row: (typeof rows)[number]): StaffRow => {
    const at = lastLogin.get(row.userId);
    return {
      userId: row.userId, name: row.displayName ?? "", email: row.user.email, level: row.level, sections: row.sections,
      state: staffState({ isActive: row.user.isActive, passwordAuthEnabled: row.user.passwordAuthEnabled, setupExpiresAt: row.setupExpiresAt }, now),
      lastLogin: at ? formatBakuDateTime(at) : null,
    };
  };
  const problem = admin2faKeyStatus() !== "configured" ? "key" as const : own?.enrolledAt ? null : "owner-2fa" as const;
  return <AdminShell email={admin.email} messagingEnabled={await adminMessagingNavEnabled()}>
    <PageHeader title={T.title} description={T.description} />
    <AdminStaffManager owner={rows.filter((row) => row.level === "OWNER").map(view)} staff={rows.filter((row) => row.level !== "OWNER").map(view)} problem={problem} />
  </AdminShell>;
}
