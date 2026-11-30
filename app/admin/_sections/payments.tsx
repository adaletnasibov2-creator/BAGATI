/**
 * Ödənişlər (/admin/payments). EPOINT-F: the payments overview (was a static information page).
 *
 * One row per Payment, newest first, 25 per page. Chips by status and "Diqqət tələb edir", search by order number,
 * filter by store. An older order-level payment (no store order) shows no store and offers no refund mark. Each row
 * has its audit rows behind "Audit jurnalı" (label, time, bank code / amount matched / trace id only) and the two
 * actions (components/admin-payment-actions.tsx). All data comes from lib/admin-payments.ts (bounded queries).
 */
import Link from "next/link";
import { Filters, FilterSelect } from "@/components/admin-list-filters";
import { AdminListToolbar } from "@/components/admin-list-toolbar";
import AdminPaymentActions from "@/components/admin-payment-actions";
import { AdminStatusBadge } from "@/components/admin-ui/admin-status-badge";
import { DataTable } from "@/components/admin-ui/data-table";
import { PageHeader } from "@/components/admin-ui/page-header";
import {
  ADMIN_PAYMENT_FILTERS, ADMIN_PAYMENTS_EXISTING_TEXT as EXISTING, ADMIN_PAYMENTS_TEXT as T, attentionReasonLabel,
  loadAdminPayments, parseAdminPaymentQuery, type AdminPaymentRow,
} from "@/lib/admin-payments";
import { prisma } from "@/lib/prisma";
import { formatPrice } from "@/lib/price";
import { type SectionContext, Pager } from "./shared";

const PATH = "/admin/payments";
const time = (value: Date) => value.toLocaleString("az-AZ", { timeZone: "Asia/Baku", dateStyle: "short", timeStyle: "short" });

function AuditRows({ row }: { row: AdminPaymentRow }) {
  if (!row.audit.length) return null;
  return <details className="mt-2 text-xs text-fg-secondary">
    <summary className="cursor-pointer select-none">{EXISTING.audit}</summary>
    <ul className="mt-1.5 grid gap-1" data-payment-audit>
      {row.audit.map((entry, index) => <li key={`${entry.action}-${index}`}>{[entry.label, time(entry.at), ...entry.fields].join(" · ")}</li>)}
    </ul>
  </details>;
}

export async function renderPayments({ sp, q, pageQuery, shell }: SectionContext) {
  const query = parseAdminPaymentQuery(sp);
  const { items, total, stores } = await loadAdminPayments(prisma, query);
  const chips = ADMIN_PAYMENT_FILTERS.map((id) => ({ id, name: T.chips[id] }));
  return shell(<>
    <PageHeader title={T.title} description={EXISTING.detail}/>
    <AdminListToolbar path={PATH} sp={sp} options={chips} selected={query.filter ?? ""}/>
    <Filters path="/admin/payments" q={q}>
      {query.filter && <input type="hidden" name="status" value={query.filter}/>}
      <FilterSelect name="store" label={T.columns.store} values={stores} selected={sp.store}/>
    </Filters>
    <DataTable
      rows={items}
      rowKey={(row) => row.id}
      columns={[
        { label: T.columns.order, cell: (row) => <Link href={`/admin/orders/${row.orderId}`} className="font-semibold text-primary hover:underline">#{row.orderId.slice(-8).toUpperCase()}</Link> },
        { label: T.columns.store, cell: (row) => row.storeId && row.storeName ? <Link href={`/admin/stores/${row.storeId}`} className="text-primary hover:underline">{row.storeName}</Link> : "—" },
        { label: T.columns.amount, numeric: true, cell: (row) => formatPrice(row.amount) },
        { label: T.columns.seller, numeric: true, cell: (row) => formatPrice(row.sellerAmount) },
        { label: T.columns.platform, numeric: true, cell: (row) => formatPrice(row.platformAmount) },
        { label: T.columns.status, cell: (row) => <div>
          <AdminStatusBadge kind="payment" value={row.status}/>
          {row.reasons.length > 0 && <ul className="mt-1.5 grid gap-1 text-xs font-medium text-red-800" data-payment-attention>
            {row.reasons.map((reason) => <li key={reason}>{attentionReasonLabel(reason)}</li>)}
          </ul>}
          <AuditRows row={row}/>
        </div> },
        { label: T.columns.date, cell: (row) => time(row.createdAt) },
        { label: "", cell: (row) => <AdminPaymentActions paymentId={row.id} canMarkRefunded={row.canMarkRefunded}/> },
      ]}
    />
    <Pager path={PATH} page={query.page} total={total} query={pageQuery}/>
  </>);
}
