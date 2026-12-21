/**
 * DEVICES-1: the devices of one account (sessions grouped by the browser's device-cookie hash) and the actions on them.
 *  - A device = all sessions with the same deviceHash. A session from before DEVICES-1 (deviceHash null) is its own
 *    device, shown as "Naməlum cihaz": it can be closed, never blocked.
 *  - States: "blocked" (an active DeviceBlock row; wins), "active" (an open, unexpired session), else "closed" when
 *    its newest session was closed (logout, close, block) or "expired" (DEVICES-2 N15) when it simply ran out.
 *  - The list: open sessions + sessions created in the last 90 days (max 200 rows) + active blocks.
 *  - Actions run in ONE transaction with their audit row (entity User = the account; metadata: an 8-character session
 *    prefix and counts, never the device hash or the IP). The device is named by one of its session ids (UUID); the
 *    hash never leaves the server.
 * The caller checks who may act (admin: security.respond + CUSTOMER / VENDOR accounts only; seller: own account).
 */
import { SESSION_END, type SessionEndReason } from "@/lib/staff-devices-text";

export const DEVICE_LIST_DAYS = 90;
/** ADMIN-STAFF-3: who ended the sessions: the admin (owner) closing them, or the seller closing their own. */
const endedBy = (by: "admin" | "seller"): SessionEndReason => (by === "admin" ? SESSION_END.owner : SESSION_END.self);
export const DEVICE_LIST_MAX_SESSIONS = 200;

export const DEVICE_AUDIT_ACTIONS = {
  adminClosed: "USER_DEVICE_CLOSED",
  adminClosedAll: "USER_DEVICES_CLOSED",
  blocked: "USER_DEVICE_BLOCKED",
  unblocked: "USER_DEVICE_UNBLOCKED",
  sellerClosed: "SELLER_DEVICE_CLOSED",
} as const;

export type DeviceState = "active" | "closed" | "expired" | "blocked";
/** `ipFull` is selected only for the admin's audited full-IP view (loadDevices `fullIp`). */
export type SessionRow = { id: string; createdAt: Date; lastSeenAt: Date | null; expiresAt: Date; revokedAt: Date | null; ipMasked: string | null; ipFull?: string | null; userAgent: string | null; deviceHash: string | null };
export type BlockRow = { id: string; deviceHash: string; label: string | null; blockedAt: Date };
export type DeviceView = {
  /** Stable React key; never the hash. */
  key: string;
  /** The newest session of the device: names the device in close / block requests. Null for a block-only row. */
  sessionId: string | null;
  /** Set when the device is blocked: names it in an unblock request. */
  blockId: string | null;
  label: string | null;
  ipMasked: string | null;
  /** DEVICES-2 (R4): the full IP of the same session as `ipMasked`; null unless loaded for the audited admin view. */
  ipFull: string | null;
  /** The earliest login of the device; null for a block-only row (its sessions are outside the list window). */
  firstLogin: Date | null;
  /**
   * DEVICES-2 (R3): the newest RECORDED activity (lastSeenAt) of the device's sessions, or null ("məlum deyil") when
   * none was recorded. Never the login time or the block time.
   */
  lastActive: Date | null;
  state: DeviceState;
  current: boolean;
  /** False for a session from before DEVICES-1 (no device cookie): close only. */
  blockable: boolean;
};

const sessionRef = (id: string) => id.slice(0, 8);

/**
 * Pure: sessions + active blocks -> device rows, the most recently active first. DEVICES-2 (R3): sorted by the
 * recorded activity; a device without one sorts by its newest login (a block-only row by its block time). Those sort
 * keys are never shown as activity.
 */
export function groupDevices(sessions: readonly SessionRow[], blocks: readonly BlockRow[], now: Date, currentSessionId: string | null): DeviceView[] {
  const groups = new Map<string, SessionRow[]>();
  for (const row of sessions) {
    const key = row.deviceHash ? `d:${row.deviceHash}` : `s:${row.id}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const blockByHash = new Map(blocks.map((block) => [block.deviceHash, block]));
  const devices: Array<{ view: DeviceView; sortAt: number }> = [];
  for (const rows of groups.values()) {
    const newest = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const hash = newest[0].deviceHash;
    const block = hash ? blockByHash.get(hash) : undefined;
    if (hash) blockByHash.delete(hash);
    const open = rows.some((row) => !row.revokedAt && row.expiresAt > now);
    const seen = rows.flatMap((row) => (row.lastSeenAt ? [row.lastSeenAt.getTime()] : []));
    const lastActive = seen.length ? new Date(Math.max(...seen)) : null;
    // The newest session that has an IP: its masked and (admin view only) full form describe the same address.
    const ipRow = newest.find((row) => row.ipMasked || row.ipFull);
    devices.push({ sortAt: lastActive?.getTime() ?? newest[0].createdAt.getTime(), view: {
      key: newest[0].id,
      sessionId: newest[0].id,
      blockId: block?.id ?? null,
      label: newest.find((row) => row.userAgent)?.userAgent ?? block?.label ?? null,
      ipMasked: ipRow?.ipMasked ?? null,
      ipFull: ipRow?.ipFull ?? null,
      firstLogin: new Date(Math.min(...rows.map((row) => row.createdAt.getTime()))),
      lastActive,
      state: block ? "blocked" : open ? "active" : newest[0].revokedAt ? "closed" : "expired",
      current: Boolean(currentSessionId && rows.some((row) => row.id === currentSessionId)),
      blockable: Boolean(hash),
    } });
  }
  // A blocked device whose sessions are older than the list window still shows (so it can be unblocked). Its login
  // and activity are not in the list: shown as unknown, not as the block time.
  for (const block of blockByHash.values()) {
    devices.push({ sortAt: block.blockedAt.getTime(), view: { key: `block:${block.id}`, sessionId: null, blockId: block.id, label: block.label, ipMasked: null, ipFull: null, firstLogin: null, lastActive: null, state: "blocked", current: false, blockable: true } });
  }
  return devices.sort((a, b) => b.sortAt - a.sortAt).map((device) => device.view);
}

type Where = Record<string, unknown>;
export type DevicesTx = {
  authSession: {
    findMany(args: { where: Where; orderBy: Where; take: number; select: Where }): Promise<SessionRow[]>;
    findFirst(args: { where: Where; select: Where }): Promise<{ id: string; deviceHash: string | null; userAgent: string | null } | null>;
    updateMany(args: { where: Where; data: { revokedAt: Date; revokedReason?: SessionEndReason } }): Promise<{ count: number }>;
  };
  deviceBlock: {
    findMany(args: { where: Where; select: Where }): Promise<BlockRow[]>;
    upsert(args: { where: Where; create: Where; update: Where }): Promise<{ id: string }>;
    updateMany(args: { where: Where; data: Where }): Promise<{ count: number }>;
  };
  auditLog: { create(args: { data: Where }): Promise<unknown> };
};
export type DevicesDb = DevicesTx & { $transaction<T>(work: (tx: DevicesTx) => Promise<T>): Promise<T> };

const SESSION_SELECT = { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, revokedAt: true, ipMasked: true, userAgent: true, deviceHash: true } as const;

/**
 * DEVICES-2 (R4): `fullIp` adds the full IP to the read; only the admin page passes it, and only after the
 * SECURITY_FULL_IP_VIEW audit row was written. The seller page never does, so a full IP never reaches it.
 */
export async function loadDevices(db: Pick<DevicesTx, "authSession" | "deviceBlock">, userId: string, now: Date, currentSessionId: string | null, options: { fullIp?: boolean } = {}): Promise<DeviceView[]> {
  const since = new Date(now.getTime() - DEVICE_LIST_DAYS * 24 * 60 * 60 * 1000);
  const [sessions, blocks] = await Promise.all([
    db.authSession.findMany({
      where: { userId, OR: [{ revokedAt: null, expiresAt: { gt: now } }, { createdAt: { gte: since } }] },
      orderBy: { createdAt: "desc" }, take: DEVICE_LIST_MAX_SESSIONS, select: options.fullIp ? { ...SESSION_SELECT, ipFull: true } : SESSION_SELECT,
    }),
    db.deviceBlock.findMany({ where: { userId, unblockedAt: null }, select: { id: true, deviceHash: true, label: true, blockedAt: true } }),
  ]);
  return groupDevices(sessions, blocks, now, currentSessionId);
}

async function findDevice(tx: DevicesTx, userId: string, sessionId: string) {
  return tx.authSession.findFirst({ where: { id: sessionId, userId }, select: { id: true, deviceHash: true, userAgent: true } });
}
/** The open sessions of one device: every session with its hash, or just this one for an old session. */
const deviceSessions = (userId: string, device: { id: string; deviceHash: string | null }) =>
  (device.deviceHash ? { userId, deviceHash: device.deviceHash, revokedAt: null } : { id: device.id, userId, revokedAt: null });

export type DeviceActionResult =
  | { ok: true; count: number }
  | { ok: false; reason: "not-found" | "current" | "not-blockable" };

/**
 * Close one device: its open sessions are revoked (it can log in again). `keepSessionId` (seller): the device that
 * holds this session is refused ("current"; to leave, log out).
 */
export async function closeDevice(db: DevicesDb, input: { actorId: string; userId: string; sessionId: string; by: "admin" | "seller"; keepSessionId?: string | null; now?: Date }): Promise<DeviceActionResult> {
  return db.$transaction(async (tx) => {
    const device = await findDevice(tx, input.userId, input.sessionId);
    if (!device) return { ok: false, reason: "not-found" } as const;
    if (input.keepSessionId) {
      const current = await findDevice(tx, input.userId, input.keepSessionId);
      if (current && (current.id === device.id || (current.deviceHash && current.deviceHash === device.deviceHash))) return { ok: false, reason: "current" } as const;
    }
    const { count } = await tx.authSession.updateMany({ where: deviceSessions(input.userId, device), data: { revokedAt: input.now ?? new Date(), revokedReason: endedBy(input.by) } });
    await tx.auditLog.create({ data: { actorId: input.actorId, action: input.by === "admin" ? DEVICE_AUDIT_ACTIONS.adminClosed : DEVICE_AUDIT_ACTIONS.sellerClosed, entityType: "User", entityId: input.userId, metadata: { scope: "single", session: sessionRef(device.id), count } } });
    return { ok: true, count } as const;
  });
}

/** Close every device (admin) or every device except the one holding `keepSessionId` (seller "others"). */
export async function closeAllDevices(db: DevicesDb, input: { actorId: string; userId: string; by: "admin" | "seller"; keepSessionId?: string | null; now?: Date }): Promise<DeviceActionResult> {
  return db.$transaction(async (tx) => {
    const keep = input.keepSessionId ? { id: { not: input.keepSessionId } } : {};
    const { count } = await tx.authSession.updateMany({ where: { userId: input.userId, revokedAt: null, ...keep }, data: { revokedAt: input.now ?? new Date(), revokedReason: endedBy(input.by) } });
    await tx.auditLog.create({ data: { actorId: input.actorId, action: input.by === "admin" ? DEVICE_AUDIT_ACTIONS.adminClosedAll : DEVICE_AUDIT_ACTIONS.sellerClosed, entityType: "User", entityId: input.userId, metadata: { scope: input.keepSessionId ? "others" : "all", count } } });
    return { ok: true, count } as const;
  });
}

/**
 * Block a device (admin): one DeviceBlock row per (account, device) + its open sessions revoked. Old sessions: refused.
 * ADMIN-STAFF-3: `keepSessionId` (the owner on their own account): the device holding this session is refused ("current").
 */
export async function blockDevice(db: DevicesDb, input: { adminId: string; userId: string; sessionId: string; keepSessionId?: string | null; now?: Date }): Promise<DeviceActionResult> {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const device = await findDevice(tx, input.userId, input.sessionId);
    if (!device) return { ok: false, reason: "not-found" } as const;
    if (input.keepSessionId) {
      const current = await findDevice(tx, input.userId, input.keepSessionId);
      if (current && (current.id === device.id || (current.deviceHash && current.deviceHash === device.deviceHash))) return { ok: false, reason: "current" } as const;
    }
    if (!device.deviceHash) return { ok: false, reason: "not-blockable" } as const;
    await tx.deviceBlock.upsert({
      where: { userId_deviceHash: { userId: input.userId, deviceHash: device.deviceHash } },
      create: { userId: input.userId, deviceHash: device.deviceHash, label: device.userAgent, blockedAt: now, blockedById: input.adminId },
      update: { label: device.userAgent, blockedAt: now, blockedById: input.adminId, unblockedAt: null, unblockedById: null },
    });
    const { count } = await tx.authSession.updateMany({ where: deviceSessions(input.userId, device), data: { revokedAt: now, revokedReason: SESSION_END.owner } });
    await tx.auditLog.create({ data: { actorId: input.adminId, action: DEVICE_AUDIT_ACTIONS.blocked, entityType: "User", entityId: input.userId, metadata: { session: sessionRef(device.id), count } } });
    return { ok: true, count } as const;
  });
}

/** Unblock (admin): the device may log in again; its sessions stay closed. */
export async function unblockDevice(db: DevicesDb, input: { adminId: string; userId: string; blockId: string; now?: Date }): Promise<DeviceActionResult> {
  return db.$transaction(async (tx) => {
    const { count } = await tx.deviceBlock.updateMany({ where: { id: input.blockId, userId: input.userId, unblockedAt: null }, data: { unblockedAt: input.now ?? new Date(), unblockedById: input.adminId } });
    if (!count) return { ok: false, reason: "not-found" } as const;
    await tx.auditLog.create({ data: { actorId: input.adminId, action: DEVICE_AUDIT_ACTIONS.unblocked, entityType: "User", entityId: input.userId, metadata: { block: input.blockId.slice(0, 8) } } });
    return { ok: true, count } as const;
  });
}
