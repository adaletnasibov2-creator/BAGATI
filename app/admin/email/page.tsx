import { redirect } from "next/navigation";
import AdminShell from "@/components/admin-shell";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import AdminEmailOperations from "@/components/admin-email-operations";
import { adminDeniedPath, requireRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AdminEmailPage() {
  const admin = await requireRole("ADMIN");
  if (!admin) redirect(await adminDeniedPath());
  return <AdminShell email={admin.email} messagingEnabled={await adminMessagingNavEnabled()}><AdminEmailOperations /></AdminShell>;
}
