import Link from "next/link";
import { redirect } from "next/navigation";
import AdminShell from "@/components/admin-shell";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import AdminSessionsList from "@/components/admin-sessions-list";
import { adminAccount, currentSessionId } from "@/lib/auth";
import { listActiveSessions } from "@/lib/admin-sessions";
import { formatBakuDateTime } from "@/lib/admin-audit-log";

export const dynamic = "force-dynamic";

export default async function AdminSessionsPage() {
  const admin = await adminAccount();
  if (!admin) redirect("/admin/login");
  const sessions = await listActiveSessions(admin.id, await currentSessionId());
  const rows = sessions.map((session) => ({
    id: session.id,
    createdLabel: formatBakuDateTime(session.createdAt),
    lastSeenLabel: session.lastSeenAt ? formatBakuDateTime(session.lastSeenAt) : "—",
    expiresLabel: formatBakuDateTime(session.expiresAt),
    ipMasked: session.ipMasked,
    userAgent: session.userAgent,
    current: session.current,
  }));
  return <AdminShell email={admin.email} access={admin.access} messagingEnabled={await adminMessagingNavEnabled()}>
    <div className="mb-6">
      <Link href="/admin/security" className="text-sm font-medium text-gold-700">← Hesab təhlükəsizliyi</Link>
      <p className="mt-4 text-kicker uppercase text-gold-700">BAGATI · ADMIN</p>
      <h1 className="mt-1.5 text-h1 text-fg">Aktiv sessiyalar</h1>
      <p className="mt-2 text-sm text-fg-secondary">Hesabınızın açıq olduğu cihazlar. Tanımadığınız sessiyanı dərhal bağlayın və şifrənizi dəyişin.</p>
    </div>
    <AdminSessionsList sessions={rows} />
  </AdminShell>;
}
