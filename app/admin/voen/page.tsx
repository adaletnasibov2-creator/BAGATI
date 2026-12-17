import Link from "next/link";
import { redirect } from "next/navigation";
import AdminShell from "@/components/admin-shell";
import { PageHeader } from "@/components/admin-ui/page-header";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import { AdminVoenBulk } from "@/components/admin-voen-bulk";
import { adminDeniedPath, requireStaff } from "@/lib/auth";
import { mayUseSection } from "@/lib/admin-sections";
import { prisma } from "@/lib/prisma";
import { normalizeAdminEnumFilter, normalizeAdminPage, normalizeAdminSearch, normalizeAdminSearchParams, type AdminSearchParams } from "@/lib/admin-pagination";
import { parseVoen, voenKindLabel } from "@/lib/voen";
import { listSellersForVoenReview, VOEN_LIST_PAGE_SIZE } from "@/lib/voen-verification";

export const dynamic = "force-dynamic";

const FILTERS = ["UNVERIFIED", "VERIFIED", "ALL"] as const;
const FILTER_LABELS = { UNVERIFIED: "Yoxlanmayıb", VERIFIED: "Təsdiqlənib", ALL: "Hamısı" } as const;
const input = "rounded-lg border border-line-strong bg-white px-3 py-2.5 text-sm text-fg";

/** VÖEN yoxlaması: every seller's VÖEN status; bulk verify after checking each number on the official search. */
export default async function AdminVoenPage({ searchParams }: { searchParams: Promise<AdminSearchParams> }) {
  const admin = await requireStaff("applications", "look");
  if (!admin) redirect(await adminDeniedPath());
  const sp = normalizeAdminSearchParams(await searchParams);
  const filter = normalizeAdminEnumFilter(sp.status, FILTERS) ?? "UNVERIFIED";
  const q = normalizeAdminSearch(sp.q).slice(0, 100);
  const page = normalizeAdminPage(sp.page);
  const result = await listSellersForVoenReview(prisma, { filter, q, page }).catch(() => null);
  const pages = result ? Math.max(1, Math.ceil(result.total / VOEN_LIST_PAGE_SIZE)) : 1;
  const query = (p: number) => `/admin/voen?${new URLSearchParams({ status: filter, ...(q ? { q } : {}), page: String(p) })}`;
  const rows = (result?.rows ?? []).map((row) => {
    const parsed = parseVoen(row.digits);
    return {
      userId: row.userId, displayName: row.displayName, email: row.email, digits: row.digits, formatValid: parsed.ok,
      kindLabel: parsed.ok ? voenKindLabel(parsed.kind) : null, verified: row.verified, duplicate: row.duplicate,
      stores: row.stores, storeNames: row.storeNames, storeHref: row.firstStoreId ? `/admin/stores/${row.firstStoreId}` : null,
    };
  });

  return <AdminShell email={admin.email} access={admin.access} messagingEnabled={await adminMessagingNavEnabled()}>
    <PageHeader title="VÖEN yoxlaması" description="Mağaza səhifəsində “Təsdiqlənmiş satıcı” nişanı yalnız VÖEN admin tərəfindən təsdiqlənəndə görünür. Hər VÖEN-i rəsmi vergi axtarışında yoxlayın (“e-taxes-də yoxla”, VÖEN-i yapışdırın), uyğun olanları seçin və bir qeydlə təsdiqləyin. Hər təsdiq audit jurnalına yazılır." />
    <form action="/admin/voen" className="mb-4 grid gap-3 rounded-card border border-line bg-white p-4 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto]">
      <label className="grid min-w-0 gap-1 text-xs text-fg-secondary">Status<select name="status" defaultValue={filter} className={input}>
        {FILTERS.map((value) => <option key={value} value={value}>{FILTER_LABELS[value]}</option>)}
      </select></label>
      <label className="grid min-w-0 gap-1 text-xs text-fg-secondary">Axtarış<input name="q" defaultValue={q} placeholder="Ad, e-poçt və ya VÖEN" className={input} /></label>
      <button className="self-end rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white">Göstər</button>
    </form>
    {!result && <p role="alert" className="mb-4 rounded-control bg-red-50 p-4 text-sm text-red-800">Siyahını yükləmək alınmadı.</p>}
    {result && <p className="mb-3 text-sm text-fg-secondary">{result.total} satıcı · səhifə {page} / {pages}</p>}
    <fieldset disabled={!mayUseSection(admin.access, "applications", "change")} className="contents"><AdminVoenBulk rows={rows} /></fieldset>
    {pages > 1 && <nav aria-label="Səhifələr" className="mt-4 flex gap-2 text-sm">
      {page > 1 && <Link href={query(page - 1)} className="rounded-lg border px-3 py-2">← Əvvəlki</Link>}
      {page < pages && <Link href={query(page + 1)} className="rounded-lg border px-3 py-2">Növbəti →</Link>}
    </nav>}
  </AdminShell>;
}
