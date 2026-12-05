import { redirect } from "next/navigation";
import AdminShell from "@/components/admin-shell";
import { Badge, Block, date, empty, FullIpNotice, FullIpToggle, Ip, RowTable, SecurityCenterHeader } from "@/components/security-center-ui";
import { recordFullIpView } from "@/lib/security-center-data";
import { AdminCloseAllDevices, AdminDeviceRowActions } from "@/components/admin-user-devices-actions";
import { buttonClass, inputClass } from "@/components/admin-ui/styles";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import { requireRole } from "@/lib/auth";
import { requireSecurityPermission } from "@/lib/security-monitoring/permissions";
import { findUserByLoginEmail } from "@/lib/login-user-lookup";
import { adminRoleLabel } from "@/lib/admin-power-1";
import { prisma } from "@/lib/prisma";
import { loadDevices, type DeviceState } from "@/lib/user-devices";
import { DEVICES_1_REUSED as R, DEVICES_1_TEXT as T, DEVICES_2_TEXT as T2 } from "@/lib/devices-text";

export const dynamic = "force-dynamic";

const STATE: Record<DeviceState, { tone: "good" | "neutral" | "bad"; label: string }> = {
  active: { tone: "good", label: R.active },
  closed: { tone: "neutral", label: T.stateClosed },
  blocked: { tone: "bad", label: T.stateBlocked },
};

/**
 * DEVICES-1 "Cihazlar" tab: one account (exact e-mail, the login lookup) and its devices. Viewing needs security.view;
 * the buttons need security.respond and are offered only for seller / customer accounts (admins manage their own
 * sessions on /admin/security/sessions). IPs are masked; DEVICES-2: the full IP only with ?ip=full after the
 * SECURITY_FULL_IP_VIEW audit row (auto-refresh is off meanwhile). Read-only page; actions go through the audited API.
 */
export default async function AdminSecurityDevicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requireRole("ADMIN");
  if (!admin || !requireSecurityPermission(admin, "security.view")) redirect("/admin/login");
  const params = await searchParams;
  const raw = Array.isArray(params.email) ? params.email[0] : params.email;
  const email = (raw ?? "").trim().toLowerCase().slice(0, 254);
  const wantsFull = (Array.isArray(params.ip) ? params.ip[0] : params.ip) === "full";
  const now = new Date();
  const account = email ? await findUserByLoginEmail(prisma, email) : null;
  // DEVICES-2 (R4): full IPs only for a shown account and only after the audit row (who viewed whose IPs) was written.
  const full = wantsFull && account ? await recordFullIpView(admin.id, "devices", account.id) : false;
  const devices = account ? await loadDevices(prisma as never, account.id, now, null, { fullIp: full }) : [];
  const canAct = Boolean(account && requireSecurityPermission(admin, "security.respond") && (account.role === "CUSTOMER" || account.role === "VENDOR"));

  return <AdminShell email={admin.email} messagingEnabled={await adminMessagingNavEnabled()}>
    <SecurityCenterHeader active="devices" renderedAt={now.toISOString()} fullIp={full}
      actions={account ? <FullIpToggle action="/admin/security-center/devices" full={full} keep={{ email }}/> : undefined}/>
    <FullIpNotice wanted={wantsFull && Boolean(account)} full={full}/>
    <Block title={T.adminTitle} note={T.adminDescription}>
      <form method="get" action="/admin/security-center/devices" className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium text-fg-body sm:max-w-md">{T.searchLabel}
          <input type="email" name="email" required maxLength={254} defaultValue={email} autoComplete="off" className={inputClass} />
        </label>
        <button type="submit" className={buttonClass("primary")}>{T.searchButton}</button>
      </form>
      {email && !account && <div className="mt-4">{empty(T.accountNotFound)}</div>}
      {account && <div className="mt-5 grid gap-4" data-device-account="">
        <p className="flex flex-wrap items-center gap-2 text-sm text-fg-body">
          <b className="break-all text-fg">{account.email}</b>
          <span>· {adminRoleLabel(account.role)}</span>
          {!account.isActive && <Badge tone="neutral">deaktiv</Badge>}
        </p>
        {canAct && devices.length > 0 && <AdminCloseAllDevices userId={account.id} />}
        {!devices.length ? empty(T.noDevices) : <RowTable head={[T.columnDevice, full ? "IP" : T.columnIp, T.columnFirstLogin, T.columnLastActive, T.columnState, ...(canAct ? [""] : [])]}
          rows={devices.map((device) => ({ key: device.key, cells: [
            <span key="d" data-device-label="">{device.label ?? R.unknownDevice}</span>,
            <Ip key="ip" value={full && device.ipFull ? device.ipFull : device.ipMasked} />,
            <span key="f" className="whitespace-nowrap">{date(device.firstLogin)}</span>,
            <span key="l" className="whitespace-nowrap" data-device-last-active="">{device.lastActive ? date(device.lastActive) : T2.unknownTime}</span>,
            <span key="s" data-device-state={device.state}><Badge tone={STATE[device.state].tone}>{STATE[device.state].label}</Badge></span>,
            ...(canAct ? [<AdminDeviceRowActions key="a" userId={account.id} device={{ sessionId: device.sessionId, blockId: device.blockId, state: device.state, blockable: device.blockable }} />] : []),
          ] }))} />}
        <p className="text-xs leading-5 text-fg-secondary">{T.limitNote}</p>
        <p className="text-xs text-fg-secondary">{T.timesNote}</p>
      </div>}
    </Block>
  </AdminShell>;
}
