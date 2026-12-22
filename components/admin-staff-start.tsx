/** ADMIN-STAFF-2: what staff see on /admin: their open sections and the waiting work inside them (T33-T35). Counts only. */
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { AdminAttentionQueue } from "@/components/admin-attention-queue";
import AdminShell from "@/components/admin-shell";
import { EmptyState } from "@/components/admin-ui/empty-state";
import { PageHeader } from "@/components/admin-ui/page-header";
import { focusRing } from "@/components/admin-ui/styles";
import { loadDashboardActivity } from "@/lib/admin-dashboard-activity";
import { ADMIN_PENDING_ORDER_STATUSES, ADMIN_PENDING_ORDERS_HREF } from "@/lib/admin-order-filters";
import { attentionItems, type AttentionCounts } from "@/lib/admin-power-1";
import { ADMIN_MENU_SECTION, ADMIN_SECTION_KEYS, ADMIN_SECTION_LABELS, mayUseSection, type AdminSectionKey } from "@/lib/admin-sections";
import { countDraftProducts } from "@/lib/admin-today-queue";
import type { AdminAccount } from "@/lib/auth";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import { prisma } from "@/lib/prisma";
import { STAFF_TEXT as T } from "@/lib/staff-text";
import { adminOrderWhere } from "@/lib/payments/unpaid-order-visibility";

/** Queue rows staff may see, by section. Money, Epoint, plans, returns and e-mail rows are in no list. */
const STAFF_QUEUE: Readonly<Record<AdminSectionKey, readonly (keyof AttentionCounts)[]>> = {
  orders: ["pendingOrders", "ordersToday"],
  customers: [],
  products: ["lowStockProducts", "draftProducts"],
  catalog: [],
  stores: ["storesInReview", "sellersWithoutStore"],
  applications: ["pendingApplications"],
  support: ["openSupport", "supportInProgress", "openReports"],
  homepage: [],
};
const firstPage = (key: AdminSectionKey) => Object.entries(ADMIN_MENU_SECTION).find(([, rule]) => rule.section === key)![0];

export async function AdminStaffStart({ account, closed }: { account: AdminAccount; closed: boolean }) {
  const open = ADMIN_SECTION_KEYS.filter((key) => mayUseSection(account.access, key, "look"));
  const wanted = new Set(open.flatMap((key) => STAFF_QUEUE[key]));
  const messagingEnabled = await adminMessagingNavEnabled();
  const items = !wanted.size ? [] : await Promise.all([
    loadDashboardActivity(prisma, new Date(), messagingEnabled),
    prisma.store.count({ where: { status: "PENDING_REVIEW" } }),
    // ORDER-UNPAID-HIDE-1: unpaid attempts (Epoint on) are not "pending orders" (lib/payments/unpaid-order-visibility.ts).
    prisma.order.count({ where: adminOrderWhere({ status: { in: [...ADMIN_PENDING_ORDER_STATUSES] } }) }),
    countDraftProducts(prisma),
  ]).then(([activity, storesInReview, pendingOrders, draftProducts]) => attentionItems({
    pendingApplications: activity.pendingApplications, storesInReview, pendingOrders, openSupport: activity.openSupport,
    openReports: activity.openReports, unverifiedAccounts: 0, ordersToday: activity.ordersToday, returnsWaiting: 0,
    supportInProgress: activity.supportInProgress, failedEmails: 0, lowStockProducts: activity.lowStockProducts,
    sellersWithoutStore: activity.sellersWithoutStore, draftProducts,
  }, ADMIN_PENDING_ORDERS_HREF).filter((item) => wanted.has(item.key)));

  return <AdminShell email={account.email} access={account.access} messagingEnabled={messagingEnabled}>
    <PageHeader title={T.startTitle} />
    {closed && <p role="alert" data-staff-closed="" className="mb-5 rounded-card border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{T.sectionClosed}</p>}
    {!open.length ? <EmptyState title={T.startEmpty} /> : <div className="grid gap-5 xl:grid-cols-3">
      <ul data-staff-sections="" className="grid content-start gap-3 sm:grid-cols-2 xl:col-span-2">{open.map((key) => <li key={key}>
        <Link href={firstPage(key)} className={`flex min-h-16 items-center justify-between gap-3 rounded-card border border-line bg-white p-4 font-semibold text-fg shadow-subtle transition-colors hover:border-brand-200 hover:bg-primary-subtle ${focusRing}`}>
          {ADMIN_SECTION_LABELS[key]}<ChevronRight size={18} aria-hidden="true" className="text-fg-muted" />
        </Link>
      </li>)}</ul>
      <AdminAttentionQueue items={items} />
    </div>}
  </AdminShell>;
}
