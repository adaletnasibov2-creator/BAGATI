import type { Metadata } from "next";
import { AdminStaffSetup } from "@/components/admin-staff-setup";
import { BrandLogo } from "@/components/brand-logo";
import { STAFF_TEXT as T } from "@/lib/staff-text";

/** ADMIN-STAFF-2: the one-time link opens this public page. The token is in the fragment, so the server never sees it here. Robots: app/admin/layout.tsx. */
export const metadata: Metadata = { title: T.setupTitle, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

export default function AdminSetupPage() {
  return <main className="grid min-h-screen place-items-center bg-surface-page p-4">
    <section className="w-full max-w-xl rounded-card border border-line bg-white p-6 shadow-subtle sm:p-9">
      <BrandLogo variant="full" />
      <h1 className="mt-8 text-h1 text-fg">{T.setupTitle}</h1>
      <AdminStaffSetup />
    </section>
  </main>;
}
