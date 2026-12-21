/**
 * ADMIN-STAFF-1 step 1 ("the lock"): an ADMIN account has admin rights only as the OWNER; staff and unregistered admins are
 * refused everywhere by default. Unit tests only: an in-memory stand-in replaces the database and the cookie store; the
 * session code and the routes are the real ones. Everything that reaches lib/prisma is imported dynamically, after the
 * stand-in is set.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import test, { before, beforeEach } from "node:test";
import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import { DEVICES_1_TEXT } from "../lib/devices-text";

process.env.SESSION_SECRET ??= "admin-staff-1-unit-test-secret-0123456789abcdef";
process.env.BAGATI_ADMIN_2FA_KEY = Buffer.alloc(32, 7).toString("base64");
delete process.env.BAGATI_ADMIN_2FA_REQUIRED;

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
function files(dir: string, pattern: RegExp): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(join(root, path)).isDirectory() ? files(path, pattern) : pattern.test(name) ? [path] : [];
  });
}

type Level = "OWNER" | "CEO" | "HELPER";
type User = { id: string; email: string; role: "CUSTOMER" | "VENDOR" | "ADMIN"; isActive: boolean; passwordAuthEnabled: boolean; passwordHash: string; emailVerifiedAt: Date | null };
type Session = { id: string; userId: string; expiresAt: Date; revokedAt: Date | null; createdAt: Date; lastSeenAt: Date | null; deviceHash: string | null; userAgent: string | null; ipMasked: string | null; ipFull: string | null };
type TwoFactor = { userId: string; secretEncrypted: string; enrolledAt: Date | null; lastUsedStep: number | null; failedAttempts: number; lockedUntil: Date | null };
const state = {
  users: [] as User[], staff: new Map<string, Level>(), sessions: [] as Session[], blocks: [] as Array<{ userId: string; deviceHash: string }>,
  twoFactor: new Map<string, TwoFactor>(), recoveryCodes: 0, audits: [] as Array<{ actorId: string; action: string; metadata?: Record<string, unknown> }>, staffReadFails: false,
};
const jar = new Map<string, string>();
const PASSWORD = "long-enough-phrase";
const passwordHash = bcrypt.hashSync(PASSWORD, 4);

/** Only what signing in and the access check need. Any other model throws: a refused request must not reach it. */
const models = {
  user: {
    findUnique: async ({ where }: { where: { id: string; isActive?: boolean } }) => {
      const user = state.users.find((row) => row.id === where.id && (where.isActive === undefined || row.isActive === where.isActive));
      return user ? { ...user, customerProfile: null, vendorProfile: null, adminTwoFactor: state.twoFactor.get(user.id) ?? null } : null;
    },
  },
  adminStaff: {
    findUnique: async ({ where }: { where: { userId: string } }) => {
      if (state.staffReadFails) throw new Error("table missing");
      const level = state.staff.get(where.userId);
      // ADMIN-STAFF-2: level and ticks; no 2-step login here, so staff are refused also where a tick would open the route.
      return level ? { level, sections: ["orders", "orders:edit"], user: { adminTwoFactor: state.twoFactor.get(where.userId) ?? null } } : null;
    },
  },
  authSession: {
    create: async ({ data }: { data: Partial<Session> & { id: string; userId: string; expiresAt: Date } }) => {
      state.sessions.push({ revokedAt: null, createdAt: new Date(), lastSeenAt: null, deviceHash: null, userAgent: null, ipMasked: null, ipFull: null, ...data });
    },
    findUnique: async ({ where }: { where: { id: string } }) => state.sessions.find((row) => row.id === where.id) ?? null,
    updateMany: async ({ where, data }: { where: { id?: string; userId?: string }; data: Partial<Session> }) => {
      const rows = state.sessions.filter((row) => !row.revokedAt && (typeof where.id !== "string" || row.id === where.id) && (!where.userId || row.userId === where.userId));
      for (const row of rows) Object.assign(row, data);
      return { count: rows.length };
    },
  },
  deviceBlock: { findFirst: async ({ where }: { where: { userId: string; deviceHash: string } }) => state.blocks.find((row) => row.userId === where.userId && row.deviceHash === where.deviceHash) ? { id: "block" } : null },
  adminTwoFactor: {
    findUnique: async ({ where }: { where: { userId: string } }) => state.twoFactor.get(where.userId) ?? null,
    updateMany: async ({ where, data }: { where: { userId: string }; data: Partial<TwoFactor> }) => { Object.assign(state.twoFactor.get(where.userId)!, data); return { count: 1 }; },
  },
  adminRecoveryCode: { deleteMany: async () => ({ count: 0 }), createMany: async ({ data }: { data: unknown[] }) => { state.recoveryCodes += data.length; return { count: data.length }; } },
  auditLog: { create: async ({ data }: { data: (typeof state.audits)[number] }) => { state.audits.push(data); return {}; } },
  securityEvent: { create: async () => ({}) },
  authRateLimit: { deleteMany: async () => ({ count: 0 }) },
};
const touched: string[] = [];
const fake: Record<string, unknown> = new Proxy(models as Record<string, unknown>, {
  get(target, name: string) {
    if (name === "$transaction") return async (work: (tx: unknown) => Promise<unknown>) => work(fake);
    if (name === "$executeRaw") return async () => 0;
    if (name === "$queryRaw") return async (query: { sql?: string } | TemplateStringsArray, ...values: unknown[]) => {
      const text = Array.isArray(query) ? query.join("?") : String((query as { sql?: string }).sql);
      if (text.includes('"AuthRateLimit"')) return [{ attempts: 1 }];
      if (text.includes('btrim("email")')) return state.users.filter((user) => user.email === values[0]).map(({ id }) => ({ id }));
      touched.push("$queryRaw");
      throw new Error(`unexpected query: ${text.slice(0, 80)}`);
    };
    if (name in target || typeof name === "symbol" || name === "then") return target[name];
    return new Proxy({}, { get: (_model, method) => () => { touched.push(`${name}.${String(method)}`); throw new Error(`unexpected ${name}.${String(method)}`); } });
  },
});

let auth: typeof import("../lib/auth");
let NextRequestClass: typeof import("next/server").NextRequest;

before(async () => {
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  const nextHeaders = createRequire(__filename)("next/headers") as { cookies: unknown; headers: unknown };
  nextHeaders.cookies = async () => ({ get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined, getAll: () => [] });
  nextHeaders.headers = async () => new Headers({ host: "localhost" });
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, fake, "no real database client");
  ({ NextRequest: NextRequestClass } = await import("next/server"));
  auth = await import("../lib/auth");
});
beforeEach(() => {
  Object.assign(state, { users: [], staff: new Map(), sessions: [], blocks: [], twoFactor: new Map(), recoveryCodes: 0, audits: [], staffReadFails: false });
  jar.clear();
  touched.length = 0;
});

function account(id: string, role: User["role"], level?: Level): User {
  const user: User = { id, email: `${id}@example.test`, role, isActive: true, passwordAuthEnabled: true, passwordHash, emailVerifiedAt: new Date() };
  state.users.push(user);
  if (level) state.staff.set(id, level);
  return user;
}
async function signIn(user: User) {
  jar.clear();
  jar.set("bagati_session", (await auth.createSession(user.id)).value);
  return state.sessions.at(-1)!;
}
function request(path: string, method: string, body?: unknown, cookies: Record<string, string> = {}) {
  const cookie = [...jar, ...Object.entries(cookies)].map(([name, value]) => `${name}=${value}`).join("; ");
  return new NextRequestClass(`http://localhost${path}`, {
    method, headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
  });
}

// ------------------------------------------------------------------------------------------------- who passes
test("only the OWNER passes the admin check; staff, an unregistered ADMIN and other roles do not", async () => {
  for (const [user, allowed] of [
    [account("owner", "ADMIN", "OWNER"), true], [account("staff", "ADMIN", "CEO"), false], [account("helper", "ADMIN", "HELPER"), false],
    [account("unregistered", "ADMIN"), false], [account("seller", "VENDOR"), false], [account("buyer", "CUSTOMER"), false],
  ] as const) {
    await signIn(user);
    assert.equal((await auth.currentUser())?.id, user.id, `${user.id} is signed in`);
    assert.equal((await auth.requireRole("ADMIN"))?.id ?? null, allowed ? user.id : null, user.id);
    assert.equal(Boolean(await auth.requireRole("VENDOR", "ADMIN")), allowed || user.role === "VENDOR", `${user.id}: a route shared with sellers`);
  }
});

test("a staff row never gives a customer or seller admin rights", async () => {
  await signIn(account("buyer", "CUSTOMER", "OWNER"));
  assert.equal(await auth.requireRole("ADMIN"), null);
});

test("a failed level read refuses (for example the code is live before the SQL); customers and sellers are not affected", async () => {
  state.staffReadFails = true;
  await signIn(account("owner", "ADMIN", "OWNER"));
  assert.equal(await auth.requireRole("ADMIN"), null);
  await signIn(account("seller", "VENDOR"));
  assert.equal((await auth.requireRole("VENDOR"))?.id, "seller");
  await signIn(account("buyer", "CUSTOMER"));
  assert.equal((await auth.requireRole("CUSTOMER"))?.id, "buyer");
});

test("a changed level works on the next request", async () => {
  await signIn(account("owner", "ADMIN", "OWNER"));
  assert.ok(await auth.requireRole("ADMIN"));
  state.staff.set("owner", "HELPER");
  assert.equal(await auth.requireRole("ADMIN"), null);
});

// ------------------------------------------------------------------------------------------------- every admin route
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
// The sign-in itself, and the one-time set-up link (ADMIN-STAFF-2: scripts/admin-staff-2.test.ts).
const PUBLIC_ROUTES = new Set(["app/api/admin/login/route.ts", "app/api/admin/setup/route.ts"]);
const PRE_SESSION = new Set(["app/api/admin/login/2fa/route.ts"]); // needs the challenge cookie of a correct password (401 without)

test("every admin API handler refuses staff and unregistered admins before it touches any data", async () => {
  const routes = [...files("app/api/admin", /^route\.ts$/), "app/api/catalog-import/categories/route.ts"].filter((path) => !PUBLIC_ROUTES.has(path));
  assert.ok(routes.length >= 69);
  const people = [account("staff", "ADMIN", "CEO"), account("helper", "ADMIN", "HELPER"), account("unregistered", "ADMIN")];
  const problems: string[] = [];
  let calls = 0;
  for (const path of routes) {
    const route = await import(pathToFileURL(join(root, path)).href) as Record<string, (request: unknown, context: unknown) => Promise<Response>>;
    const handlers = METHODS.filter((method) => typeof (route[method] ?? (route.default as never)?.[method]) === "function");
    if (!handlers.length) problems.push(`${path}: no handler found`);
    for (const method of handlers) for (const person of people) {
      await signIn(person);
      touched.length = 0;
      const params = Promise.resolve(Object.fromEntries([...path.matchAll(/\[(\.\.\.)?(\w+)\]/g)].map((match) => [match[2], match[1] ? ["commissions"] : "x1"])));
      const handler = route[method] ?? (route.default as never as typeof route)[method];
      const url = path.replace(/^app|\/route\.ts$/g, "").replace(/\[(\.\.\.)?\w+\]/g, "x1");
      const status = await handler(request(url, method), { params }).then((response) => response.status, (error) => `threw ${error}`);
      calls += 1;
      if (status !== (PRE_SESSION.has(path) ? 401 : 403)) problems.push(`${method} ${path} as ${person.id}: ${status}`);
      if (touched.length) problems.push(`${method} ${path} as ${person.id} read ${touched.join(", ")}`);
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(calls >= 82 * people.length, `only ${calls} calls`);
  // Control: the same call as the owner gets past the check and reaches the data, so the 403s above are the level's work.
  await signIn(account("owner", "ADMIN", "OWNER"));
  touched.length = 0;
  const { GET } = await import("../app/api/admin/store-options/route");
  await assert.rejects(async () => GET());
  assert.ok(touched.length > 0);
});

test("every admin page asks for the owner before anything else, and no code decides admin rights another way", () => {
  const pages = files("app/admin", /^page\.tsx$/).filter((path) => path !== "app/admin/login/page.tsx" && path !== "app/admin/setup/page.tsx");
  assert.ok(pages.length >= 19);
  for (const path of pages) {
    const source = read(path);
    const body = source.slice(source.indexOf("export default async function"));
    // ADMIN-STAFF-2: the owner, or staff with the page's tick (which one: scripts/admin-staff-2.test.ts).
    assert.match(body, /const admin = (?:section\?\.staff \? await requireStaff\(\.\.\.section\.staff\) : )?await (?:requireRole\("ADMIN"\)|requireStaff\("[a-z]+", "look"\)|adminAccount\(\))[^\n]*;\n\s+if \(!admin[^\n]*\) redirect\((?:"\/admin\/login"|await adminDeniedPath\(\))\);/, path);
    const guard = body.search(/await (requireRole\("ADMIN"\)|requireStaff\(|adminAccount\(\))/);
    const firstRead = body.search(/\bprisma\.|await load|await find/);
    assert.ok(firstRead < 0 || firstRead > guard, `${path}: data before the check`);
  }
  // `role === "ADMIN"` alone is not a right. These places use it for sign-in rules, labels and links only.
  const shortcuts = ["app", "lib", "components"].flatMap((dir) => files(dir, /\.tsx?$/)).filter((path) => /role [!=]== "ADMIN"/.test(read(path))).sort();
  assert.deepEqual(shortcuts, [
    "app/api/account/security/password/route.ts", "app/api/admin/login/route.ts", "app/api/auth/reset-password/route.ts",
    "components/customer-account-menu.tsx", "components/mobile-bottom-nav.tsx", "components/mobile-menu.tsx",
    "lib/admin-2fa.ts", "lib/admin-login-audit.ts", "lib/admin-staff-manage.ts", "lib/auth.ts", "lib/login-portal.ts", "lib/security-monitoring/admin.ts", "lib/session-policy.ts",
    // ADMIN-STAFF-3: the TARGET of a device action / the people listed in the "İşçilər" tab (who acts: requireRole only).
    "lib/staff-devices.ts", "lib/user-devices-http.ts",
  ]);
});

test("the two finer permission hooks are asked on every route that has one", () => {
  assert.match(read("app/api/admin/security/events/route.ts"), /if \(!admin \|\| !requireSecurityPermission\(admin, "security\.view"\)\) return/);
  assert.equal(read("app/api/admin/site-settings/route.ts").match(/if \(!admin \|\| !requireSettingPermission\(admin, null\)\) return/g)?.length, 2);
});

// ------------------------------------------------------------------------------------------------- closed session, blocked device
test("a closed session and a switched-off account stop working on the next request", async () => {
  const owner = account("owner", "ADMIN", "OWNER");
  const session = await signIn(owner);
  assert.ok(await auth.requireRole("ADMIN"));
  session.revokedAt = new Date();
  assert.equal(await auth.requireRole("ADMIN"), null, "closed");
  await signIn(owner);
  owner.isActive = false;
  assert.equal(await auth.requireRole("ADMIN"), null, "switched off");
});

test("a blocked device loses an admin session that is still open, and the session is closed", async () => {
  const session = await signIn(account("owner", "ADMIN", "OWNER"));
  assert.ok(await auth.requireRole("ADMIN"));
  state.blocks.push({ userId: "owner", deviceHash: session.deviceHash! });
  assert.equal(await auth.requireRole("ADMIN"), null);
  assert.ok(session.revokedAt);
  state.blocks.length = 0;
  assert.equal(await auth.requireRole("ADMIN"), null, "unblocking does not reopen it");
});

const DEVICE = "d".repeat(43);
async function blockThisDevice(userId: string) {
  const { deviceHashOf } = await import("../lib/device-cookie");
  jar.clear();
  jar.set("bagati_device", DEVICE);
  state.blocks.push({ userId, deviceHash: deviceHashOf(DEVICE) });
}

test("admin password login from a blocked device: clear refusal, no session, written to the audit log", async () => {
  const owner = account("owner", "ADMIN", "OWNER");
  await blockThisDevice(owner.id);
  const { POST } = await import("../app/api/admin/login/route");
  const response = await POST(request("/api/admin/login", "POST", { email: owner.email, password: PASSWORD }) as never);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, DEVICES_1_TEXT.loginBlocked);
  assert.equal(response.headers.get("set-cookie")?.includes("bagati_session") ?? false, false);
  assert.equal(state.sessions.length, 0);
  assert.deepEqual(state.audits.map((row) => [row.actorId, row.action, row.metadata?.reason]), [["owner", "ADMIN_LOGIN_FAILED", "device-blocked"]]);
});

test("2-step login from a blocked device: the right code still gets no session", async () => {
  const owner = account("owner", "ADMIN", "OWNER");
  const { encryptTotpSecret } = await import("../lib/admin-2fa-crypto");
  const { generateTotpSecret, totpAt } = await import("../lib/totp");
  const { challengeCookie } = await import("../lib/admin-2fa");
  const secret = generateTotpSecret();
  state.twoFactor.set(owner.id, { userId: owner.id, secretEncrypted: encryptTotpSecret(secret, owner.id), enrolledAt: new Date(), lastUsedStep: null, failedAttempts: 0, lockedUntil: null });
  await blockThisDevice(owner.id);
  const challenge = await challengeCookie(owner.id, owner.passwordHash, "code");
  const { POST } = await import("../app/api/admin/login/2fa/route");
  const response = await POST(request("/api/admin/login/2fa", "POST", { code: totpAt(secret, Date.now()) }, { [challenge.name]: challenge.value }) as never);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, DEVICES_1_TEXT.loginBlocked);
  assert.equal(state.sessions.length, 0);
  assert.equal(state.audits.at(-1)?.metadata?.reason, "device-blocked");
});

test("2-step set-up from a blocked device is refused before 2FA is switched on, so no recovery codes are lost", async () => {
  const owner = account("owner", "ADMIN", "OWNER");
  const { encryptTotpSecret } = await import("../lib/admin-2fa-crypto");
  const { generateTotpSecret, totpAt } = await import("../lib/totp");
  const { challengeCookie } = await import("../lib/admin-2fa");
  const secret = generateTotpSecret();
  state.twoFactor.set(owner.id, { userId: owner.id, secretEncrypted: encryptTotpSecret(secret, owner.id), enrolledAt: null, lastUsedStep: null, failedAttempts: 0, lockedUntil: null });
  await blockThisDevice(owner.id);
  const challenge = await challengeCookie(owner.id, owner.passwordHash, "enroll");
  const { POST } = await import("../app/api/admin/2fa/activate/route");
  const response = await POST(request("/api/admin/2fa/activate", "POST", { code: totpAt(secret, Date.now()) }, { [challenge.name]: challenge.value }) as never);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, DEVICES_1_TEXT.loginBlocked);
  assert.equal(state.twoFactor.get(owner.id)?.enrolledAt, null);
  assert.deepEqual([state.recoveryCodes, state.sessions.length], [0, 0]);
});

// ------------------------------------------------------------------------------------------------- owner protection, audit log
test("nobody can switch off the owner or touch the owner's devices through the panel", async () => {
  const { setUserActiveAudited } = await import("../lib/admin-audited-writes");
  const writes: unknown[] = [];
  const owner = { id: "owner", role: "ADMIN", isActive: true };
  const inRole = (where: { id: string; role: { in: string[] } }) => where.id === owner.id && where.role.in.includes(owner.role);
  const tx = {
    user: { updateMany: async ({ where }: never) => ({ count: inRole(where) ? 1 : 0 }), findFirst: async ({ where }: never) => inRole(where) ? owner : null },
    authSession: { updateMany: async () => { writes.push("sessions"); return { count: 1 }; } },
    auditLog: { create: async () => { writes.push("audit"); } },
  };
  const db = { $transaction: async (run: (client: unknown) => Promise<unknown>) => run(tx) };
  assert.deepEqual(await setUserActiveAudited(db as never, "staff", "owner", false), { kind: "NOT_FOUND" });
  assert.deepEqual(writes, []);

  const { handleAdminDevices } = await import("../lib/user-devices-http");
  for (const body of [{ action: "close-all" }, { action: "block", sessionId: "0b0e7f7e-0000-4000-8000-000000000001" }]) {
    const response = await handleAdminDevices("owner", {
      csrf: () => null, requireAdmin: async () => ({ id: "staff", role: "ADMIN" }), allow: () => true, body: async () => ({ ok: true, value: body }),
      findUser: async () => ({ id: "owner", role: "ADMIN" }), db: new Proxy({}, { get: () => { throw new Error("must not be reached"); } }) as never,
    });
    assert.equal(response.status, 403, body.action);
  }
});

test("the migration protects the owner in the database and never guesses who the owner is", () => {
  const sql = read("prisma/migrations/20261217120000_admin_staff/migration.sql");
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "AdminStaff_one_owner_key" ON "AdminStaff"\("level"\) WHERE "level" = 'OWNER';/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON "AdminStaff"/);
  assert.match(sql, /BEFORE DELETE OR UPDATE OF "role", "isActive" ON "User"/);
  // Only ACTIVE admins count: a switched-off ADMIN account neither becomes the owner nor stops the choice.
  assert.match(sql, /WHERE u\."role" = 'ADMIN' AND u\."isActive"\n  AND \(SELECT count\(\*\) FROM "User" WHERE "role" = 'ADMIN' AND "isActive"\) = 1\n  AND NOT EXISTS/);
  for (const script of ["scripts/bootstrap-admin.ts", "scripts/convert-owner-vendor-to-admin.ts"]) {
    assert.deepEqual(read(script).match(/user\.count\([^)]*\)/g), ['user.count({ where: { role: "ADMIN", isActive: true } })'], script);
  }
  assert.match(sql, /REFERENCES "User"\("id"\) ON DELETE RESTRICT/);
});

test("ADMIN accounts and levels are written only by the two owner scripts; no code deletes the audit log", () => {
  const code = ["app", "lib", "components", "scripts", "prisma"].flatMap((dir) => files(dir, /\.(ts|tsx|mjs|cjs|js)$/)).filter((path) => !/\.test\.(ts|mjs)$|^scripts\/auth-switch-browser-server\.ts$/.test(path));
  const matching = (pattern: RegExp) => code.filter((path) => pattern.test(read(path))).sort();
  assert.deepEqual(matching(/adminStaff\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/), ["lib/admin-staff-manage.ts", "scripts/bootstrap-admin.ts", "scripts/convert-owner-vendor-to-admin.ts"]);
  assert.deepEqual(matching(/^\s+role: "ADMIN",$/m), ["scripts/bootstrap-admin.ts", "scripts/convert-owner-vendor-to-admin.ts"]);
  assert.deepEqual(matching(/auditLog\.(delete|deleteMany|update|updateMany|upsert)\(|DELETE\s+FROM\s+"AuditLog"|TRUNCATE[^;]*"AuditLog"/i), []);
  assert.deepEqual(matching(/UPDATE\s+"AuditLog"/i), ["lib/security-monitoring/jobs.ts"], "only the 30-day IP masking");
});
