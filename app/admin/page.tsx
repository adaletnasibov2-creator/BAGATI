import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleX, ClipboardCheck, Clock, Package, PackageCheck, ShoppingBag, Store, UserRound, Users, type LucideIcon } from "lucide-react";
import AdminShell from "@/components/admin-shell";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import AdminVerificationSummary, { loadUnverifiedCounts } from "@/components/admin-verification-summary";
import { AdminActivityChart } from "@/components/admin-activity-chart";
import { AdminAttentionQueue } from "@/components/admin-attention-queue";
import { loadDashboardActivity } from "@/lib/admin-dashboard-activity";
import { attentionItems } from "@/lib/admin-power-1";
import { ADMIN_TODAY_1_TEXT, countDraftProducts, countStoresWithoutEpointId } from "@/lib/admin-today-queue";
import { loadAdminPlanRenew } from "@/lib/admin-plan-renew";
import { AdminPlanRenewPanel } from "@/components/admin-plan-renew-panel";
import { AdminStatusBadge } from "@/components/admin-ui/admin-status-badge";
import { EmptyState } from "@/components/admin-ui/empty-state";
import { PageHeader } from "@/components/admin-ui/page-header";
import { Section } from "@/components/admin-ui/section";
import { StatCard } from "@/components/admin-ui/stat-card";
import { buttonClass, focusRing } from "@/components/admin-ui/styles";
import { adminAccount, requireRole } from "@/lib/auth";
import { AdminStaffStart } from "@/components/admin-staff-start";
import { prisma } from "@/lib/prisma";
import { ADMIN_PENDING_ORDER_STATUSES, ADMIN_PENDING_ORDERS_HREF } from "@/lib/admin-order-filters";
import { formatPrice } from "@/lib/price";
import { adminStatusLabel } from "@/lib/admin-labels";
import { getSetting } from "@/lib/settings/read";
import { SETTING_KEYS } from "@/lib/settings/registry";
import { summarizeOrderPayments } from "@/lib/payments/store-order-paid";
import { adminOrderWhere } from "@/lib/payments/unpaid-order-visibility";

/** EPOINT-B2: the single payment status of a recent order (null = no payment row). */
const recentOrderPayment = (order: { payments: { status: string; storeOrderId: string | null }[]; storeOrders: { id: string; status: string }[] }) => summarizeOrderPayments(order.payments, order.storeOrders).overall;

export const dynamic = "force-dynamic";

const STAT_ICONS: Record<string, LucideIcon> = {
  "/admin/customers": UserRound,
  "/admin/vendors": Users,
  "/admin/stores": Store,
  "/admin/stores?status=ACTIVE": Store,
  "/admin/stores?status=PENDING_REVIEW": ClipboardCheck,
  "/admin/products": Package,
  "/admin/products?status=ACTIVE": Package,
  "/admin/orders": ShoppingBag,
  [ADMIN_PENDING_ORDERS_HREF]: Clock,
  "/admin/orders?status=DELIVERED": PackageCheck,
  "/admin/orders?status=CANCELLED": CircleX,
};
const ATTENTION_HREFS = new Set<string>(["/admin/stores?status=PENDING_REVIEW", ADMIN_PENDING_ORDERS_HREF]);

/** Admin dashboard (İcmal): live counts and recent records. Same queries and links as before Phase B; UI kit layout. */
export default async function AdminDashboard({ searchParams }: { searchParams: Promise<{ closed?: string | string[] }> }) {
  // ADMIN-STAFF-2: staff get a simple start page with their own sections; nothing below is read for them.
  const account = await adminAccount();
  if (account && account.access.level !== "OWNER") return <AdminStaffStart account={account} closed={(await searchParams).closed === "1"} />;
  const admin = await requireRole("ADMIN");
  if (!admin) redirect("/admin/login");
  // ADMIN-POWER-1: the chart and queue reads (counts only, lib/admin-dashboard-activity.ts) start first and run in
  // parallel with the counts below.
  const messagingPromise = adminMessagingNavEnabled();
  const activityPromise = messagingPromise.then((messaging) => loadDashboardActivity(prisma, new Date(), messaging));
  const unverifiedPromise = loadUnverifiedCounts();
  const [customers, vendors, stores, activeStores, pendingStores, products, activeProducts, orders, pendingOrders, completedOrders, cancelledOrders, subscriptions, recentOrders, recentStores, maintenanceOn, draftProducts, storesWithoutEpointId] = await Promise.all([
    prisma.user.count({ where: { role: "CUSTOMER" } }),
    prisma.user.count({ where: { role: "VENDOR" } }),
    prisma.store.count(),
    prisma.store.count({ where: { status: "ACTIVE", isActive: true } }),
    prisma.store.count({ where: { status: "PENDING_REVIEW" } }),
    prisma.product.count(),
    prisma.product.count({ where: { status: "ACTIVE" } }),
    // ORDER-UNPAID-HIDE-1: while Epoint is on, an order with no paid part (an unpaid attempt) is not counted or listed
    // here (lib/payments/unpaid-order-visibility.ts); Epoint off: the same counts as before.
    prisma.order.count({ where: adminOrderWhere({}) }),
    prisma.order.count({ where: adminOrderWhere({ status: { in: [...ADMIN_PENDING_ORDER_STATUSES] } }) }),
    prisma.order.count({ where: adminOrderWhere({ status: "DELIVERED" }) }),
    prisma.order.count({ where: adminOrderWhere({ status: "CANCELLED" }) }),
    prisma.storeSubscription.groupBy({ by: ["status"], _count: { _all: true } }),
    // ADMIN-3-TODAY-1: + the payment state next to the total. EPOINT-B2: one state for the whole order from its store
    // orders (lib/payments/store-order-paid.ts): "Ödəniş gözləyir" while any open store order still waits, "Ödənilib"
    // only when all are paid; an older order (one order-level payment) shows its latest payment row as before.
    prisma.order.findMany({ where: adminOrderWhere({}), take: 6, orderBy: { createdAt: "desc" }, select: { id: true, status: true, total: true, createdAt: true, user: { select: { email: true } }, payments: { select: { status: true, storeOrderId: true }, orderBy: { createdAt: "desc" } }, storeOrders: { select: { id: true, status: true } } } }),
    prisma.store.findMany({ take: 5, orderBy: { createdAt: "desc" }, select: { id: true, name: true, status: true, city: { select: { name: true } } } }),
    getSetting<boolean>(SETTING_KEYS.maintenanceEnabled),
    // ADMIN-TODAY-1: two queue rows (counts only, lib/admin-today-queue.ts).
    countDraftProducts(prisma),
    countStoresWithoutEpointId(prisma),
  ]);
  const stats = [
    ["Müştərilər", customers, "/admin/customers"],
    ["Satıcılar", vendors, "/admin/vendors"],
    ["Mağazalar", stores, "/admin/stores"],
    ["Aktiv mağazalar", activeStores, "/admin/stores?status=ACTIVE"],
    ["Yoxlama gözləyir", pendingStores, "/admin/stores?status=PENDING_REVIEW"],
    ["Məhsullar", products, "/admin/products"],
    ["Aktiv məhsullar", activeProducts, "/admin/products?status=ACTIVE"],
    ["Sifarişlər", orders, "/admin/orders"],
    ["Gözləyən sifarişlər", pendingOrders, ADMIN_PENDING_ORDERS_HREF],
    ["Çatdırılıb", completedOrders, "/admin/orders?status=DELIVERED"],
    ["Ləğv edilib", cancelledOrders, "/admin/orders?status=CANCELLED"],
  ] as const;
  // ADMIN-DESIGN-1: a decorative icon per card and a gold edge on the two "waiting" counts when they are above 0
  // (the same numbers as before; no new query).
  const statIcon = (href: string) => { const Icon = STAT_ICONS[href]; return Icon ? <Icon size={16} /> : undefined; };
  const seeAll = (href: string, label: string) => <Link href={href} className={`rounded text-sm font-semibold text-primary hover:underline ${focusRing}`}>{label} →</Link>;
  // PLAN-RENEW-1: open plan requests and plans ending within 7 days (lines with "+1 ay" below the queue).
  const [messagingEnabled, activity, unverified, planRenew] = await Promise.all([messagingPromise, activityPromise, unverifiedPromise, loadAdminPlanRenew(prisma)]);
  // SIGNUP-SIMPLE-1: only sellers wait for an e-mail code; unverified customers are normal and are not work to do.
  const queue = attentionItems({ pendingApplications: activity.pendingApplications, storesInReview: pendingStores, pendingOrders, openSupport: activity.openSupport, openReports: activity.openReports, unverifiedAccounts: unverified.vendors, ordersToday: activity.ordersToday, returnsWaiting: activity.returnsWaiting, supportInProgress: activity.supportInProgress, failedEmails: activity.failedEmails, lowStockProducts: activity.lowStockProducts, sellersWithoutStore: activity.sellersWithoutStore, draftProducts, storesWithoutEpointId, planRequests: planRenew.requests.length, plansEnding: planRenew.ending.length }, ADMIN_PENDING_ORDERS_HREF);
  return <AdminShell email={admin.email} messagingEnabled={messagingEnabled}>
    {maintenanceOn === true && <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-red-900">
      <p><b>Texniki iş rejimi açıqdır.</b> Müştəri və satıcı səhifələri və API-ləri 503 qaytarır; alış-veriş dayanıb. Admin paneli və ödəniş bildirişləri işləyir.</p>
      <Link href="/admin/settings?tab=maintenance" className={buttonClass("danger")}>Rejimi idarə et</Link>
    </div>}
    <PageHeader
      eyebrow="BAGATI İDARƏETMƏ"
      title="İcmal"
      description="Göstəricilər canlı PostgreSQL qeydlərindən hesablanır."
      actions={<Link href="/admin/stores?status=PENDING_REVIEW" className={buttonClass("primary")}>Yoxlanmalı mağazalar · {pendingStores}</Link>}
    />
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {stats.map(([label, value, href]) => <StatCard key={label} label={label} value={value} href={href} icon={statIcon(href)} attention={ATTENTION_HREFS.has(href) && value > 0} />)}
    </div>
    {/* ADMIN-TODAY-1: the queue card always shows; with nothing waiting it says T3 (before: hidden). */}
    <div className="mt-5 grid gap-5 xl:grid-cols-3">
      <div className="min-w-0 xl:col-span-2"><AdminActivityChart days={activity.days} /></div>
      <AdminAttentionQueue items={queue} emptyText={ADMIN_TODAY_1_TEXT.queueEmpty} />
    </div>
    <AdminPlanRenewPanel ending={planRenew.ending} requests={planRenew.requests} />
    <AdminVerificationSummary counts={unverified} />
    <div className="mt-7 grid gap-5 xl:grid-cols-2">
      <Section title="Abunəlik statusları" actions={seeAll("/admin/subscriptions", "Baxış")}>
        {subscriptions.length
          ? <div className="grid gap-2 sm:grid-cols-2">{subscriptions.map((row) => <div key={row.status} className="flex items-center justify-between rounded-control bg-surface-page px-4 py-3 text-sm"><AdminStatusBadge kind="subscription" value={row.status} /><b className="tabular-nums text-fg">{row._count._all}</b></div>)}</div>
          : <EmptyState title="Abunəlik qeydi yoxdur." />}
      </Section>
      <Section title="Son sifarişlər" actions={seeAll("/admin/orders", "Hamısı")}>
        {recentOrders.length
          ? <div className="-mx-2 divide-y divide-line">{recentOrders.map((order) => <Link href={`/admin/orders/${order.id}`} key={order.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-control px-2 py-3 text-sm transition-colors hover:bg-surface-page ${focusRing}`}><span className="min-w-0 break-all"><b className="font-semibold text-fg">#{order.id.slice(-8).toUpperCase()}</b> · <span className="text-fg-secondary">{order.user.email}</span></span><span className="flex flex-wrap items-center gap-2"><AdminStatusBadge kind="order" value={order.status} /><span className="whitespace-nowrap font-semibold tabular-nums text-fg">{formatPrice(order.total)}</span><span className="whitespace-nowrap text-xs text-fg-secondary">{recentOrderPayment(order) ? adminStatusLabel("payment", recentOrderPayment(order) as string) : "Ödəniş qeydi yoxdur."}</span></span></Link>)}</div>
          : <EmptyState title="Sifariş yoxdur." />}
      </Section>
    </div>
    <Section className="mt-5" title="Yeni mağazalar" actions={seeAll("/admin/stores", "Hamısı")}>
      {recentStores.length
        ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{recentStores.map((store) => <Link key={store.id} href={`/admin/stores/${store.id}`} className={`rounded-control border border-transparent bg-surface-page p-4 transition-colors hover:border-brand-200 hover:bg-primary-subtle ${focusRing}`}><b className="text-fg">{store.name}</b><p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-fg-secondary"><span>{store.city.name}</span><AdminStatusBadge kind="store" value={store.status} /></p></Link>)}</div>
        : <EmptyState title="Mağaza yoxdur." />}
    </Section>
  </AdminShell>;
}
