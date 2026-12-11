/**
 * SELLER-API-1 Stage B: /vendor/{storeId}/api — "API açarları" (T1) with the sync journal (J1-J7).
 * Exists only while the menu item is shown (the API is switched on, or the store has a key: lib/seller-api-panel.ts
 * sellerApiNavVisible); otherwise 404, so a store without keys sees exactly the panel of before while the API is off.
 * Times in Baku (lib/vendor-order-view.ts formatOrderDateTime, the panel's existing format).
 */
import { notFound } from "next/navigation";
import { requireVendorStorePage } from "@/lib/vendor-area";
import { prisma } from "@/lib/prisma";
import { VendorPageHeader } from "@/components/vendor-page-header";
import { ButtonLink } from "@/components/ui/button";
import { VendorApiKeys, type VendorApiKeyRow } from "@/components/vendor-api-keys";
import { formatOrderDateTime } from "@/lib/vendor-order-view";
import { loadSellerApiPanel, sellerApiNavVisible } from "@/lib/seller-api-panel";
import { SELLER_API_MAX_LIVE_KEYS_PER_STORE } from "@/lib/seller-api-key";
import { SELLER_API_TEXT as T } from "@/lib/seller-api-text";

export const dynamic = "force-dynamic";

export default async function SellerApiPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const access = await requireVendorStorePage(storeId);
  if (!(await sellerApiNavVisible(prisma, access.storeId))) notFound();
  const [panel, account] = await Promise.all([
    loadSellerApiPanel(prisma, access.storeId),
    prisma.user.findUnique({ where: { id: access.user.id }, select: { passwordAuthEnabled: true } }),
  ]);
  const keys: VendorApiKeyRow[] = panel.keys.map((key) => ({
    id: key.id, name: key.name, label: key.label, scopes: key.scopes, state: key.state,
    created: formatOrderDateTime(key.createdAt), lastUsed: key.lastUsedAt ? formatOrderDateTime(key.lastUsedAt) : null, expires: formatOrderDateTime(key.expiresAt),
  }));
  const soon = panel.keys.filter((key) => key.expiresSoon);
  // grid-cols-[minmax(0,1fr)]: the wide tables scroll inside their own box instead of widening the page (375 px run).
  return <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-6" data-seller-api-page>
    <VendorPageHeader title={T.title} description={T.intro} action={<ButtonLink href="/seller-api" variant="secondary" size="sm" pill={false} data-seller-api-docs-link="">{T.docsLink}</ButtonLink>}/>
    {soon.map((key) => <p key={key.id} role="status" className="rounded-control border border-gold-200 bg-gold-100 px-4 py-3 text-sm font-medium text-gold-700" data-seller-api-expiry-warning>
      {T.expiryWarning(key.name, formatOrderDateTime(key.expiresAt).split(",")[0])}
    </p>)}
    <VendorApiKeys storeId={access.storeId} keys={keys} canCreate={panel.liveKeys < SELLER_API_MAX_LIVE_KEYS_PER_STORE} needsPassword={account?.passwordAuthEnabled ?? true}/>
    <section className="rounded-card border border-line bg-white p-4 sm:p-6" aria-labelledby="seller-api-journal" data-seller-api-journal>
      <h2 id="seller-api-journal" className="text-lg font-semibold text-fg">{T.journalTitle}</h2>
      <p className="mt-1 text-sm text-fg-secondary">{T.journalIntro}</p>
      {panel.lastSyncAt && <p className="mt-3 text-sm font-medium text-fg-body" data-seller-api-last-sync>{T.journalLastSync(formatOrderDateTime(panel.lastSyncAt))}</p>}
      {panel.journal.length === 0
        ? <p className="mt-4 text-sm text-fg-muted">{T.journalEmpty}</p>
        : <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-line text-xs font-semibold text-fg-secondary">
              <tr>{Object.values(T.journalColumns).map((label) => <th key={label} scope="col" className="px-2 py-2">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {panel.journal.map((row) => <tr key={row.id} data-seller-api-journal-row={row.result}>
                <td className="whitespace-nowrap px-2 py-2 text-xs text-fg-secondary">{formatOrderDateTime(row.createdAt)}</td>
                <td className="px-2 py-2 font-mono text-xs text-fg-secondary">{row.keyLabel}</td>
                <td className="px-2 py-2">{T.journalOperations[row.endpoint as keyof typeof T.journalOperations] ?? row.endpoint}</td>
                <td className={row.result === "ok" ? "px-2 py-2 font-medium text-primary" : "px-2 py-2 font-medium text-danger"}>{T.journalResults[row.result]}</td>
                <td className="px-2 py-2 tabular-nums">{row.itemsChanged}</td>
                <td className="px-2 py-2 tabular-nums">{row.itemsRefused}</td>
                <td className="px-2 py-2 font-mono text-xs text-fg-secondary">{row.errorCodes.join(", ") || "—"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </section>
  </div>;
}
