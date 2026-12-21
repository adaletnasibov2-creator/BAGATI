/**
 * ADMIN-STAFF-3: staff devices in the security center ("İşçilər" tab), the logout reason and the new-device alert.
 *  - A device is the same as on the "Cihazlar" tab (lib/user-devices.ts groupDevices: sessions grouped by the device
 *    cookie's hash); the buttons use the same audited route. Only the owner sees this (security center = owner only).
 *  - Country ("Yer"): Cloudflare's CF-IPCountry, read ONLY when the trusted Cloudflare IP is (the same trust as the IP);
 *    ADMIN sessions only. Shown as the Azerbaijani country name from the built-in list, on the server.
 *  - New-device alert: a STAFF login (never the owner's own) from a device cookie this account had no session from before.
 *    Marked on the session row (newDevice), shown to the owner until "Tanıyıram" (newDeviceSeenAt). Deciding it never
 *    blocks a login: a failed read means "not new". The owner's e-mail is queued in the outbox after the login, never
 *    awaited by it; a failure is logged and dropped (the panel alert does not need it).
 * No raw device token, cookie or session id is shown or stored here; audit rows carry an 8-character session prefix.
 */
import { formatBakuDateTime } from "@/lib/admin-audit-log";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { ADMIN_IDLE_TIMEOUT_MS } from "@/lib/session-policy";
import { groupDevices, DEVICE_LIST_DAYS, DEVICE_LIST_MAX_SESSIONS, type DeviceView, type SessionRow } from "@/lib/user-devices";
import { SESSION_END, STAFF_DEVICES_REUSED, STAFF_DEVICES_TEXT, type SessionEndReason } from "@/lib/staff-devices-text";
import type { AnyAdminLevel } from "@/lib/admin-sections";

export const STAFF_ALERTS_LIMIT = 5;
export const STAFF_LOGINS_PER_PERSON = 10;
export const STAFF_PEOPLE_MAX = 50;
export const STAFF_DEVICE_AUDIT = { acknowledged: "ADMIN_NEW_DEVICE_ACKNOWLEDGED" } as const;
export const STAFF_NEW_DEVICE_TEMPLATE = "ADMIN_STAFF_NEW_DEVICE";

/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma client / transaction client, or an in-memory stand-in in tests */
type Db = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Cloudflare's country code, only behind the trusted Cloudflare IP. "XX" (unknown) and "T1" (Tor) count as unknown. */
export function trustedCloudflareCountry(headers: Headers, trustedProxy?: boolean): string | null {
  if (!trustedCloudflareClientIp(headers, trustedProxy)) return null;
  const code = (headers.get("cf-ipcountry") ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) && code !== "XX" && code !== "T1" ? code : null;
}

const regionNames = (() => { try { return new Intl.DisplayNames(["az"], { type: "region" }); } catch { return null; } })();
/** The Azerbaijani country name (built-in list), or T43 when unknown. Server-side only (one ICU, no hydration). */
export function placeText(code: string | null | undefined): string {
  if (!code || !/^[A-Z]{2}$/.test(code)) return STAFF_DEVICES_TEXT.placeUnknown;
  try { return regionNames?.of(code) ?? code; } catch { return code; }
}

/**
 * For createSession of an ADMIN account, BEFORE the session row exists: is this a staff login from a device the account
 * never used? The owner's own logins are never "new" (nobody to tell). Any read error answers "not new" (never blocks).
 */
export async function staffNewDevice(db: Db, input: { userId: string; deviceHash: string }): Promise<boolean> {
  try {
    const staff = await db.adminStaff.findUnique({ where: { userId: input.userId }, select: { level: true } });
    if (!staff || staff.level === "OWNER") return false;
    const seen = await db.authSession.findFirst({ where: { userId: input.userId, deviceHash: input.deviceHash }, select: { id: true } });
    return !seen;
  } catch {
    return false;
  }
}

/** The owner's e-mail about a new staff device: one outbox row per session (dedupe key). Throws on failure (caller logs). */
export async function queueNewDeviceEmail(db: Db, enqueue: (db: Db, input: { eventKey: string; recipient: string; template: string; payload: Record<string, string> }) => Promise<void>, input: { sessionId: string }): Promise<boolean> {
  const session = await db.authSession.findUnique({ where: { id: input.sessionId }, select: { createdAt: true, userAgent: true, newDevice: true, user: { select: { email: true } } } });
  if (!session?.newDevice) return false;
  const owner = await db.adminStaff.findFirst({ where: { level: "OWNER" }, select: { user: { select: { email: true, isActive: true } } } });
  if (!owner?.user?.isActive || !owner.user.email) return false;
  await enqueue(db, {
    eventKey: `staff-new-device:${input.sessionId}`,
    recipient: owner.user.email,
    template: STAFF_NEW_DEVICE_TEMPLATE,
    payload: { email: session.user.email, device: session.userAgent ?? STAFF_DEVICES_REUSED.unknownDevice, time: formatBakuDateTime(session.createdAt) },
  });
  return true;
}

export type NewDeviceAlert = { sessionId: string; text: string };

/** The owner's open alerts, newest first (partial index AuthSession_newDevice_open_idx). Texts are complete (T41). */
export async function loadNewDeviceAlerts(db: Db, limit = STAFF_ALERTS_LIMIT): Promise<NewDeviceAlert[]> {
  const rows: { id: string; createdAt: Date; userAgent: string | null; user: { email: string } }[] = await db.authSession.findMany({
    where: { newDevice: true, newDeviceSeenAt: null, user: { role: "ADMIN" } },
    orderBy: { createdAt: "desc" }, take: limit,
    select: { id: true, createdAt: true, userAgent: true, user: { select: { email: true } } },
  });
  return rows.map((row) => ({ sessionId: row.id, text: STAFF_DEVICES_TEXT.alert(row.user.email, row.userAgent ?? STAFF_DEVICES_REUSED.unknownDevice, formatBakuDateTime(row.createdAt)) }));
}

/** "Tanıyıram": the alert is closed once, with one audit row (entity = the staff account). False when already closed. */
export function acknowledgeNewDevice(db: Db, input: { ownerId: string; sessionId: string; now?: Date }): Promise<boolean> {
  return db.$transaction(async (tx: Db) => {
    const row = await tx.authSession.findFirst({ where: { id: input.sessionId, newDevice: true, newDeviceSeenAt: null }, select: { userId: true } });
    if (!row) return false;
    const { count } = await tx.authSession.updateMany({ where: { id: input.sessionId, newDevice: true, newDeviceSeenAt: null }, data: { newDeviceSeenAt: input.now ?? new Date() } });
    if (count !== 1) return false;
    await tx.auditLog.create({ data: { actorId: input.ownerId, action: STAFF_DEVICE_AUDIT.acknowledged, entityType: "User", entityId: row.userId, metadata: { session: input.sessionId.slice(0, 8) } } });
    return true;
  });
}

type StaffSessionRow = SessionRow & { country: string | null; revokedReason: string | null };
export type StaffDeviceView = DeviceView & { country: string | null };
/** How one login ended: still open, or when and why (null reason: ended before this step; shown as "Bağlanıb"). */
export type LoginEnd = { kind: "open" } | { kind: "ended"; at: Date | null; reason: SessionEndReason | null };
export type StaffLoginView = { id: string; label: string | null; country: string | null; loginAt: Date; end: LoginEnd };
export type StaffPerson = { userId: string; email: string; name: string | null; level: AnyAdminLevel; isActive: boolean; self: boolean; devices: StaffDeviceView[]; logins: StaffLoginView[] };

const REASONS: readonly string[] = Object.values(SESSION_END);
/**
 * An admin session ends after 2 idle hours, but nothing is written until its next request. For the lists it counts as
 * ended at that moment (state "expired"), never as active.
 */
function effectiveExpiry(row: SessionRow): Date {
  const idleEnd = new Date((row.lastSeenAt ?? row.createdAt).getTime() + ADMIN_IDLE_TIMEOUT_MS);
  return idleEnd < row.expiresAt ? idleEnd : row.expiresAt;
}

/** Pure: one login's end. A closed session keeps its stored reason; one that ran out or went idle is "Müddəti bitib". */
export function loginEnd(row: { revokedAt: Date | null; revokedReason: string | null; expiresAt: Date; lastSeenAt: Date | null; createdAt: Date }, now: Date): LoginEnd {
  if (row.revokedAt) return { kind: "ended", at: row.revokedAt, reason: REASONS.includes(row.revokedReason ?? "") ? row.revokedReason as SessionEndReason : null };
  const end = effectiveExpiry({ ...row, id: "", ipMasked: null, userAgent: null, deviceHash: null });
  if (end > now) return { kind: "open" };
  // Ran out (12 hours: exact time) or went idle (the moment is not known exactly: no time, only the reason).
  return { kind: "ended", at: end.getTime() === row.expiresAt.getTime() ? row.expiresAt : null, reason: SESSION_END.expired };
}

const SELECT = { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, revokedAt: true, ipMasked: true, userAgent: true, deviceHash: true, country: true, revokedReason: true } as const;
const LEVEL_ORDER: readonly string[] = ["OWNER", "CEO", "MANAGER", "HELPER"];

/** Everybody in AdminStaff (the owner first) with devices and latest logins. Bounded: 50 people, 200 sessions each. */
export async function loadStaffDevices(db: Db, input: { now: Date; viewerId: string; currentSessionId: string | null }): Promise<StaffPerson[]> {
  const people: { userId: string; level: AnyAdminLevel; displayName: string | null; createdAt: Date; user: { email: string; isActive: boolean; role: string } }[] = await db.adminStaff.findMany({
    select: { userId: true, level: true, displayName: true, createdAt: true, user: { select: { email: true, isActive: true, role: true } } },
    orderBy: { createdAt: "asc" }, take: STAFF_PEOPLE_MAX,
  });
  const since = new Date(input.now.getTime() - DEVICE_LIST_DAYS * 24 * 60 * 60 * 1000);
  const rows = people.filter((person) => person.user.role === "ADMIN").sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level));
  const result: StaffPerson[] = [];
  for (const person of rows) {
    const [sessions, blocks] = await Promise.all([
      db.authSession.findMany({ where: { userId: person.userId, OR: [{ revokedAt: null, expiresAt: { gt: input.now } }, { createdAt: { gte: since } }] }, orderBy: { createdAt: "desc" }, take: DEVICE_LIST_MAX_SESSIONS, select: SELECT }) as Promise<StaffSessionRow[]>,
      db.deviceBlock.findMany({ where: { userId: person.userId, unblockedAt: null }, select: { id: true, deviceHash: true, label: true, blockedAt: true } }),
    ]);
    // Idle admin sessions count as ended in the device states too (they are, from the next request on).
    const effective = sessions.map((row) => ({ ...row, expiresAt: effectiveExpiry(row) }));
    const byId = new Map(sessions.map((row) => [row.id, row]));
    const devices = groupDevices(effective, blocks, input.now, person.userId === input.viewerId ? input.currentSessionId : null).map((device) => {
      const newest = device.sessionId ? byId.get(device.sessionId) : undefined;
      const sameDevice = newest ? sessions.filter((row) => (newest.deviceHash ? row.deviceHash === newest.deviceHash : row.id === newest.id)) : [];
      return { ...device, country: sameDevice.find((row) => row.country)?.country ?? null };
    });
    const logins = sessions.slice(0, STAFF_LOGINS_PER_PERSON).map((row) => ({ id: row.id, label: row.userAgent, country: row.country, loginAt: row.createdAt, end: loginEnd(row, input.now) }));
    result.push({ userId: person.userId, email: person.user.email, name: person.displayName, level: person.level, isActive: person.user.isActive, self: person.userId === input.viewerId, devices, logins });
  }
  return result;
}

/** The text of a login's end (Çıxış vaxtı): "Aktiv", or the time with the reason. */
export function loginEndText(end: LoginEnd): string {
  if (end.kind === "open") return STAFF_DEVICES_REUSED.active;
  const reason = end.reason === SESSION_END.self ? STAFF_DEVICES_TEXT.reasonSelf
    : end.reason === SESSION_END.owner ? STAFF_DEVICES_TEXT.reasonOwner
      : end.reason === SESSION_END.expired ? STAFF_DEVICES_REUSED.reasonExpired
        : STAFF_DEVICES_REUSED.closedNoReason;
  return end.at ? `${formatBakuDateTime(end.at)} · ${reason}` : reason;
}
