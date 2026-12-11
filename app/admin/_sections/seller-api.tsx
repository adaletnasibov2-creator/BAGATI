/**
 * SELLER-API-1 Stage B: /admin/seller-api — "Satıcı API" (A1). The GLOBAL emergency switch (A3-A6, A9) and every
 * store's API keys (T14, columns A2, state T11; prefix only, never a secret) with revoke + reason (T10, T14). Data:
 * lib/seller-api-admin.ts (one bounded read). Times in Baku (the seller panel's formatter, identical on server/client).
 */
import Link from "next/link";
import { AdminSellerApiRevoke, AdminSellerApiSwitch } from "@/components/admin-seller-api";
import { DataTable } from "@/components/admin-ui/data-table";
import { PageHeader } from "@/components/admin-ui/page-header";
import { loadAdminSellerApi, type AdminSellerApiRow } from "@/lib/seller-api-admin";
import { prisma } from "@/lib/prisma";
import { formatOrderDateTime } from "@/lib/vendor-order-view";
import { SELLER_API_TEXT as T } from "@/lib/seller-api-text";
import { type SectionContext, card } from "./shared";

export async function renderSellerApi({ shell }: SectionContext) {
  const { rows, enabled, pepperConfigured } = await loadAdminSellerApi(prisma);
  return shell(<>
    <PageHeader title={T.admin.title}/>
    <section className={card} aria-labelledby="admin-seller-api-switch" data-admin-seller-api-state={enabled ? "on" : "off"}>
      <h2 id="admin-seller-api-switch" className="text-base font-semibold text-fg">{T.admin.switchTitle}</h2>
      <p className={enabled ? "mt-2 text-sm font-medium text-primary" : "mt-2 text-sm font-medium text-red-800"}>{enabled ? T.admin.switchOn : T.admin.switchOff}</p>
      {!pepperConfigured && <p role="note" className="mt-3 rounded-control border border-gold-200 bg-gold-100 px-3 py-2 text-sm font-medium text-gold-700" data-admin-seller-api-pepper-missing>{T.admin.pepperMissing}</p>}
      <AdminSellerApiSwitch enabled={enabled}/>
    </section>
    <h2 className="mb-3 mt-8 text-base font-semibold text-fg">{T.adminCardTitle}</h2>
    <DataTable<AdminSellerApiRow>
      rows={rows}
      rowKey={(row) => row.id}
      empty={T.admin.empty}
      columns={[
        { label: T.admin.columns.store, cell: (row) => <Link href={`/admin/stores/${row.storeId}`} className="font-semibold text-primary hover:underline">{row.storeName}</Link> },
        { label: T.admin.columns.key, cell: (row) => <span className="font-mono text-xs">{row.label}</span> },
        { label: T.admin.columns.plan, cell: (row) => row.plan ?? "—" },
        { label: T.admin.columns.lastUsed, cell: (row) => row.lastUsedAt ? formatOrderDateTime(row.lastUsedAt) : "—" },
        { label: T.admin.columns.requests, numeric: true, cell: (row) => row.requests24h },
        { label: T.admin.columns.errors, numeric: true, cell: (row) => row.errors24h },
        { label: T.admin.columns.state, cell: (row) => T.states[row.state] },
        { label: T.revoke, cell: (row) => row.state === "revoked" ? "—" : <AdminSellerApiRevoke keyId={row.id}/> },
      ]}
    />
  </>);
}
