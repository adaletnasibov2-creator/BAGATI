import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import AdminShell from "@/components/admin-shell";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import { adminDeniedPath, requireRole, requireStaff, adminAccount } from "@/lib/auth";
import { mayUseSection } from "@/lib/admin-sections";
import { normalizeAdminPage, normalizeAdminSearch, normalizeAdminSearchParams } from "@/lib/admin-pagination";
import type { SectionContext } from "../_sections/shared";
import { ADMIN_SECTIONS } from "../_sections";

export const dynamic = "force-dynamic";

/**
 * Admin section router. Every section lives in app/admin/_sections/<name>.tsx and is listed in ADMIN_SECTIONS
 * (app/admin/_sections/index.ts) with its route condition, in the original order: the first match renders.
 * The access check runs before any section: the owner, or staff with the section's own tick (`staff` in ADMIN_SECTIONS); a
 * section without one is owner-only. An unknown section is a 404 for the owner and "closed" for staff.
 */
export default async function AdminSectionPage({ params, searchParams }: { params: Promise<{ section: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ section: parts }, rawSearchParams] = await Promise.all([params, searchParams]);
  const sp = normalizeAdminSearchParams(rawSearchParams);
  const route = parts.join("/");
  const section = ADMIN_SECTIONS.find((item) => item.match({ route, parts }));
  const admin = section?.staff ? await requireStaff(...section.staff) : await requireRole("ADMIN") && await adminAccount();
  if (!admin) redirect(await adminDeniedPath());
  const q = normalizeAdminSearch(sp.q);
  const page = normalizeAdminPage(sp.page);
  const take = 25, skip = (page - 1) * take;
  const pageQuery = new URLSearchParams(Object.entries(sp).filter(([k, v]) => k !== "page" && Boolean(v)) as [string, string][]).toString();
  const messagingEnabled = await adminMessagingNavEnabled();
  const shell = (content: ReactNode) => <AdminShell email={admin.email} access={admin.access} messagingEnabled={messagingEnabled}>{content}</AdminShell>;
  const ctx: SectionContext = { admin, owner: admin.access.level === "OWNER", mayChange: (key) => mayUseSection(admin.access, key, "change"), parts, route, sp, q, page, take, skip, pageQuery, shell };
  if (section) return section.render(ctx);
  notFound();
}
