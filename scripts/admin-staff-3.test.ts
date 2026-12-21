/**
 * ADMIN-STAFF-3: staff devices in the security center, Bağla / Blokla for staff devices, the logout reason and the owner's
 * new-device alert (panel + e-mail through the outbox). Unit tests only: an in-memory stand-in replaces the database and
 * the cookie / header store; createSession, currentUser, the device and alert handlers and the staff functions are the
 * real ones. Everything that reaches lib/prisma is imported dynamically, after the stand-in is set; the run uses an
 * unreachable DATABASE_URL. The real SQL and the browser are checked on the 5433 verify cluster (release-output tools).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test, { before, beforeEach } from "node:test";
import { STAFF_DEVICES_REUSED, STAFF_DEVICES_TEXT, SESSION_END } from "../lib/staff-devices-text";

process.env.SESSION_SECRET ??= "admin-staff-3-unit-test-secret-0123456789abcdef";
process.env.EMAIL_ENCRYPTION_KEY = "b".repeat(64);
process.env.BAGATI_TRUST_CLOUDFLARE_IP = "true";
delete process.env.BAGATI_ADMIN_2FA_REQUIRED;
const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");

/* eslint-disable @typescript-eslint/no-explicit-any -- a small in-memory stand-in for the Prisma client */
type Row = Record<string, any>;
const db = { users: [] as Row[], staff: [] as Row[], twoFactor: [] as Row[], sessions: [] as Row[], blocks: [] as Row[], audits: [] as Row[], outbox: [] as Row[] };
const touched: string[] = [];
const hooks: { outbox?: () => Promise<void>; ownerLookup?: () => Promise<void>; failSessionRead?: boolean } = {};
const userOf = (id: string) => db.users.find((row) => row.id === id);
function cond(value: unknown, want: any): boolean {
  if (want === null) return value === null || value === undefined;
  if (want instanceof Date) return value instanceof Date && value.getTime() === want.getTime();
  if (want && typeof want === "object") {
    if ("in" in want) return want.in.includes(value);
    if ("not" in want) return want.not === null ? value !== null && value !== undefined : value !== want.not;
    if ("gt" in want) return (value as Date) > want.gt;
    if ("gte" in want) return (value as Date) >= want.gte;
    return Object.entries(want).every(([key, part]) => cond((value as Row | undefined)?.[key], part));
  }
  return (value ?? null) === want;
}
function fits(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === "OR") return (want as Row[]).some((part) => fits(row, part));
    if (key === "user") return fits(userOf(row.userId) ?? {}, want);
    if (key === "userId_deviceHash") return row.userId === want.userId && row.deviceHash === want.deviceHash;
    return cond(row[key], want);
  });
}
const withUser = (row: Row | undefined) => row && { ...row, user: { ...userOf(row.userId), adminTwoFactor: db.twoFactor.find((item) => item.userId === row.userId) ?? null } };
const table = (rows: () => Row[], name: string) => ({
  findFirst: async ({ where }: Row) => { touched.push(`${name}.findFirst`); return withUser(rows().find((row) => fits(row, where))) ?? null; },
  findUnique: async ({ where }: Row) => { touched.push(`${name}.findUnique`); return withUser(rows().find((row) => fits(row, where))) ?? null; },
  findMany: async ({ where, take }: Row) => { touched.push(`${name}.findMany`); return rows().filter((row) => fits(row, where)).sort((a, b) => (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0)).slice(0, take ?? 1e9).map(withUser); },
  updateMany: async ({ where, data }: Row) => { touched.push(`${name}.updateMany`); const hit = rows().filter((row) => fits(row, where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length }; },
  update: async ({ where, data }: Row) => { touched.push(`${name}.update`); return Object.assign(rows().find((row) => fits(row, where))!, data); },
  deleteMany: async ({ where }: Row) => { const all = rows(), hit = all.filter((row) => fits(row, where)); hit.forEach((row) => all.splice(all.indexOf(row), 1)); return { count: hit.length }; },
});
const models: Row = {
  user: {
    ...table(() => db.users, "user"),
    findUnique: async ({ where }: Row) => { touched.push("user.findUnique"); const user = db.users.find((row) => fits(row, where)); return user ? { ...user, customerProfile: null, vendorProfile: null, adminTwoFactor: db.twoFactor.find((row) => row.userId === user.id) ?? null, adminStaff: db.staff.find((row) => row.userId === user.id) ?? null } : null; },
  },
  adminStaff: {
    ...table(() => db.staff, "adminStaff"),
    findFirst: async ({ where }: Row) => { touched.push("adminStaff.findFirst"); if (hooks.ownerLookup) await hooks.ownerLookup(); return withUser(db.staff.find((row) => fits(row, where))) ?? null; },
  },
  adminTwoFactor: table(() => db.twoFactor, "adminTwoFactor"),
  adminRecoveryCode: { deleteMany: async () => ({ count: 0 }) },
  passwordResetToken: { deleteMany: async () => ({ count: 0 }) },
  authSession: {
    ...table(() => db.sessions, "authSession"),
    findFirst: async ({ where }: Row) => { touched.push("authSession.findFirst"); if (hooks.failSessionRead) throw new Error("read failed"); return db.sessions.find((row) => fits(row, where)) ?? null; },
    create: async ({ data }: Row) => { touched.push("authSession.create"); const row = { revokedAt: null, revokedReason: null, country: null, newDevice: false, newDeviceSeenAt: null, createdAt: new Date(), lastSeenAt: null, ipMasked: null, ipFull: null, userAgent: null, ...data }; db.sessions.push(row); return row; },
  },
  deviceBlock: {
    ...table(() => db.blocks, "deviceBlock"),
    upsert: async ({ where, create, update }: Row) => { const row = db.blocks.find((item) => fits(item, where)); if (row) { Object.assign(row, update); return row; } const made = { id: `block${db.blocks.length + 1}`, unblockedAt: null, ...create }; db.blocks.push(made); return made; },
  },
  auditLog: { create: async ({ data }: Row) => { db.audits.push(data); return { id: "audit" }; } },
  emailOutbox: { upsert: async ({ create }: Row) => { if (hooks.outbox) await hooks.outbox(); db.outbox.push(create); return { id: "mail" }; } },
  securityEvent: { create: async () => ({}) },
};
const fake: Row = new Proxy(models, {
  get(target, name: string) {
    if (name === "$transaction") return async (work: (tx: unknown) => Promise<unknown>) => work(fake);
    if (name === "$queryRaw") return async () => [];
    if (name === "$executeRaw") return async () => 0;
    if (name in target || typeof name === "symbol" || name === "then") return target[name];
    return new Proxy({}, { get: (_model, method) => () => { touched.push(`${name}.${String(method)}`); throw new Error(`unexpected ${name}.${String(method)}`); } });
  },
});
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---- cookies and headers of "the browser"
const jar = new Map<string, string>();
let requestHeaders: Record<string, string> = {};
let auth: typeof import("../lib/auth");
let devices: typeof import("../lib/staff-devices");
before(async () => {
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  const nextHeaders = createRequire(__filename)("next/headers") as { cookies: unknown; headers: unknown };
  nextHeaders.cookies = async () => ({ get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined, getAll: () => [] });
  nextHeaders.headers = async () => new Headers({ host: "localhost", "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36", ...requestHeaders });
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, fake, "no real database client");
  auth = await import("../lib/auth");
  devices = await import("../lib/staff-devices");
});
beforeEach(() => {
  for (const rows of Object.values(db)) rows.length = 0;
  jar.clear(); touched.length = 0; requestHeaders = {};
  delete hooks.outbox; delete hooks.ownerLookup; delete hooks.failSessionRead;
});
const tick = () => new Promise((done) => setImmediate(done));
function person(id: string, level: "OWNER" | "CEO" | "MANAGER" | "HELPER" | null, role = "ADMIN") {
  db.users.push({ id, email: `${id}@example.test`, role, isActive: true, emailVerifiedAt: new Date() });
  if (level) db.staff.push({ userId: id, level, sections: ["orders", "orders:edit"], displayName: id, createdAt: new Date(db.staff.length * 1000) });
  if (level && level !== "OWNER") db.twoFactor.push({ userId: id, enrolledAt: new Date() });
  return id;
}
/** A login in "this browser": the session and device cookies land in the jar, as the login route would send them. */
async function login(userId: string) {
  const session = await auth.createSession(userId);
  jar.set(session.name, session.value);
  auth.attachDeviceCookie({ cookies: { set: (cookie: { name: string; value: string }) => jar.set(cookie.name, cookie.value) } }, session);
  return db.sessions.at(-1)!;
}
const newBrowser = () => jar.clear();

// ------------------------------------------------------------------------------------------------- texts
test("texts: exactly the owner-approved T28-T43 and X1-X5; reused texts exist on the site", () => {
  assert.deepEqual({ ...STAFF_DEVICES_TEXT, alert: STAFF_DEVICES_TEXT.alert("a@b.az", "Chrome 140 · Windows", "2026-12-21 10:00:00") }, {
    tab: "İşçilər", columnPlace: "Yer", columnLogin: "Giriş vaxtı", columnLogout: "Çıxış vaxtı", reasonSelf: "Özü çıxıb", reasonOwner: "Siz bağladınız",
    alert: "Yeni cihazdan giriş: a@b.az, Chrome 140 · Windows, 2026-12-21 10:00:00.", acknowledge: "Tanıyıram", placeUnknown: "Yer məlum deyil",
    currentDeviceBlock: "Bu cihazla indi daxil olmusunuz. Onu bloklamaq olmaz.", alertsTitle: "Yeni cihazdan girişlər", auditAcknowledged: "Yeni cihazdan giriş tanındı",
    emailSubject: "BAGATI: işçi yeni cihazdan daxil oldu", emailLastLine: "Tanımırsınızsa, Təhlükəsizlik mərkəzində «İşçilər» bölməsində cihazı bloklayın.",
  });
  const site = ["lib/devices-text.ts", "lib/staff-text.ts", "components/admin-sessions-list.tsx", "lib/security-center-status.ts", "lib/admin-labels.ts", "lib/user-devices-http.ts"].map(read).join("\n");
  for (const [key, text] of Object.entries(STAFF_DEVICES_REUSED)) assert.ok(site.includes(text), `${key}: "${text}" exists`);
});

// ------------------------------------------------------------------------------------------------- country
test("Yer: Cloudflare's country only behind the trusted Cloudflare IP; unknown, Tor and junk are 'Yer məlum deyil'", () => {
  const h = (values: Record<string, string>) => new Headers(values);
  assert.equal(devices.trustedCloudflareCountry(h({ "cf-connecting-ip": "203.0.113.5", "cf-ipcountry": "az" }), true), "AZ");
  assert.equal(devices.trustedCloudflareCountry(h({ "cf-connecting-ip": "203.0.113.5", "cf-ipcountry": "AZ" }), false), null, "not trusted");
  assert.equal(devices.trustedCloudflareCountry(h({ "cf-ipcountry": "AZ" }), true), null, "no trusted IP");
  for (const junk of ["XX", "T1", "AZE", "1A", ""]) assert.equal(devices.trustedCloudflareCountry(h({ "cf-connecting-ip": "203.0.113.5", "cf-ipcountry": junk }), true), null, junk);
  assert.equal(devices.placeText("AZ"), "Azərbaycan");
  assert.equal(devices.placeText("TR"), "Türkiyə");
  for (const none of [null, undefined, "", "az", "XYZ"]) assert.equal(devices.placeText(none), "Yer məlum deyil");
});

// ------------------------------------------------------------------------------------------------- new device + e-mail
test("a staff login from a never-seen device: marked new with the country, the owner's e-mail queued once; the same device again is not new", async () => {
  person("owner", "OWNER"); const ceo = person("ceo", "CEO");
  requestHeaders = { "cf-connecting-ip": "203.0.113.5", "cf-ipcountry": "AZ" };
  const first = await login(ceo);
  await tick(); await tick();
  assert.deepEqual([first.newDevice, first.country], [true, "AZ"]);
  assert.equal(db.outbox.length, 1);
  assert.deepEqual([db.outbox[0].recipient, db.outbox[0].template], ["owner@example.test", "ADMIN_STAFF_NEW_DEVICE"]);
  assert.ok(!JSON.stringify(db.outbox[0].payload).includes("ceo@example.test"), "the payload is encrypted");
  const second = await login(ceo); // same browser: same device cookie
  await tick();
  assert.equal(second.newDevice, false);
  assert.equal(db.outbox.length, 1, "no second e-mail");
  newBrowser();
  const third = await login(ceo);
  await tick(); await tick();
  assert.equal(third.newDevice, true, "another browser is a new device");
  assert.equal(db.outbox.length, 2);
});

test("the owner's own login, customers and sellers: never an alert; customers and sellers write exactly the old session data", async () => {
  person("owner", "OWNER"); person("buyer", null, "CUSTOMER"); person("seller", null, "VENDOR");
  requestHeaders = { "cf-connecting-ip": "203.0.113.5", "cf-ipcountry": "AZ" };
  const own = await login("owner");
  assert.deepEqual([own.newDevice, own.country], [false, "AZ"]);
  for (const id of ["buyer", "seller"]) {
    newBrowser(); touched.length = 0;
    const row = await login(id);
    assert.deepEqual([row.newDevice, row.country], [false, null], id);
    assert.ok(!touched.includes("adminStaff.findUnique"), `${id}: no staff read`);
  }
  await tick();
  assert.equal(db.outbox.length, 0);
  const create = read("lib/auth.ts");
  assert.match(create, /const staffFacts = role === "ADMIN" \? \{ country: await sessionCountry\(\), newDevice: await staffNewDevice\(prisma, \{ userId, deviceHash \}\) \} : null;/);
});

test("a slow or failing e-mail never delays or fails the login; a failed read means 'not new' and the login goes on", async () => {
  person("owner", "OWNER"); const helper = person("helper", "HELPER");
  hooks.ownerLookup = () => new Promise(() => undefined); // the outbox side never finishes
  const slow = await Promise.race([login(helper).then(() => "done"), new Promise((done) => setTimeout(() => done("timeout"), 500))]);
  assert.equal(slow, "done", "the login does not wait for the e-mail");
  delete hooks.ownerLookup;
  newBrowser();
  hooks.outbox = async () => { throw new Error("outbox down"); };
  const failing = await login(helper);
  await tick(); await tick();
  assert.equal(failing.newDevice, true, "the panel alert exists without the e-mail");
  assert.equal(db.outbox.length, 0);
  delete hooks.outbox;
  newBrowser();
  hooks.failSessionRead = true;
  const unread = await login(helper);
  assert.equal(unread.newDevice, false, "a failed read never blocks: not new");
});

// ------------------------------------------------------------------------------------------------- blocked device, closed session
test("a blocked staff device: refused at login AND on the next request of an open session (reason: owner)", async () => {
  person("owner", "OWNER"); const ceo = person("ceo", "CEO");
  const session = await login(ceo);
  assert.ok(await auth.currentUser(), "signed in");
  db.blocks.push({ id: "b1", userId: ceo, deviceHash: session.deviceHash, label: null, blockedAt: new Date(), unblockedAt: null });
  assert.equal(await auth.currentUser(), null, "the open session stops on its next request");
  assert.deepEqual([Boolean(session.revokedAt), session.revokedReason], [true, SESSION_END.owner]);
  await assert.rejects(() => login(ceo), (error: Error) => error.name === "DeviceBlockedError", "and a new login from that browser is refused");
  assert.equal(db.sessions.length, 1, "no session was created");
});

test("Bağla ends the session for real: the next request is signed out (reason: owner)", async () => {
  person("owner", "OWNER"); const manager = person("manager", "MANAGER");
  const session = await login(manager);
  assert.ok(await auth.currentUser());
  const http = await import("../lib/user-devices-http");
  const response = await http.handleAdminDevices(manager, deps({ action: "close", sessionId: session.id }));
  assert.equal(response.status, 200);
  assert.equal(await auth.currentUser(), null);
  assert.equal(session.revokedReason, SESSION_END.owner);
});

// ------------------------------------------------------------------------------------------------- device route rules
function deps(body: unknown, over: Record<string, unknown> = {}) {
  return {
    csrf: () => null,
    requireAdmin: async () => ({ id: "owner", role: "ADMIN" as const, email: "owner@example.test" }),
    allow: () => true,
    body: async () => ({ ok: true as const, value: body }),
    findUser: async (id: string) => { const user = db.users.find((row) => row.id === id); return user ? { id: user.id, role: user.role, staffLevel: db.staff.find((row) => row.userId === id)?.level ?? null } : null; },
    currentSessionId: async () => db.sessions.find((row) => row.userId === "owner" && row.current)?.id ?? null,
    db: fake as never,
    ...over,
  };
}
function sessionRow(userId: string, id: string, hash: string, extra: Record<string, unknown> = {}) {
  const row = { id, userId, deviceHash: hash, createdAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000), revokedAt: null, revokedReason: null, lastSeenAt: new Date(), userAgent: "Chrome 140 · Windows", ipMasked: null, country: null, newDevice: false, newDeviceSeenAt: null, ...extra };
  db.sessions.push(row);
  return row;
}
const SID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("device route: the owner closes, blocks and unblocks a staff device; audit rows, never the hash", async () => {
  person("owner", "OWNER"); person("helper", "HELPER");
  sessionRow("helper", SID(1), "h1");
  const http = await import("../lib/user-devices-http");
  assert.equal((await http.handleAdminDevices("helper", deps({ action: "block", sessionId: SID(1) }))).status, 200);
  assert.deepEqual([db.blocks.length, db.sessions[0].revokedReason], [1, SESSION_END.owner]);
  assert.equal((await http.handleAdminDevices("helper", deps({ action: "unblock", blockId: db.blocks[0].id }))).status, 200);
  assert.deepEqual(db.audits.map((row) => row.action), ["USER_DEVICE_BLOCKED", "USER_DEVICE_UNBLOCKED"]);
  assert.ok(!JSON.stringify(db.audits).includes("h1"), "no device hash in the audit log");
});

test("device route: on the own account the device in use can be neither closed nor blocked (X1); 'close all' keeps it", async () => {
  person("owner", "OWNER");
  sessionRow("owner", SID(1), "here", { current: true }); sessionRow("owner", SID(2), "phone");
  const http = await import("../lib/user-devices-http");
  const block = await http.handleAdminDevices("owner", deps({ action: "block", sessionId: SID(1) }));
  assert.deepEqual([block.status, (await block.json()).error], [409, "Bu cihazla indi daxil olmusunuz. Onu bloklamaq olmaz."]);
  const close = await http.handleAdminDevices("owner", deps({ action: "close", sessionId: SID(1) }));
  assert.deepEqual([close.status, (await close.json()).error], [409, "Cari sessiyanı bağlamaq üçün çıxış edin."]);
  assert.equal(db.blocks.length, 0);
  assert.equal((await http.handleAdminDevices("owner", deps({ action: "close-all" }))).status, 200);
  assert.deepEqual(db.sessions.map((row) => Boolean(row.revokedAt)), [false, true], "only the other device closed");
  assert.equal((await http.handleAdminDevices("owner", deps({ action: "block", sessionId: SID(2) }))).status, 200, "another own device can be blocked");
  const noSession = await http.handleAdminDevices("owner", deps({ action: "close-all" }, { currentSessionId: async () => null }));
  assert.equal(noSession.status, 403, "own account without a known current session: refused, nothing closed");
});

test("device route: staff never act (refused before any read), a second OWNER row and an ADMIN without a row are refused", async () => {
  person("owner", "OWNER"); person("ceo", "CEO"); person("other-owner", "OWNER"); person("leftover", null);
  sessionRow("owner", SID(1), "o1");
  const http = await import("../lib/user-devices-http");
  touched.length = 0;
  const staff = await http.handleAdminDevices("owner", deps({ action: "block", sessionId: SID(1) }, { requireAdmin: async () => null }));
  assert.deepEqual([staff.status, touched], [403, []], "staff (requireRole lets only the owner through): nothing read");
  for (const target of ["other-owner", "leftover"]) assert.equal((await http.handleAdminDevices(target, deps({ action: "close-all" }))).status, 403, target);
  assert.equal(db.sessions[0].revokedAt, null);
  const route = read("app/api/admin/users/[userId]/devices/route.ts");
  assert.match(route, /requireAdmin: \(\) => requireRole\("ADMIN"\)/);
  assert.match(route, /currentSessionId: \(\) => currentSessionId\(\)/);
});

// ------------------------------------------------------------------------------------------------- logout reasons
test("logout reasons: own logout / new login in the same browser = Özü çıxıb; idle = Müddəti bitib; owner's block / new link = Siz bağladınız", async () => {
  person("owner", "OWNER"); const ceo = person("ceo", "CEO");
  const a = await login(ceo);
  const b = await login(ceo); // same browser: the old session is ended
  assert.equal(a.revokedReason, SESSION_END.self);
  await auth.destroySession();
  assert.equal(b.revokedReason, SESSION_END.self);
  const c = await login(ceo);
  c.lastSeenAt = new Date(Date.now() - 3 * 60 * 60 * 1000);
  assert.equal(await auth.currentUser(), null);
  assert.equal(c.revokedReason, SESSION_END.expired);
  const manage = await import("../lib/admin-staff-manage");
  const d = await login(ceo);
  await manage.setStaffBlocked(fake as never, { ownerId: "owner", userId: ceo, blocked: true });
  assert.equal(d.revokedReason, SESSION_END.owner);
  for (const path of ["lib/admin-sessions.ts", "lib/admin-2fa.ts", "app/api/account/security/password/route.ts"]) assert.match(read(path), /revokedReason: SESSION_END\.self/, path);
  assert.match(read("lib/admin-staff-manage.ts"), /closeSessions\(tx, input\.userId, now, SESSION_END\.owner\)[\s\S]*closeSessions\(tx, input\.userId, now, SESSION_END\.owner\)[\s\S]*closeSessions\(tx, input\.userId, now, SESSION_END\.self\)/);
});

test("Çıxış vaxtı: open, closed with a reason, a reason-less old logout, ran out (exact time), went idle (no time)", () => {
  const now = new Date("2026-12-21T12:00:00Z"), created = new Date("2026-12-21T08:00:00Z");
  const base = { createdAt: created, expiresAt: new Date("2026-12-21T20:00:00Z"), lastSeenAt: new Date("2026-12-21T11:30:00Z"), revokedAt: null, revokedReason: null };
  assert.equal(devices.loginEndText(devices.loginEnd(base, now)), "Aktiv");
  const closed = new Date("2026-12-21T09:00:00Z");
  assert.equal(devices.loginEndText(devices.loginEnd({ ...base, revokedAt: closed, revokedReason: "SELF" }, now)), "2026-12-21 13:00:00 · Özü çıxıb");
  assert.equal(devices.loginEndText(devices.loginEnd({ ...base, revokedAt: closed, revokedReason: "OWNER" }, now)), "2026-12-21 13:00:00 · Siz bağladınız");
  assert.equal(devices.loginEndText(devices.loginEnd({ ...base, revokedAt: closed, revokedReason: null }, now)), "2026-12-21 13:00:00 · Bağlanıb");
  assert.equal(devices.loginEndText(devices.loginEnd({ ...base, lastSeenAt: new Date("2026-12-21T09:00:00Z") }, now)), "Müddəti bitib", "idle: time unknown");
  const ranOut = { ...base, expiresAt: new Date("2026-12-21T11:00:00Z"), lastSeenAt: new Date("2026-12-21T10:59:00Z") };
  assert.equal(devices.loginEndText(devices.loginEnd(ranOut, now)), "2026-12-21 15:00:00 · Müddəti bitib");
});

// ------------------------------------------------------------------------------------------------- alerts
test("alerts: T41 texts newest first, only open ones; 'Tanıyıram' closes once with an audit row (8-character session prefix)", async () => {
  person("owner", "OWNER"); person("ceo", "CEO");
  sessionRow("ceo", SID(1), "x1", { newDevice: true, createdAt: new Date("2026-12-21T06:00:00Z"), userAgent: null });
  sessionRow("ceo", SID(2), "x2", { newDevice: true, createdAt: new Date("2026-12-21T07:00:00Z") });
  sessionRow("ceo", SID(3), "x3", { newDevice: true, newDeviceSeenAt: new Date() });
  const alerts = await devices.loadNewDeviceAlerts(fake);
  assert.deepEqual(alerts, [
    { sessionId: SID(2), text: "Yeni cihazdan giriş: ceo@example.test, Chrome 140 · Windows, 2026-12-21 11:00:00." },
    { sessionId: SID(1), text: "Yeni cihazdan giriş: ceo@example.test, Naməlum cihaz, 2026-12-21 10:00:00." },
  ]);
  assert.equal(await devices.acknowledgeNewDevice(fake, { ownerId: "owner", sessionId: SID(2) }), true);
  assert.equal(await devices.acknowledgeNewDevice(fake, { ownerId: "owner", sessionId: SID(2) }), false, "only once");
  assert.deepEqual(db.audits, [{ actorId: "owner", action: "ADMIN_NEW_DEVICE_ACKNOWLEDGED", entityType: "User", entityId: "ceo", metadata: { session: SID(2).slice(0, 8) } }]);
  assert.deepEqual((await devices.loadNewDeviceAlerts(fake)).map((alert) => alert.sessionId), [SID(1)]);
  const { auditActionLabel } = await import("../lib/audit-action-labels");
  assert.equal(auditActionLabel("ADMIN_NEW_DEVICE_ACKNOWLEDGED"), "Yeni cihazdan giriş tanındı");
});

test("alert route: staff and visitors 403 before any read; CSRF, budget and body checked; ok is idempotent", async () => {
  const http = await import("../lib/staff-alerts-http");
  let reads = 0;
  const base = { requireOwner: async () => ({ id: "owner" }), csrf: () => null, allow: () => true, body: async () => ({ ok: true as const, value: { sessionId: SID(1) } }), load: async () => { reads += 1; return []; }, acknowledge: async () => { reads += 1; return false; } };
  assert.equal((await http.handleStaffAlertsGet({ ...base, requireOwner: async () => null })).status, 403);
  assert.equal((await http.handleStaffAlertsAck({ ...base, requireOwner: async () => null })).status, 403);
  assert.equal(reads, 0, "nothing read for a non-owner");
  assert.equal((await http.handleStaffAlertsAck({ ...base, csrf: () => new Response(null, { status: 403 }) })).status, 403);
  assert.equal((await http.handleStaffAlertsAck({ ...base, allow: () => false })).status, 429);
  assert.equal((await http.handleStaffAlertsAck({ ...base, body: async () => ({ ok: true as const, value: { sessionId: "x" } }) })).status, 400);
  const ok = await http.handleStaffAlertsAck(base);
  assert.deepEqual([ok.status, await ok.json(), ok.headers.get("cache-control")], [200, { ok: true, changed: false }, "no-store"]);
  assert.equal(reads, 1);
  assert.match(read("app/api/admin/staff-alerts/route.ts"), /requireOwner: \(\) => requireRole\("ADMIN"\)[\s\S]*requireOwner: \(\) => requireRole\("ADMIN"\)/);
});

test("e-mail: subject X4, lines T41 + X5, values escaped in the HTML", async () => {
  const { buildTransactionalEmail } = await import("../lib/email-templates");
  const mail = buildTransactionalEmail("ADMIN_STAFF_NEW_DEVICE", { email: "ceo@example.test", device: "<b>Chrome</b>", time: "2026-12-21 10:00:00" }, "BAGATI <no-reply@example.test>", "owner@example.test", "<m@example.test>");
  assert.equal(mail.subject, "BAGATI: işçi yeni cihazdan daxil oldu");
  assert.match(String(mail.text), /Yeni cihazdan giriş: ceo@example\.test, <b>Chrome<\/b>, 2026-12-21 10:00:00\./);
  assert.match(String(mail.text), /Tanımırsınızsa, Təhlükəsizlik mərkəzində «İşçilər» bölməsində cihazı bloklayın\./);
  assert.ok(String(mail.html).includes("&lt;b&gt;Chrome&lt;/b&gt;") && !String(mail.html).includes("<b>Chrome</b>"));
});

// ------------------------------------------------------------------------------------------------- the tab
test("İşçilər tab data: owner first, devices with country, 'Bu cihaz' only on the owner's own, idle sessions count as ended", async () => {
  person("owner", "OWNER"); person("helper", "HELPER"); person("ceo", "CEO");
  const now = new Date();
  sessionRow("owner", SID(1), "here", { country: "AZ" });
  sessionRow("ceo", SID(2), "c1", { country: "TR", lastSeenAt: new Date(now.getTime() - 3 * 60 * 60 * 1000) });
  sessionRow("helper", SID(3), "here");
  db.blocks.push({ id: "b9", userId: "helper", deviceHash: "gone", label: "Safari · iOS", blockedAt: now, unblockedAt: null });
  const people = await devices.loadStaffDevices(fake, { now, viewerId: "owner", currentSessionId: SID(1) });
  assert.deepEqual(people.map((row) => [row.userId, row.level, row.self]), [["owner", "OWNER", true], ["ceo", "CEO", false], ["helper", "HELPER", false]]);
  assert.deepEqual(people[0].devices.map((d) => [d.current, d.country, d.state]), [[true, "AZ", "active"]]);
  assert.deepEqual(people[1].devices.map((d) => [d.current, d.country, d.state]), [[false, "TR", "expired"]], "idle = ended");
  assert.deepEqual(people[2].devices.map((d) => [d.current, d.state]), [[false, "active"], [false, "blocked"]], "the same hash on another account is never 'Bu cihaz'");
  assert.deepEqual(people[1].logins.map((login) => login.end), [{ kind: "ended", at: null, reason: "EXPIRED" }]);
});

test("pages and shell: the tab is owner-only and shows no IP; the strip asks only on the owner's pages and never moves content", () => {
  const page = read("app/admin/security-center/staff/page.tsx");
  const a = page.indexOf('requireRole("ADMIN")'), b = page.indexOf('requireSecurityPermission(admin, "security.view")'), c = page.indexOf("redirect(await adminDeniedPath())"), d = page.indexOf("loadStaffDevices(");
  assert.ok(a > 0 && a < b && b < c && c < d, "owner + security.view before any data");
  assert.doesNotMatch(page, /ipMasked|ipFull|deviceHash|<Ip\b/, "no IP and no hash on the tab");
  assert.match(page, /device\.current \? <span key="a" \/> : <AdminDeviceRowActions/, "no button for the device in use");
  assert.match(page, /canAct && !person\.self &&/, "no 'close all' on the own account");
  const shell = read("components/admin-shell.tsx");
  assert.match(shell, /<AdminNewDeviceStrip enabled=\{!access \|\| access\.level === "OWNER"\} \/>/);
  const strip = read("components/admin-new-device-strip.tsx");
  assert.match(strip, /if \(!enabled\) return;/);
  assert.match(strip, /if \(!enabled \|\| !alerts\.length\) return null;/);
  assert.match(strip, /className="pointer-events-none fixed inset-x-0 top-\[68px\]/, "fixed: never a layout shift");
  // Pages that leave `access` out are owner-only (requireRole("ADMIN")): only there does the strip ask.
  for (const path of ["app/admin/audit-log/page.tsx", "app/admin/email/page.tsx", "app/admin/page.tsx", "app/admin/system/page.tsx", "app/admin/staff/page.tsx", "app/admin/security-center/page.tsx", "app/admin/security-center/staff/page.tsx"]) {
    const source = read(path);
    if (!/<AdminShell email=\{admin\.email\} messagingEnabled/.test(source)) continue;
    assert.match(source, /const admin = await requireRole\("ADMIN"\)/, path);
  }
});

test("SQL file 2: additive, can run twice, names match Prisma; the schema has the four columns", () => {
  const sql = read("prisma/migrations/20261221120000_admin_staff_devices/migration.sql");
  for (const column of ["revokedReason", "country", "newDevice", "newDeviceSeenAt"]) assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS "${column}"`), column);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "AuthSession_newDevice_open_idx"/);
  assert.match(sql, /IN \('SELF', 'OWNER', 'EXPIRED'\)/);
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ""), /\b(DROP|DELETE|TRUNCATE|UPDATE|RENAME)\b/i, "nothing removed or rewritten");
  const schema = read("prisma/schema.prisma");
  for (const line of [/revokedReason\s+String\?\s+@db\.VarChar\(16\)/, /country\s+String\?\s+@db\.VarChar\(2\)/, /newDevice\s+Boolean\s+@default\(false\)/, /newDeviceSeenAt DateTime\?/]) assert.match(schema, line);
  assert.deepEqual(Object.values(SESSION_END), ["SELF", "OWNER", "EXPIRED"]);
});
