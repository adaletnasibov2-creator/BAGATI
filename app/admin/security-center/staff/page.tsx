import { redirect } from "next/navigation";
import AdminShell from "@/components/admin-shell";
import { Badge, Block, date, empty, RowTable, SecurityCenterHeader } from "@/components/security-center-ui";
import { AdminDeviceRowActions, AdminCloseAllDevices } from "@/components/admin-user-devices-actions";
import { adminMessagingNavEnabled } from "@/lib/messaging-pages";
import { adminDeniedPath, currentSessionId, requireRole } from "@/lib/auth";
import { requireSecurityPermission } from "@/lib/security-monitoring/permissions";
import { prisma } from "@/lib/prisma";
import { ADMIN_LEVEL_LABELS } from "@/lib/admin-sections";
import { loadStaffDevices, loginEndText, placeText } from "@/lib/staff-devices";
import { STAFF_DEVICES_REUSED as R, STAFF_DEVICES_TEXT as T } from "@/lib/staff-devices-text";
import type { DeviceState } from "@/lib/user-devices";

export const dynamic = "force-dynamic";

const STATE: Record<DeviceState, { tone: "good" | "neutral" | "bad"; label: string }> = {
  active: { tone: "good", label: R.active },
  closed: { tone: "neutral", label: R.closedNoReason },
  expired: { tone: "neutral", label: R.reasonExpired },
  blocked: { tone: "bad", label: R.blocked },
};

/**
 * ADMIN-STAFF-3 tab T28: the owner and every staff member, each with devices (T29-T32, state, buttons) and the latest
 * logins (T33 login time, T34 logout time with the reason). Owner only, like the whole security center. The buttons use the
 * audited device route; on the owner's own account the device in use is marked (D28) and has no button (the server
 * refuses it as well), and "close all" (T37) is not offered (the own sessions page closes the others). No IP and no
 * device hash is shown here.
 */
export default async function AdminSecurityStaffPage() {
  const admin = await requireRole("ADMIN");
  if (!admin || !requireSecurityPermission(admin, "security.view")) redirect(await adminDeniedPath());
  const canAct = requireSecurityPermission(admin, "security.respond");
  const now = new Date();
  const people = await loadStaffDevices(prisma, { now, viewerId: admin.id, currentSessionId: await currentSessionId() });
  const staffCount = people.filter((person) => person.level !== "OWNER").length;

  return <AdminShell email={admin.email} messagingEnabled={await adminMessagingNavEnabled()}>
    <SecurityCenterHeader active="staff" renderedAt={now.toISOString()} />
    <div className="grid gap-5" data-staff-devices="">
      {!staffCount && empty(R.noStaff)}
      {people.map((person) => <Block key={person.userId} id={`staff-${person.userId}`} title={`${person.name ?? person.email} · ${ADMIN_LEVEL_LABELS[person.level]}`} note={R.description}>
        <div className="grid gap-4" data-staff-person={person.level}>
          <p className="flex flex-wrap items-center gap-2 text-sm text-fg-body">
            <b className="break-all text-fg">{person.email}</b>
            {!person.isActive && <Badge tone="bad">{R.blockedAccount}</Badge>}
          </p>
          {canAct && !person.self && person.devices.some((device) => device.state === "active") && <AdminCloseAllDevices userId={person.userId} />}
          {!person.devices.length ? empty(R.noDevices) : <RowTable head={[R.device, T.columnPlace, R.firstLogin, R.lastActive, R.state, ...(canAct ? [""] : [])]}
            rows={person.devices.map((device) => ({ key: device.key, cells: [
              <span key="d" data-device-label="">{device.label ?? R.unknownDevice}{device.current && <span className="ml-2"><Badge tone="good">{R.thisDevice}</Badge></span>}</span>,
              <span key="p" data-device-place="">{placeText(device.country)}</span>,
              <span key="f" className="whitespace-nowrap">{date(device.firstLogin)}</span>,
              <span key="l" className="whitespace-nowrap">{date(device.lastActive)}</span>,
              <span key="s" data-device-state={device.state}><Badge tone={STATE[device.state].tone}>{STATE[device.state].label}</Badge></span>,
              ...(canAct ? [device.current ? <span key="a" /> : <AdminDeviceRowActions key="a" userId={person.userId} device={{ sessionId: device.sessionId, blockId: device.blockId, state: device.state, blockable: device.blockable }} />] : []),
            ] }))} />}
          {person.logins.length > 0 && <div>
            <h3 className="text-sm font-semibold text-fg">{R.logins}</h3>
            <div className="mt-2"><RowTable head={[R.device, T.columnPlace, T.columnLogin, T.columnLogout]}
              rows={person.logins.map((login) => ({ key: login.id, cells: [
                <span key="d">{login.label ?? R.unknownDevice}</span>,
                <span key="p">{placeText(login.country)}</span>,
                <span key="i" className="whitespace-nowrap">{date(login.loginAt)}</span>,
                <span key="o" className="break-words" data-login-end={login.end.kind === "open" ? "open" : login.end.reason ?? "none"}>{loginEndText(login.end)}</span>,
              ] }))} /></div>
          </div>}
        </div>
      </Block>)}
    </div>
  </AdminShell>;
}
