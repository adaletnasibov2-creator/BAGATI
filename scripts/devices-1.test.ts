/**
 * DEVICES-1: devices per account (sessions grouped by the device-cookie hash), close / close all / block / unblock,
 * the seller's own close-only list, the login refusal of a blocked device, texts D1-D30, migration and pins.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEVICE_COOKIE, deviceCookie, deviceHashOf, newDeviceToken, readDeviceToken } from "../lib/device-cookie";
import { needsDeviceCookie, newDeviceTokenWeb } from "../lib/device-cookie-edge";
import { DEVICES_1_REUSED, DEVICES_1_TEXT } from "../lib/devices-text";
import {
  blockDevice, closeAllDevices, closeDevice, DEVICE_AUDIT_ACTIONS, groupDevices, loadDevices, unblockDevice,
  type BlockRow, type DevicesDb, type SessionRow,
} from "../lib/user-devices";
import { handleAdminDevices, handleSellerDevices } from "../lib/user-devices-http";
import { auditActionLabel, SECURITY_AUDIT_ACTIONS } from "../lib/audit-action-labels";
import { SECURITY_TABS } from "../lib/security-center-status";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const NOW = new Date("2026-12-05T10:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const HASH_A = "a".repeat(64), HASH_B = "b".repeat(64);

const session = (n: number, over: Partial<SessionRow> = {}): SessionRow => ({
  id: uuid(n), createdAt: ago(600 - n), lastSeenAt: null, expiresAt: later(7), revokedAt: null, ipMasked: "203.0.*.*", userAgent: "Chrome 140 · Android", deviceHash: null, ...over,
});

// ------------------------------------------------------------------------------------------------- fake database
type Row = Record<string, unknown>;
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === "OR") return (value as Row[]).some((clause) => matches(row, clause));
    if (value && typeof value === "object" && !(value instanceof Date)) {
      const op = value as Row;
      if ("not" in op) return row[key] !== op.not;
      if ("gt" in op) return (row[key] as Date) > (op.gt as Date);
      if ("gte" in op) return (row[key] as Date) >= (op.gte as Date);
    }
    return row[key] === value;
  });
}
function fakeDb(sessions: (SessionRow & { userId: string })[], blocks: (BlockRow & { userId: string; unblockedAt: Date | null; blockedById?: string | null; unblockedById?: string | null })[] = []) {
  const audits: Row[] = [];
  const state = { sessions: sessions.map((row) => ({ ...row })), blocks: blocks.map((row) => ({ ...row })) };
  const tx = {
    authSession: {
      findMany: async ({ where, take }: { where: Row; take: number }) => state.sessions.filter((row) => matches(row, where)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, take).map((row) => { const copy: Partial<typeof row> = { ...row }; delete copy.userId; return copy as SessionRow; }),
      findFirst: async ({ where }: { where: Row }) => { const row = state.sessions.find((item) => matches(item, where)); return row ? { id: row.id, deviceHash: row.deviceHash, userAgent: row.userAgent } : null; },
      updateMany: async ({ where, data }: { where: Row; data: { revokedAt: Date } }) => { const hit = state.sessions.filter((row) => matches(row, where)); hit.forEach((row) => { row.revokedAt = data.revokedAt; }); return { count: hit.length }; },
    },
    deviceBlock: {
      findMany: async ({ where }: { where: Row }) => state.blocks.filter((row) => matches(row, where)).map((row) => ({ id: row.id, deviceHash: row.deviceHash, label: row.label, blockedAt: row.blockedAt })),
      upsert: async ({ where, create, update }: { where: { userId_deviceHash: { userId: string; deviceHash: string } }; create: Row; update: Row }) => {
        const found = state.blocks.find((row) => row.userId === where.userId_deviceHash.userId && row.deviceHash === where.userId_deviceHash.deviceHash);
        if (found) { Object.assign(found, update); return { id: found.id }; }
        const row = { id: `blk${state.blocks.length + 1}`, unblockedAt: null, label: null, blockedById: null, unblockedById: null, ...create } as (typeof state.blocks)[number];
        state.blocks.push(row); return { id: row.id };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => { const hit = state.blocks.filter((row) => matches(row, where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length }; },
    },
    auditLog: { create: async ({ data }: { data: Row }) => { audits.push(data); } },
  };
  const db = { ...tx, $transaction: async <T>(work: (client: typeof tx) => Promise<T>) => work(tx) } as unknown as DevicesDb;
  return { db, state, audits };
}

// ------------------------------------------------------------------------------------------------- texts
test("DEVICES-1: texts D1-D30 are exactly the approved ones; reused texts unchanged", () => {
  const T = DEVICES_1_TEXT;
  assert.deepEqual([T.tab, T.adminTitle, T.searchLabel, T.searchButton, T.accountNotFound, T.noDevices], ["Cihazlar", "Hesabın cihazları", "Hesabın e-poçtu", "Göstər", "Bu e-poçtla hesab tapılmadı.", "Bu hesab üçün cihaz qeydi yoxdur."]);
  assert.equal(T.adminDescription, "Hesabın daxil olduğu cihazlar. Bağlanan cihaz hesabdan çıxır, yenidən daxil ola bilər; bloklanan cihazdan bu hesaba giriş mümkün olmur.");
  assert.deepEqual([T.columnDevice, T.columnIp, T.columnFirstLogin, T.columnLastActive, T.columnState], ["Cihaz", "IP (qismən)", "İlk giriş", "Son fəaliyyət", "Vəziyyət"]);
  assert.deepEqual([T.stateClosed, T.stateBlocked, T.closeAll, T.block, T.unblock], ["Bağlanıb", "Bloklanıb", "Bütün cihazları bağla", "Blokla", "Bloku götür"]);
  assert.deepEqual([T.confirmClose, T.confirmCloseAll, T.confirmBlock, T.confirmUnblock], ["Bu cihaz hesabdan çıxarılsın? Şifrəni bilirsə, yenidən daxil ola bilər.", "Bütün cihazlar hesabdan çıxarılsın?", "Bu cihaz bloklansın? Bu cihazdan bu hesaba daxil olmaq mümkün olmayacaq.", "Cihazın bloku götürülsün?"]);
  assert.equal(T.limitNote, "Blok yalnız bu brauzeri tanıyır: kukiləri silən, gizli pəncərə və ya başqa cihaz istifadə edən yeni cihaz kimi görünür. Tam kəsmək üçün bütün cihazları bağlayın və şifrəni dəyişin.");
  assert.deepEqual([T.closed, T.closedMany(3), T.blocked, T.unblocked], ["Cihaz bağlandı.", "3 cihaz bağlandı.", "Cihaz bloklandı.", "Cihazın bloku götürüldü."]);
  assert.deepEqual([T.auditAdminClosed, T.auditAdminClosedAll, T.auditBlocked, T.auditUnblocked, T.auditSellerClosed], ["Admin hesabın cihazını bağladı", "Admin hesabın bütün cihazlarını bağladı", "Admin cihazı blokladı", "Admin cihazın blokunu götürdü", "Satıcı öz cihazını bağladı"]);
  assert.deepEqual([T.loginBlocked, T.sellerTitle, T.thisDevice, T.closeOthers, T.timesNote], ["Bu cihazdan bu hesaba giriş bloklanıb.", "Cihazlarım", "Bu cihaz", "Digər bütün cihazları bağla", "Vaxtlar Bakı vaxtı ilə göstərilir."]);
  assert.equal(T.sellerDescription, "Hesabınıza daxil olmuş cihazlar. Tanımadığınız və ya artıq istifadə etmədiyiniz cihazı bağlayın.");
  // Reused texts exist where they came from.
  const sessionsList = read("components/admin-sessions-list.tsx");
  for (const text of [DEVICES_1_REUSED.close, DEVICES_1_REUSED.closing, DEVICES_1_REUSED.unknownDevice, DEVICES_1_REUSED.failed, DEVICES_1_REUSED.confirmCloseOthers]) assert.ok(sessionsList.includes(text), text);
});

test("DEVICES-1: audit labels D20-D24, admin actions in the security summary, the security-center tab", () => {
  assert.equal(auditActionLabel(DEVICE_AUDIT_ACTIONS.adminClosed), "Admin hesabın cihazını bağladı");
  assert.equal(auditActionLabel(DEVICE_AUDIT_ACTIONS.adminClosedAll), "Admin hesabın bütün cihazlarını bağladı");
  assert.equal(auditActionLabel(DEVICE_AUDIT_ACTIONS.blocked), "Admin cihazı blokladı");
  assert.equal(auditActionLabel(DEVICE_AUDIT_ACTIONS.unblocked), "Admin cihazın blokunu götürdü");
  assert.equal(auditActionLabel(DEVICE_AUDIT_ACTIONS.sellerClosed), "Satıcı öz cihazını bağladı");
  for (const action of ["USER_DEVICE_CLOSED", "USER_DEVICES_CLOSED", "USER_DEVICE_BLOCKED", "USER_DEVICE_UNBLOCKED"]) assert.ok((SECURITY_AUDIT_ACTIONS as readonly string[]).includes(action), action);
  // ADMIN-STAFF-3 added the "İşçilər" tab after it.
  assert.deepEqual(SECURITY_TABS.find((tab) => tab.id === "devices"), { id: "devices", href: "/admin/security-center/devices", label: "Cihazlar" });
});

// ------------------------------------------------------------------------------------------------- device cookie
test("DEVICES-1: device cookie = 32 random bytes; only its SHA-256 is stored; junk values are ignored", () => {
  const token = newDeviceToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(token, newDeviceToken());
  assert.equal(readDeviceToken(token), token);
  for (const junk of [undefined, null, "", "short", "x".repeat(43) + "!", "a b"]) assert.equal(readDeviceToken(junk), null);
  assert.equal(deviceHashOf(token), createHash("sha256").update(token).digest("hex"));
  assert.match(deviceHashOf(token), /^[0-9a-f]{64}$/);
  assert.deepEqual(deviceCookie(token, true), { name: DEVICE_COOKIE, value: token, httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 31_536_000 });
});

test("DEVICES-1 linking: the middleware gives a device cookie only to signed-in PAGE requests without one (Web Crypto)", () => {
  const token = newDeviceTokenWeb();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(readDeviceToken(token), token, "same format as the server token");
  const jar = (values: Record<string, string>) => ({ has: (name: string) => name in values, get: (name: string) => (name in values ? { value: values[name] } : undefined) });
  assert.equal(needsDeviceCookie("/vendor", jar({ bagati_session: "x" })), true);
  assert.equal(needsDeviceCookie("/vendor", jar({ bagati_session: "x", [DEVICE_COOKIE]: "junk" })), true, "invalid cookie replaced");
  assert.equal(needsDeviceCookie("/vendor", jar({ bagati_session: "x", [DEVICE_COOKIE]: token })), false);
  assert.equal(needsDeviceCookie("/", jar({})), false, "guests never (edge cache)");
  assert.equal(needsDeviceCookie("/api/auth/login", jar({ bagati_session: "x" })), false, "APIs never (login routes set their own)");
  assert.equal(needsDeviceCookie("/api", jar({ bagati_session: "x" })), false);
  const middleware = read("middleware.ts");
  assert.match(middleware, /if \(needsDeviceCookie\(pathname, request\.cookies\)\) \{\r?\n\s+response\.cookies\.set\(deviceCookie\(newDeviceTokenWeb\(\), cookieSecureFor\(/);
  const decided = middleware.indexOf("needsDeviceCookie(pathname");
  assert.ok(decided > middleware.indexOf("const response = NextResponse.next(") && decided > middleware.indexOf('response.headers.set("Cache-Control", "private, no-store")'), "on the normal (personal) response only, never the 503 / CSRF / redirect");
  assert.doesNotMatch(read("lib/device-cookie-edge.ts"), /^import |require\(/m, "no imports: safe for the middleware");
});

test("DEVICES-1 linking: currentUser writes the hash onto an old session once; a blocked device ends it instead", () => {
  const auth = read("lib/auth.ts");
  const current = auth.slice(auth.indexOf("export async function currentUser"), auth.indexOf("export async function requireRole"));
  // Moved by DEVICES-2: the session read also carries the client data, and the link now rides on the single
  // last-activity write (still only while the hash is empty). scripts/devices-2.test.ts pins the new write.
  assert.match(current, /select: \{ userId: true, expiresAt: true, revokedAt: true, createdAt: true, lastSeenAt: true, deviceHash: true, userAgent: true, ipMasked: true/);
  assert.match(current, /if \(!session\.deviceHash\) \{/);
  assert.match(current, /where: \{ id: claims\.sessionId, revokedAt: null, \.\.\.\(linkHash \? \{ deviceHash: null \} : \{\}\) \}/, "only if still empty");
  const link = current.slice(current.indexOf("if (!session.deviceHash)"));
  assert.ok(link.indexOf("prisma.deviceBlock.findFirst") < link.indexOf("linkHash = deviceHash"), "block check before linking");
  assert.ok(current.indexOf("if (!session.deviceHash)") > current.indexOf("if (!user || emailVerificationRequired"), "only for a valid, active user");
});

// ------------------------------------------------------------------------------------------------- grouping
test("DEVICES-1: sessions group by device hash; old sessions (no hash) are separate 'Naməlum' devices, never blockable", () => {
  const rows = [
    session(1, { deviceHash: HASH_A, revokedAt: ago(100), lastSeenAt: ago(200) }),
    session(2, { deviceHash: HASH_A, lastSeenAt: ago(5), ipMasked: "198.51.*.*" }),
    session(3, { deviceHash: null, userAgent: null, ipMasked: null }),
    session(4, { deviceHash: null, revokedAt: ago(1) }),
    session(5, { deviceHash: HASH_B, expiresAt: ago(1) }),
  ];
  const devices = groupDevices(rows, [], NOW, uuid(2));
  assert.equal(devices.length, 4, "A (2 sessions) + 2 old sessions + B");
  const a = devices.find((device) => device.sessionId === uuid(2))!;
  assert.deepEqual({ state: a.state, current: a.current, blockable: a.blockable, ip: a.ipMasked, first: a.firstLogin, last: a.lastActive }, { state: "active", current: true, blockable: true, ip: "198.51.*.*", first: rows[0].createdAt, last: ago(5) });
  const legacyOpen = devices.find((device) => device.sessionId === uuid(3))!;
  assert.deepEqual({ state: legacyOpen.state, blockable: legacyOpen.blockable, label: legacyOpen.label }, { state: "active", blockable: false, label: null });
  assert.equal(devices.find((device) => device.sessionId === uuid(4))!.state, "closed");
  // Moved by DEVICES-2 (N15): a session that ran out without being closed is "expired" ("Müddəti bitib").
  assert.equal(devices.find((device) => device.sessionId === uuid(5))!.state, "expired", "expired, not closed");
  assert.equal(devices[0].sessionId, uuid(2), "most recently active first");
  assert.ok(!JSON.stringify(devices).includes(HASH_A), "the hash never leaves the server");
});

test("DEVICES-1: a blocked device wins over active; a block whose sessions are out of the window still shows", () => {
  const devices = groupDevices([session(1, { deviceHash: HASH_A })], [{ id: "blk1", deviceHash: HASH_A, label: "Chrome 140 · Android", blockedAt: ago(10) }, { id: "blk2", deviceHash: HASH_B, label: "Safari 18 · iOS", blockedAt: ago(9000) }], NOW, null);
  assert.deepEqual(devices.map((device) => [device.state, device.blockId, device.sessionId]), [["blocked", "blk1", uuid(1)], ["blocked", "blk2", null]]);
  assert.equal(devices[1].label, "Safari 18 · iOS");
});

test("DEVICES-1: the list reads open sessions + the last 90 days (max 200) and only active blocks", async () => {
  const user = "u1";
  const { db } = fakeDb([
    { ...session(1, { createdAt: ago(60 * 24 * 100), expiresAt: later(1) }), userId: user },
    { ...session(2, { createdAt: ago(60 * 24 * 100), revokedAt: ago(60 * 24 * 99) }), userId: user },
    { ...session(3), userId: "someone-else" },
  ], [{ id: "old", userId: user, deviceHash: HASH_B, label: null, blockedAt: ago(5), unblockedAt: ago(1) }]);
  const devices = await loadDevices(db, user, NOW, null);
  assert.deepEqual(devices.map((device) => device.sessionId), [uuid(1)], "open old session yes; closed old session no; other account no; unblocked no");
});

// ------------------------------------------------------------------------------------------------- actions
test("DEVICES-1: close one device revokes all its open sessions (old session: only itself), audited without hash or IP", async () => {
  const { db, state, audits } = fakeDb([
    { ...session(1, { deviceHash: HASH_A }), userId: "u1" },
    { ...session(2, { deviceHash: HASH_A }), userId: "u1" },
    { ...session(3, { deviceHash: HASH_B }), userId: "u1" },
    { ...session(4), userId: "u1" },
    { ...session(5), userId: "u1" },
  ]);
  assert.deepEqual(await closeDevice(db, { actorId: "admin", userId: "u1", sessionId: uuid(2), by: "admin", now: NOW }), { ok: true, count: 2 });
  assert.deepEqual(state.sessions.map((row) => Boolean(row.revokedAt)), [true, true, false, false, false]);
  assert.deepEqual(await closeDevice(db, { actorId: "admin", userId: "u1", sessionId: uuid(4), by: "admin", now: NOW }), { ok: true, count: 1 });
  assert.deepEqual(state.sessions.map((row) => Boolean(row.revokedAt)), [true, true, false, true, false]);
  assert.deepEqual(audits[0], { actorId: "admin", action: "USER_DEVICE_CLOSED", entityType: "User", entityId: "u1", metadata: { scope: "single", session: uuid(2).slice(0, 8), count: 2 } });
  assert.ok(!JSON.stringify(audits).includes(HASH_A) && !JSON.stringify(audits).includes("203.0"));
  assert.deepEqual(await closeDevice(db, { actorId: "admin", userId: "other", sessionId: uuid(3), by: "admin" }), { ok: false, reason: "not-found" }, "another account's session");
});

test("DEVICES-1: close all (admin) and close the others (seller, current device kept and refused)", async () => {
  const rows = () => [
    { ...session(1, { deviceHash: HASH_A }), userId: "u1" },
    { ...session(2, { deviceHash: HASH_A }), userId: "u1" },
    { ...session(3, { deviceHash: HASH_B }), userId: "u1" },
    { ...session(4), userId: "u2" },
  ];
  let world = fakeDb(rows());
  assert.deepEqual(await closeAllDevices(world.db, { actorId: "admin", userId: "u1", by: "admin" }), { ok: true, count: 3 });
  assert.equal(world.state.sessions[3].revokedAt, null, "other account untouched");
  assert.deepEqual(world.audits[0].metadata, { scope: "all", count: 3 });
  assert.equal(world.audits[0].action, "USER_DEVICES_CLOSED");
  world = fakeDb(rows());
  assert.deepEqual(await closeAllDevices(world.db, { actorId: "u1", userId: "u1", by: "seller", keepSessionId: uuid(2) }), { ok: true, count: 2 });
  assert.equal(world.state.sessions[1].revokedAt, null, "the current session stays");
  assert.deepEqual([world.audits[0].action, world.audits[0].metadata], ["SELLER_DEVICE_CLOSED", { scope: "others", count: 2 }]);
  world = fakeDb(rows());
  assert.deepEqual(await closeDevice(world.db, { actorId: "u1", userId: "u1", sessionId: uuid(1), by: "seller", keepSessionId: uuid(2) }), { ok: false, reason: "current" }, "same device as the current session");
  assert.equal(world.audits.length, 0);
});

test("DEVICES-1: block = one row per (account, device) + its sessions closed; old sessions cannot be blocked; unblock", async () => {
  const { db, state, audits } = fakeDb([
    { ...session(1, { deviceHash: HASH_A, userAgent: "Chrome 140 · Android" }), userId: "u1" },
    { ...session(2, { deviceHash: HASH_A }), userId: "u1" },
    { ...session(3), userId: "u1" },
  ]);
  assert.deepEqual(await blockDevice(db, { adminId: "admin", userId: "u1", sessionId: uuid(1), now: NOW }), { ok: true, count: 2 });
  assert.deepEqual(state.blocks.map((row) => [row.userId, row.deviceHash, row.label, row.unblockedAt]), [["u1", HASH_A, "Chrome 140 · Android", null]]);
  assert.ok(state.sessions.slice(0, 2).every((row) => row.revokedAt));
  assert.deepEqual(await blockDevice(db, { adminId: "admin", userId: "u1", sessionId: uuid(3) }), { ok: false, reason: "not-blockable" });
  assert.deepEqual(await unblockDevice(db, { adminId: "admin", userId: "u1", blockId: "blk1", now: NOW }), { ok: true, count: 1 });
  assert.equal(state.blocks[0].unblockedAt, NOW);
  assert.deepEqual(await unblockDevice(db, { adminId: "admin", userId: "u1", blockId: "blk1" }), { ok: false, reason: "not-found" }, "already unblocked");
  // Block again re-uses the same row (unique per account + device).
  await blockDevice(db, { adminId: "admin", userId: "u1", sessionId: uuid(2), now: NOW });
  assert.equal(state.blocks.length, 1);
  assert.equal(state.blocks[0].unblockedAt, null);
  assert.deepEqual(audits.map((row) => row.action), ["USER_DEVICE_BLOCKED", "USER_DEVICE_UNBLOCKED", "USER_DEVICE_BLOCKED"]);
  assert.ok(!JSON.stringify(audits).includes(HASH_A));
});

// ------------------------------------------------------------------------------------------------- HTTP handlers
const okBody = (value: unknown) => async () => ({ ok: true as const, value });
function adminDeps(over: Partial<Parameters<typeof handleAdminDevices>[1]> = {}) {
  const world = fakeDb([{ ...session(1, { deviceHash: HASH_A }), userId: "seller1" }, { ...session(2), userId: "seller1" }]);
  return { world, deps: { csrf: () => null, requireAdmin: async () => ({ id: "admin1", role: "ADMIN" as const }), allow: () => true, body: okBody({ action: "close", sessionId: uuid(1) }), findUser: async (id: string) => (id === "seller1" ? { id, role: "VENDOR" as const } : id === "admin2" ? { id, role: "ADMIN" as const } : null), db: world.db, ...over } };
}

test("DEVICES-1: admin route order: CSRF, admin + security.respond, flood cap, body, managed account only", async () => {
  const csrf = new Response(null, { status: 403 });
  assert.equal(await handleAdminDevices("seller1", adminDeps({ csrf: () => csrf }).deps), csrf);
  assert.equal((await handleAdminDevices("seller1", adminDeps({ requireAdmin: async () => null }).deps)).status, 403);
  assert.equal((await handleAdminDevices("seller1", adminDeps({ requireAdmin: async () => ({ id: "c1", role: "CUSTOMER" as const }) }).deps)).status, 403, "no security.respond");
  assert.equal((await handleAdminDevices("seller1", adminDeps({ allow: () => false }).deps)).status, 429);
  assert.equal((await handleAdminDevices("seller1", adminDeps({ body: okBody({ action: "close", sessionId: "x" }) }).deps)).status, 400);
  assert.equal((await handleAdminDevices("seller1", adminDeps({ body: okBody({ action: "close", sessionId: uuid(1), extra: 1 }) }).deps)).status, 400, "strict body");
  assert.equal((await handleAdminDevices("bad id!", adminDeps().deps)).status, 400);
  assert.equal((await handleAdminDevices("nobody", adminDeps().deps)).status, 404);
  const onAdmin = await handleAdminDevices("admin2", adminDeps().deps);
  assert.equal(onAdmin.status, 403, "admins manage their own sessions elsewhere");
});

test("DEVICES-1: admin route answers with D19 texts; old session block refused (422); all no-store", async () => {
  let { deps } = adminDeps();
  let response = await handleAdminDevices("seller1", deps);
  assert.deepEqual([response.status, (await response.json()).message, response.headers.get("cache-control")], [200, "Cihaz bağlandı.", "no-store"]);
  ({ deps } = adminDeps({ body: okBody({ action: "close-all" }) }));
  response = await handleAdminDevices("seller1", deps);
  assert.equal((await response.json()).message, "2 cihaz bağlandı.");
  ({ deps } = adminDeps({ body: okBody({ action: "block", sessionId: uuid(1) }) }));
  response = await handleAdminDevices("seller1", deps);
  assert.equal((await response.json()).message, "Cihaz bloklandı.");
  response = await handleAdminDevices("seller1", { ...deps, body: okBody({ action: "unblock", blockId: "blk1" }) });
  assert.equal((await response.json()).message, "Cihazın bloku götürüldü.");
  response = await handleAdminDevices("seller1", { ...deps, body: okBody({ action: "block", sessionId: uuid(2) }) });
  assert.deepEqual([response.status, (await response.json()).error], [422, "Əməliyyat alınmadı."]);
});

test("DEVICES-1: seller route: own account only, close others only, never the current device, never block", async () => {
  const world = fakeDb([{ ...session(1, { deviceHash: HASH_A }), userId: "s1" }, { ...session(2, { deviceHash: HASH_B }), userId: "s1" }, { ...session(3), userId: "s2" }]);
  const deps = { csrf: () => null, requireSeller: async () => ({ id: "s1" }), allow: () => true, body: okBody({ action: "close", sessionId: uuid(1) }), currentSessionId: async () => uuid(1), db: world.db };
  let response = await handleSellerDevices(deps);
  assert.deepEqual([response.status, (await response.json()).error], [409, "Cari sessiyanı bağlamaq üçün çıxış edin."]);
  response = await handleSellerDevices({ ...deps, body: okBody({ action: "close", sessionId: uuid(3) }) });
  assert.equal(response.status, 404, "another account's session");
  response = await handleSellerDevices({ ...deps, body: okBody({ action: "block", sessionId: uuid(2) }) });
  assert.equal(response.status, 400, "sellers never block");
  response = await handleSellerDevices({ ...deps, body: okBody({ action: "close-others" }) });
  assert.deepEqual([response.status, (await response.json()).message], [200, "1 cihaz bağlandı."]);
  assert.deepEqual(world.state.sessions.map((row) => Boolean(row.revokedAt)), [false, true, false]);
  assert.equal((await handleSellerDevices({ ...deps, requireSeller: async () => null })).status, 403);
  assert.equal((await handleSellerDevices({ ...deps, allow: () => false })).status, 429);
});

// ------------------------------------------------------------------------------------------------- source pins
test("DEVICES-1: createSession checks the block BEFORE creating anything, stores the hash, records device data for every role", () => {
  const auth = read("lib/auth.ts");
  const create = auth.slice(auth.indexOf("export async function createSession"), auth.indexOf("export async function currentUser"));
  const blockCheck = create.indexOf("prisma.deviceBlock.findFirst({ where: { userId, deviceHash, unblockedAt: null }");
  assert.ok(blockCheck > 0 && blockCheck < create.indexOf("prisma.authSession.create"), "block check first");
  assert.match(create, /throw new DeviceBlockedError\(\)/);
  // ADMIN-STAFF-3: ADMIN accounts add country + newDevice; every other role writes exactly the DEVICES-1 data (null spread).
  assert.match(create, /prisma\.authSession\.create\(\{ data: \{ id: sessionId, userId, expiresAt, deviceHash, \.\.\.activity, \.\.\.\(staffFacts \?\? \{\}\) \} \}\)/);
  assert.match(create, /const staffFacts = role === "ADMIN" \? \{ country: await sessionCountry\(\), newDevice: await staffNewDevice\(prisma, \{ userId, deviceHash \}\) \} : null;/);
  assert.match(create, /const activity = \{ lastSeenAt: now, \.\.\.\(await sessionClientMetadata\(\)\) \};/);
  assert.doesNotMatch(create, /cookieStore\.set/, "cookies are returned, never written through the store");
  const current = auth.slice(auth.indexOf("export async function currentUser"), auth.indexOf("export async function requireRole"));
  assert.ok(current.indexOf("shouldWriteLastSeen(session.lastSeenAt, now)") > current.indexOf("adminMayUseSession"), "last seen after the admin-only block");
  assert.match(current, /\}\r?\n\s+\/\/ DEVICES-1: last activity for every role/);
  // The 2-hour idle timeout stays admin-only.
  assert.match(read("lib/session-policy.ts"), /export function tracksSessionActivity\(role: Role\): boolean \{\r?\n\s+return role === "ADMIN";/);
});

test("DEVICES-1: every login route sends the device cookie; password and Google logins refuse a blocked device with D25", () => {
  for (const path of ["app/api/auth/login/route.ts", "app/api/auth/vendor-login/route.ts", "app/api/auth/google/callback/route.ts", "app/api/auth/google/link/route.ts", "app/api/admin/login/route.ts", "app/api/admin/login/2fa/route.ts", "app/api/admin/2fa/activate/route.ts", "app/api/account/security/password/route.ts"]) {
    assert.match(read(path), /response\.cookies\.set\(session\);\r?\n\s+attachDeviceCookie\(response, session\);/, path);
  }
  for (const path of ["app/api/auth/verify-email/route.ts", "app/api/auth/google/complete-register/route.ts"]) assert.match(read(path), /attachDeviceCookie, \/\/ DEVICES-1/, path);
  for (const path of ["app/api/auth/login/route.ts", "app/api/auth/vendor-login/route.ts"]) {
    assert.match(read(path), /if \(error instanceof DeviceBlockedError\) return NextResponse\.json\(\{ error: DEVICES_1_TEXT\.loginBlocked \}, \{ status: 403, headers: \{ "Cache-Control": "no-store" \} \}\);/, path);
  }
  assert.match(read("app/api/auth/google/callback/route.ts"), /if \(error instanceof DeviceBlockedError\) return finish\(NextResponse\.redirect\(resultUrl\(origin, state, "device-blocked"\)\)\);/);
  assert.match(read("components/google-oauth-button.tsx"), /case "device-blocked": return DEVICES_1_TEXT\.loginBlocked;/);
});

test("DEVICES-1: routes and pages: CSRF, roles, permissions, flood caps; seller page close-only", () => {
  const admin = read("app/api/admin/users/[userId]/devices/route.ts");
  assert.match(admin, /allowAdminRequest\("admin-user-devices", adminId, request\.headers, ADMIN_USER_DEVICES_RATE_LIMIT\)/);
  assert.match(admin, /csrf: \(\) => csrfRejection\(request\)/);
  const seller = read("app/api/vendor/devices/route.ts");
  assert.match(seller, /requireSeller: \(\) => requireRole\("VENDOR"\)/);
  assert.match(seller, /consumeAuthProcessRateLimit\(`seller-devices:\$\{userId\}`/);
  const page = read("app/admin/security-center/devices/page.tsx");
  assert.ok(page.indexOf('requireRole("ADMIN")') < page.indexOf('requireSecurityPermission(admin, "security.view")'));
  assert.match(page, /requireSecurityPermission\(admin, "security\.respond"\) && \(account\.role === "CUSTOMER" \|\| account\.role === "VENDOR"\)/);
  assert.match(page, /findUserByLoginEmail\(prisma, email\)/);
  assert.match(page, /\{device\.label \?\? R\.unknownDevice\}/);
  const sellerUi = read("components/seller-devices.tsx");
  assert.doesNotMatch(sellerUi, /"block"|"unblock"|T\.block\b|T\.unblock\b/, "no block action on the seller page");
  assert.match(sellerUi, /!device\.current && device\.state === "active" && device\.sessionId/);
  assert.match(read("app/vendor/security/page.tsx"), /loadDevices\(prisma as never, user\.id, new Date\(\), await currentSessionId\(\)\)/);
});

test("DEVICES-1: migration is additive and idempotent, names match Prisma; schema has the column and the table", () => {
  const sql = read("prisma/migrations/20261205120000_device_sessions/migration.sql");
  assert.ok(!sql.includes("\r"), "LF");
  for (const statement of [
    'ALTER TABLE "AuthSession" ADD COLUMN IF NOT EXISTS "deviceHash" VARCHAR(64);',
    'CREATE INDEX IF NOT EXISTS "AuthSession_userId_deviceHash_idx" ON "AuthSession"("userId", "deviceHash");',
    'CREATE TABLE IF NOT EXISTS "DeviceBlock" (',
    'CREATE UNIQUE INDEX IF NOT EXISTS "DeviceBlock_userId_deviceHash_key" ON "DeviceBlock"("userId", "deviceHash");',
    "IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DeviceBlock_userId_fkey') THEN",
  ]) assert.ok(sql.includes(statement), statement);
  // Additive only: no statement drops, deletes, updates or truncates (ON DELETE / ON UPDATE CASCADE belong to the FK).
  assert.doesNotMatch(sql, /^\s*(DROP|DELETE|UPDATE|TRUNCATE)\b|\bDROP\s+(TABLE|COLUMN|INDEX)\b/im, "additive only");
  const schema = read("prisma/schema.prisma").replace(/\r\n/g, "\n");
  assert.match(schema, /\n\s+deviceHash String\?\s+@db\.VarChar\(64\)\n/);
  assert.match(schema, /model DeviceBlock \{[\s\S]*?@@unique\(\[userId, deviceHash\]\)\n\}/);
});
