import Link from "next/link";
import { redirect } from "next/navigation";
import AdminShell from "@/components/admin-shell";
import { Badge, Block, date, empty, FullIpNotice, FullIpToggle, Ip, linkClass, RowTable, SecurityCenterHeader } from "@/components/security-center-ui";
import { recordFullIpView } from "@/lib/security-center-data";
import { AdminCloseAllDevices, AdminDeviceRowActions } from "@/components/admin-user-devices-actions";
import { buttonClass, inputClass } from "@/components/admin-ui/styles";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import { adminDeniedPath, requireRole } from "@/lib/auth";
import { requireSecurityPermission } from "@/lib/security-monitoring/permissions";
import { findUserByLoginEmail } from "@/lib/login-user-lookup";
import { adminRoleLabel } from "@/lib/admin-power-1";
import { prisma } from "@/lib/prisma";
import { loadDevices, type DeviceState } from "@/lib/user-devices";
import { loadSellerPage, looksLikeFullEmail, sellerPageNumber, sellerSearchText } from "@/lib/admin-seller-picker";
import { DEVICES_1_REUSED as R, DEVICES_1_TEXT as T, DEVICES_2_REUSED as R2, DEVICES_2_TEXT as T2 } from "@/lib/devices-text";

export const dynamic = "force-dynamic";

const STATE: Record<DeviceState, { tone: "good" | "neutral" | "bad"; label: string }> = {
  active: { tone: "good", label: R.active },
  closed: { tone: "neutral", label: T.stateClosed },
  expired: { tone: "neutral", label: T2.stateExpired },
  blocked: { tone: "bad", label: T.stateBlocked },
};

const PATH = "/admin/security-center/devices";
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const hrefWith = (query: Record<string, string | undefined>) => {
  const entries = Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1]));
  return entries.length ? `${PATH}?${new URLSearchParams(entries).toString()}` : PATH;
};

/**
 * DEVICES-1 "Cihazlar" tab: one account and its devices. Viewing needs security.view; the buttons need
 * security.respond and are offered only for seller / customer accounts (admins manage their own sessions on
 * /admin/security/sessions). IPs are masked; DEVICES-2: the full IP only with ?ip=full after the SECURITY_FULL_IP_VIEW
 * audit row (auto-refresh is off meanwhile). Read-only page; actions go through the audited API.
 *
 * DEVICES-2 (R1): without a selected account the tab lists the sellers (newest first, 20 per page) with a "contains"
 * search on e-mail, seller name and store name (lib/admin-seller-picker.ts). A row opens the account with ?u=<user id>
 * (no e-mail in the URL). A full e-mail typed into the search opens that account of any role (the login lookup), as
 * before; the old ?email= links keep working.
 */
export default async function AdminSecurityDevicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requireRole("ADMIN");
  if (!admin || !requireSecurityPermission(admin, "security.view")) redirect(await adminDeniedPath());
  const params = await searchParams;
  const q = sellerSearchText(one(params.q));
  const page = sellerPageNumber(one(params.page));
  const selectedId = (one(params.u) ?? "").trim().slice(0, 64);
  const legacy = (one(params.email) ?? "").trim().toLowerCase().slice(0, 254);
  const wantsFull = one(params.ip) === "full";
  const now = new Date();
  // Selected account: ?u= (primary key) or a full e-mail (old ?email= link, or typed into the search: index probe).
  const email = legacy || (looksLikeFullEmail(q) ? q.toLowerCase() : "");
  const account = selectedId
    ? await prisma.user.findUnique({ where: { id: selectedId } })
    : email ? await findUserByLoginEmail(prisma, email) : null;
  // DEVICES-2 (R4): full IPs only for a shown account and only after the audit row (who viewed whose IPs) was written.
  const full = wantsFull && account ? await recordFullIpView(admin.id, "devices", account.id) : false;
  const devices = account ? await loadDevices(prisma as never, account.id, now, null, { fullIp: full }) : [];
  const canAct = Boolean(account && requireSecurityPermission(admin, "security.respond") && (account.role === "CUSTOMER" || account.role === "VENDOR"));
  // The list: only when no account is open (a typed full e-mail that matched opens the account instead).
  const sellers = account || selectedId || legacy ? null : await loadSellerPage(prisma, { q, page, now });
  const listQuery = { q: q || undefined, page: page > 1 ? String(page) : undefined };

  return <AdminShell email={admin.email} messagingEnabled={await adminMessagingNavEnabled()}>
    <SecurityCenterHeader active="devices" renderedAt={now.toISOString()} fullIp={full}
      actions={account ? <FullIpToggle action={PATH} full={full} keep={{ u: account.id, ...(q ? { q } : {}) }}/> : undefined}/>
    <FullIpNotice wanted={wantsFull && Boolean(account)} full={full}/>
    <Block title={T.adminTitle} note={T.adminDescription}>
      <form method="get" action={PATH} className="flex flex-wrap items-end gap-2" data-seller-search="">
        <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium text-fg-body sm:max-w-md">{T2.searchLabel}
          <input type="search" name="q" maxLength={100} defaultValue={q} autoComplete="off" aria-describedby="seller-search-hint" className={inputClass} />
        </label>
        <button type="submit" className={buttonClass("primary")}>{T.searchButton}</button>
        <p id="seller-search-hint" className="basis-full text-xs text-fg-secondary">{T2.searchHint}</p>
      </form>

      {sellers && <div className="mt-5 grid gap-3" data-seller-list="">
        {!sellers.rows.length ? empty(email ? T.accountNotFound : q || page > 1 ? T2.noMatch : T2.noSellers) : <RowTable
          head={[R2.seller, R2.email, R2.stores, T2.columnOpenDevices, T.columnLastActive, ""]}
          rows={sellers.rows.map((row) => ({ key: row.userId, cells: [
            <span key="n" className="break-words font-medium text-fg">{row.displayName}{!row.isActive && <span className="ml-2"><Badge tone="neutral">deaktiv</Badge></span>}</span>,
            <span key="e" className="break-all">{row.email}</span>,
            <span key="s" className="break-words">{row.stores.length ? row.stores.join(", ") : "—"}{row.moreStores > 0 && <span className="text-fg-secondary"> {T2.moreStores(row.moreStores)}</span>}</span>,
            <span key="o" data-seller-open-devices="">{row.openDevices}</span>,
            <span key="l" className="whitespace-nowrap">{row.lastActive ? date(row.lastActive) : T2.unknownTime}</span>,
            <Link key="g" href={hrefWith({ u: row.userId, ...listQuery })} prefetch={false} className={linkClass} data-seller-open="">{T.searchButton}</Link>,
          ] }))}/>}
        {q && page === 1 && sellers.hasNext && <p className="text-xs text-fg-secondary">{T2.firstResults}</p>}
        {(page > 1 || sellers.hasNext) && <nav aria-label={R2.pages} className="flex items-center justify-between gap-2 text-sm">
          {page > 1 ? <Link href={hrefWith({ q: q || undefined, page: page > 2 ? String(page - 1) : undefined })} prefetch={false} className="inline-flex min-h-11 items-center rounded-control border border-line px-4">{R2.previous}</Link> : <span />}
          <span className="text-fg-secondary">{page}</span>
          {sellers.hasNext ? <Link href={hrefWith({ q: q || undefined, page: String(page + 1) })} prefetch={false} className="inline-flex min-h-11 items-center rounded-control border border-line px-4">{R2.next}</Link> : <span />}
        </nav>}
      </div>}

      {!account && (selectedId || legacy) && <div className="mt-4">{empty(T.accountNotFound)}</div>}
      {(account || selectedId || legacy) && <Link href={hrefWith(listQuery)} prefetch={false} className={`mt-4 inline-block ${linkClass}`} data-seller-back="">{T2.backToList}</Link>}
      {account && <div className="mt-5 grid gap-4" data-device-account="">
        <p className="flex flex-wrap items-center gap-2 text-sm text-fg-body">
          <b className="break-all text-fg">{account.email}</b>
          <span>· {adminRoleLabel(account.role)}</span>
          {!account.isActive && <Badge tone="neutral">deaktiv</Badge>}
        </p>
        {canAct && devices.length > 0 && <AdminCloseAllDevices userId={account.id} />}
        {!devices.length ? empty(T.noDevices) : <RowTable head={[T.columnDevice, full ? R2.ipFull : T.columnIp, T.columnFirstLogin, T.columnLastActive, T.columnState, ...(canAct ? [""] : [])]}
          rows={devices.map((device) => ({ key: device.key, cells: [
            <span key="d" data-device-label="">{device.label ?? R.unknownDevice}</span>,
            <Ip key="ip" value={full && device.ipFull ? device.ipFull : device.ipMasked} />,
            <span key="f" className="whitespace-nowrap">{date(device.firstLogin)}</span>,
            <span key="l" className="whitespace-nowrap" data-device-last-active="">{device.lastActive ? date(device.lastActive) : T2.unknownTime}</span>,
            <span key="s" data-device-state={device.state}><Badge tone={STATE[device.state].tone}>{STATE[device.state].label}</Badge></span>,
            ...(canAct ? [<AdminDeviceRowActions key="a" userId={account.id} device={{ sessionId: device.sessionId, blockId: device.blockId, state: device.state, blockable: device.blockable }} />] : []),
          ] }))} />}
        {devices.some((device) => !device.label) && <p className="text-xs leading-5 text-fg-secondary" data-unknown-device-note="">{T2.unknownDeviceNote}</p>}
        <p className="text-xs leading-5 text-fg-secondary">{T2.activityNote}</p>
        <p className="text-xs leading-5 text-fg-secondary">{T.limitNote}</p>
        <p className="text-xs text-fg-secondary">{T.timesNote}</p>
      </div>}
    </Block>
  </AdminShell>;
}
