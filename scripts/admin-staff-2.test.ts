/**
 * ADMIN-STAFF-2: what staff may and may not do, proven on the real routes. Unit tests only: an in-memory stand-in replaces
 * the database and the cookie store; sessions, access check, 2-step login and every route are the real ones. Everything that
 * reaches lib/prisma is imported dynamically, after the stand-in is set.
 *  - RULES is the owner-approved table (release-output/admin-staff-2/step-1-findings.md, section 3). A route or method that is
 *    missing here fails the test, so nobody can add an admin route without deciding who may use it.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import test, { before, beforeEach } from "node:test";
import { pathToFileURL } from "node:url";
import {
  ADMIN_MENU_SECTION, ADMIN_SECTION_KEYS, adminNameFor, DEFAULT_STAFF_SECTIONS, mayOpenMenuItem, mayUseSection, parseStaffSections, STAFF_LEVELS,
  type AdminSectionKey, type SectionNeed, type StaffLevel,
} from "../lib/admin-sections";
import { STAFF_TEXT } from "../lib/staff-text";

process.env.SESSION_SECRET ??= "admin-staff-2-unit-test-secret-0123456789abcdef";
process.env.BAGATI_ADMIN_2FA_KEY = Buffer.alloc(32, 7).toString("base64");
delete process.env.APP_BASE_URL; // the link must not depend on it: an error after the account exists would lose the link
delete process.env.BAGATI_ADMIN_2FA_REQUIRED;

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
const files = (dir: string, pattern: RegExp): string[] => readdirSync(join(root, dir)).flatMap((name) => {
  const path = `${dir}/${name}`;
  return statSync(join(root, path)).isDirectory() ? files(path, pattern) : pattern.test(name) ? [path] : [];
});

/* eslint-disable @typescript-eslint/no-explicit-any -- a small in-memory stand-in for the Prisma client */
type Row = Record<string, any>;
const db = { users: [] as Row[], staff: [] as Row[], sessions: [] as Row[], twoFactor: [] as Row[], codes: [] as Row[], resets: [] as Row[], audits: [] as Row[] };
const touched: string[] = [];
const jar = new Map<string, string>();

const userOf = (id: string) => db.users.find((row) => row.id === id);
const withRelations = (staff: Row | undefined) => staff && { ...staff, user: { ...userOf(staff.userId), adminTwoFactor: db.twoFactor.find((row) => row.userId === staff.userId) ?? null } };
/** The few Prisma conditions these routes use: equality, gt, not, and a relation filter on `user`. */
function fits(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === "user") return fits(userOf(row.userId) ?? {}, want);
    if (want && typeof want === "object" && !(want instanceof Date)) {
      if ("gt" in want) return row[key] > want.gt;
      if ("not" in want) return row[key] !== want.not;
      if ("in" in want) return want.in.includes(row[key]);
    }
    return (row[key] ?? null) === want;
  });
}
const table = (rows: () => Row[]) => ({
  findUnique: async ({ where }: Row) => rows().find((row) => fits(row, where)) ?? null,
  update: async ({ where, data }: Row) => Object.assign(rows().find((row) => fits(row, where))!, data),
  updateMany: async ({ where, data }: Row) => { const hit = rows().filter((row) => fits(row, where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length }; },
  deleteMany: async ({ where }: Row) => { const all = rows(), hit = all.filter((row) => fits(row, where)); hit.forEach((row) => all.splice(all.indexOf(row), 1)); return { count: hit.length }; },
});
const models: Row = {
  user: {
    ...table(() => db.users),
    findUnique: async ({ where }: Row) => { const user = db.users.find((row) => fits(row, where)); return user ? { ...user, customerProfile: null, vendorProfile: null, adminTwoFactor: db.twoFactor.find((row) => row.userId === user.id) ?? null } : null; },
    findFirst: async ({ where }: Row) => db.users.find((row) => fits(row, where)) ?? null,
    create: async ({ data }: Row) => { const user = { id: `new${db.users.length}`, isActive: true, emailVerifiedAt: null, ...data }; db.users.push(user); return user; },
  },
  adminStaff: {
    ...table(() => db.staff),
    findUnique: async ({ where }: Row) => withRelations(db.staff.find((row) => fits(row, where))) ?? null,
    create: async ({ data }: Row) => { db.staff.push({ ...data }); return data; },
  },
  authSession: {
    ...table(() => db.sessions),
    create: async ({ data }: Row) => { db.sessions.push({ revokedAt: null, createdAt: new Date(), lastSeenAt: null, deviceHash: null, userAgent: null, ipMasked: null, ipFull: null, ...data }); },
  },
  adminTwoFactor: {
    ...table(() => db.twoFactor),
    upsert: async ({ where, create, update }: Row) => { const row = db.twoFactor.find((item) => item.userId === where.userId); if (row) Object.assign(row, update); else db.twoFactor.push({ enrolledAt: null, lastUsedStep: null, failedAttempts: 0, lockedUntil: null, ...create }); },
  },
  adminRecoveryCode: { ...table(() => db.codes), createMany: async ({ data }: Row) => { db.codes.push(...data); return { count: data.length }; } },
  passwordResetToken: table(() => db.resets),
  deviceBlock: { findFirst: async () => null },
  auditLog: { create: async ({ data }: Row) => { db.audits.push(data); return { id: "audit" }; } },
  securityEvent: { create: async () => ({}) },
  store: { findUnique: async () => ({ vendorId: "seller-a", cityId: "c1" }) },
  vendorProfile: { findFirst: async () => ({ id: "seller-b" }) },
};
const fake: Row = new Proxy(models, {
  get(target, name: string) {
    if (name === "$transaction") return async (work: (tx: unknown) => Promise<unknown>) => work(fake);
    if (name === "$executeRaw") return async () => 0;
    if (name === "$queryRaw") return async (query: any, ...values: unknown[]) => {
      const text = Array.isArray(query) ? query.join("?") : String(query.sql);
      if (text.includes('"AuthRateLimit"')) return [{ attempts: 1 }];
      if (text.includes('btrim("email")')) return db.users.filter((user) => user.email === values[0]).map(({ id }) => ({ id }));
      if (text.includes("FOR UPDATE")) return [];
      touched.push("$queryRaw");
      throw new Error("unexpected query");
    };
    if (name in target || typeof name === "symbol" || name === "then") return target[name];
    return new Proxy({}, { get: (_model, method) => () => { touched.push(`${name}.${String(method)}`); throw new Error(`unexpected ${name}.${String(method)}`); } });
  },
});
/* eslint-enable @typescript-eslint/no-explicit-any */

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
beforeEach(() => { for (const rows of Object.values(db)) rows.length = 0; jar.clear(); touched.length = 0; });

const ALL = ADMIN_SECTION_KEYS.flatMap((key) => [key, `${key}:edit`]);
function person(id: string, level: "OWNER" | StaffLevel | null, sections: string[] = [], options: { twoFactor?: boolean; role?: string } = {}): Row {
  const user = { id, email: `${id}@example.test`, role: options.role ?? "ADMIN", isActive: true, passwordAuthEnabled: true, passwordHash: "x", emailVerifiedAt: new Date() };
  db.users.push(user);
  if (level) db.staff.push({ userId: id, level, sections, displayName: id, setupTokenHash: null, setupExpiresAt: null, setupUsedAt: null });
  if (options.twoFactor !== false && level) db.twoFactor.push({ userId: id, secretEncrypted: "x", enrolledAt: new Date(), lastUsedStep: null, failedAttempts: 0, lockedUntil: null });
  return user;
}
const signIn = async (user: Row) => { jar.clear(); jar.set("bagati_session", (await auth.createSession(user.id)).value); };
function request(path: string, method: string, body?: unknown) {
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  return new NextRequestClass(`http://localhost${path}`, { method, headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json", ...(cookie ? { cookie } : {}) }, ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }) });
}
type Handler = (request: unknown, context: unknown) => Promise<Response>;
async function handlerOf(path: string, method: string): Promise<Handler> {
  const route = await import(pathToFileURL(join(root, path)).href) as Record<string, Handler> & { default?: Record<string, Handler> };
  return route[method] ?? route.default![method];
}
/** Status of a call; a handler that got past the check and hit the stand-in database counts as "passed" (0). */
async function call(path: string, method: string, body?: unknown, params: Record<string, unknown> = {}): Promise<number> {
  const context = { params: Promise.resolve({ ...Object.fromEntries([...path.matchAll(/\[(?:\.\.\.)?(\w+)\]/g)].map((match) => [match[1], "x1"])), ...params }) };
  return (await handlerOf(path, method))(request(path.replace(/^app|\/route\.ts$/g, "").replace(/\[[^\]]+\]/g, "x1"), method, body), context).then((response) => response.status, () => 0);
}

// ------------------------------------------------------------------------------------------------- the approved table
/** "owner-or-ceo" (ADMIN-ORDER-DELETE-1): the OWNER, or a CEO with the orders "change" tick; MANAGER and HELPER never. */
type Rule = "public" | "own" | "owner" | "owner-or-ceo" | readonly [AdminSectionKey, SectionNeed] | readonly (readonly [AdminSectionKey, SectionNeed])[];
const many = (rule: Rule, ...keys: string[]) => Object.fromEntries(keys.map((key) => [key, rule]));
const RULES: Record<string, Rule> = {
  ...many("public", "POST login", "POST login/2fa", "POST setup", "POST 2fa/setup", "POST 2fa/activate"), // each has its own secret: password, code or link
  ...many("own", "POST sessions", "GET search"),
  ...many("owner",
    "POST 2fa/disable", "POST audit-log/export", "DELETE category-tree/[categoryId]", "POST email/drain", "GET email", "POST email", "POST email/test", "GET list-export/[list]",
    "POST pages/[slug]/restore", "PUT pages/[slug]", "POST payments/[paymentId]/check", "POST payments/[paymentId]/refunded", "GET products/export", "GET reports", "GET returns", "PATCH returns",
    "GET security/events", "POST security/incidents/[id]/notes", "GET security/incidents/[id]", "PATCH security/incidents/[id]", "GET security/incidents", "GET security/live", "PUT security/rules/[key]",
    "DELETE security/rules/[key]", "GET security/rules", "POST seller-api/keys/[keyId]/revoke", "POST seller-api/switch", "POST settings/[key]/reset", "POST settings/[key]/restore", "PUT settings/[key]",
    "GET site-settings", "PUT site-settings", "GET store-options", "POST stores/[storeId]/archive", "DELETE stores/[storeId]/assets", "POST stores/[storeId]/complimentary", "POST stores/[storeId]/epoint-id",
    "POST stores/[storeId]/plan-renew", "DELETE stores/[storeId]", "GET system", "POST users/[userId]/devices", "POST vendors", "POST staff", "PATCH staff/[userId]", "POST staff/[userId]",
    // ADMIN-STAFF-3: the owner's new-device alerts and "Tanıyıram".
    "GET staff-alerts", "POST staff-alerts"),
  ...many(["catalog", "change"], "POST category-tree", "PATCH category-tree/[categoryId]", "POST category-tree/[categoryId]/reorder", "POST category-tree/move-products"),
  ...many(["homepage", "look"], "GET homepage/banners", "GET homepage/featured", "GET promotions"),
  ...many(["homepage", "change"], "POST homepage/assets", "POST homepage/banners", "PATCH homepage/banners/[bannerId]", "DELETE homepage/banners/[bannerId]", "PUT homepage/featured", "POST promotions", "PATCH promotions", "DELETE promotions"),
  ...many(["support", "change"], "POST messages/reports/[reportId]"),
  ...many(["orders", "look"], "POST order-coordinates/[orderId]"),
  ...many(["orders", "change"], "PATCH store-orders/[storeOrderId]/shipment"),
  ...many("owner-or-ceo", "POST order-delete/[orderId]"),
  ...many(["products", "look"], "GET products/[productId]"),
  ...many(["products", "change"], "PATCH products/[productId]", "POST products/actions", "GET imports/stores", "POST stores/[storeId]/imports", "POST stores/[storeId]/products", "POST stores/[storeId]/publish-drafts"),
  ...many(["stores", "change"], "PATCH stores/[storeId]/activation", "POST stores/[storeId]/branding", "POST stores/[storeId]/review", "POST stores/[storeId]/submit"),
  ...many([["products", "change"], ["stores", "change"]], "POST stores/[storeId]/assets"),
  ...many(["applications", "change"], "POST seller-applications/[id]", "POST voen-verification"),
};
/** /api/admin/[...resource]: the answer depends on the resource. */
const RESOURCE_RULES: Record<string, Rule> = {
  ...many("owner", "POST commissions", "POST stores", "POST users", "POST anything", "PATCH commissions", "PATCH subscriptions", "PATCH anything", "DELETE categories", "DELETE reviews", "DELETE stores", "DELETE anything"),
  ...many(["catalog", "change"], "POST categories", "POST brands", "POST cities", "PATCH categories", "PATCH brands", "PATCH cities"),
  ...many(["orders", "change"], "PATCH orders"), ...many(["products", "change"], "PATCH products"), ...many(["stores", "change"], "PATCH stores"), ...many(["support", "change"], "PATCH support"),
  ...many([["customers", "change"], ["stores", "change"]], "PATCH users"),
};
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
/** A body that passes the first checks where the refusal depends on it. */
const BODY: Record<string, unknown> = { "POST products/actions": { action: "archive", ids: ["p1"] } };

async function allCalls(): Promise<{ name: string; rule: Rule | undefined; run: () => Promise<number> }[]> {
  const list: { name: string; rule: Rule | undefined; run: () => Promise<number> }[] = [];
  for (const path of files("app/api/admin", /^route\.ts$/)) {
    const short = path.replace(/^app\/api\/admin\/|\/route\.ts$/g, "");
    if (short === "[...resource]") {
      for (const key of Object.keys(RESOURCE_RULES)) { const [method, resource] = key.split(" "); list.push({ name: `${key} (catch-all)`, rule: RESOURCE_RULES[key], run: () => call(path, method, { id: "x1", isActive: false }, { resource: [resource] }) }); }
      continue;
    }
    const route = await import(pathToFileURL(join(root, path)).href) as Record<string, unknown> & { default?: Record<string, unknown> };
    for (const method of METHODS.filter((name) => typeof (route[name] ?? route.default?.[name]) === "function")) {
      const name = `${method} ${short}`;
      list.push({ name, rule: RULES[name], run: () => call(path, method, BODY[name]) });
    }
  }
  return list;
}
const alternatives = (rule: Rule) => (Array.isArray(rule) ? (Array.isArray(rule[0]) ? rule : [rule]) : []) as (readonly [AdminSectionKey, SectionNeed])[];

test("every admin route and method has a decided rule, and no rule is left without a route", async () => {
  const calls = await allCalls();
  assert.deepEqual(calls.filter((item) => item.rule === undefined).map((item) => item.name), [], "new admin route: decide who may use it and add it to RULES");
  const names = new Set(calls.map((item) => item.name));
  assert.deepEqual(Object.keys(RULES).filter((name) => !names.has(name)), []);
});

test("owner-only routes refuse CEO, Menecer and Köməkçi even with every tick, before any data is read", async () => {
  const calls = (await allCalls()).filter((item) => item.rule === "owner");
  assert.ok(calls.length >= 55, String(calls.length));
  const problems: string[] = [];
  for (const level of STAFF_LEVELS) {
    const user = person(level, level, ALL);
    for (const item of calls) {
      await signIn(user); touched.length = 0;
      const status = await item.run();
      if (status !== 403 || touched.length) problems.push(`${item.name} as ${level}: ${status} ${touched.join()}`);
    }
  }
  assert.deepEqual(problems, []);
});

test("tickable routes: closed without the tick, closed with 'Baxır' when they change something, open with the right tick", async () => {
  const calls = (await allCalls()).filter((item) => alternatives(item.rule!).length);
  assert.ok(calls.length >= 40, String(calls.length));
  const problems: string[] = [];
  const level: StaffLevel = "HELPER"; // the lowest level: only the ticks count
  for (const item of calls) {
    const options = alternatives(item.rule!), sections = options.map(([key]) => key as string);
    const attempt = async (ticks: string[]) => { for (const rows of Object.values(db)) rows.length = 0; await signIn(person("p", level, ticks)); return item.run(); };
    if (await attempt(ALL.filter((tick) => !sections.includes(tick.split(":")[0]))) !== 403) problems.push(`${item.name}: open with every OTHER tick`);
    if (await attempt([]) !== 403) problems.push(`${item.name}: open without ticks`);
    for (const [key, need] of options) {
      const look = await attempt([key]);
      if (need === "change" ? look !== 403 : look === 403) problems.push(`${item.name}: 'Baxır' gives ${look}`);
      if (await attempt([key, `${key}:edit`]) === 403) problems.push(`${item.name}: closed with 'Dəyişir'`);
    }
  }
  assert.deepEqual(problems, []);
});

test("without 2-step login, without a row, blocked or signed out: nothing opens, whatever the ticks say", async () => {
  const calls = (await allCalls()).filter((item) => item.rule !== "public");
  const problems: string[] = [];
  const cases: [string, () => Promise<void>][] = [
    ["no 2-step login", async () => signIn(person("a", "CEO", ALL, { twoFactor: false }))],
    ["no AdminStaff row", async () => signIn(person("b", null))],
    ["a customer with a row", async () => signIn(person("c", "CEO", ALL, { role: "CUSTOMER" }))],
    ["blocked after sign-in", async () => { const user = person("d", "CEO", ALL); await signIn(user); user.isActive = false; }],
    ["signed out", async () => undefined],
  ];
  for (const [name, start] of cases) {
    for (const rows of Object.values(db)) rows.length = 0;
    jar.clear(); await start(); touched.length = 0;
    for (const item of calls) if (await item.run() !== 403 || touched.length) problems.push(`${item.name}: ${name}`);
  }
  assert.deepEqual(problems, []);
});

test("ADMIN-ORDER-DELETE-1: order delete opens for the OWNER and a CEO with 'Sifarişlər · Dəyişir' only; others refused before any data is read", async () => {
  const calls = (await allCalls()).filter((item) => item.rule === "owner-or-ceo");
  assert.deepEqual(calls.map((item) => item.name), ["POST order-delete/[orderId]"]);
  const problems: string[] = [];
  const run = async (level: "OWNER" | StaffLevel, ticks: string[]) => { for (const rows of Object.values(db)) rows.length = 0; await signIn(person("p", level, ticks)); touched.length = 0; return calls[0].run(); };
  for (const level of ["MANAGER", "HELPER"] as const) {
    const status = await run(level, ALL);
    if (status !== 403 || touched.length) problems.push(`${level} with every tick: ${status} ${touched.join()}`);
  }
  for (const ticks of [[], ["orders"], ALL.filter((tick) => tick !== "orders:edit")]) {
    const status = await run("CEO", ticks);
    if (status !== 403 || touched.length) problems.push(`CEO ${ticks.join("+")}: ${status} ${touched.join()}`);
  }
  if (await run("CEO", ["orders", "orders:edit"]) === 403) problems.push("CEO with the tick: closed");
  if (await run("OWNER", []) === 403) problems.push("OWNER: closed");
  assert.deepEqual(problems, []);
});

test("a removed tick works on the next request", async () => {
  await signIn(person("p", "MANAGER", ["orders", "orders:edit"]));
  assert.ok(await auth.requireStaff("orders", "change"));
  db.staff[0].sections = ["orders"];
  assert.equal(await auth.requireStaff("orders", "change"), null);
  assert.ok(await auth.requireStaff("orders", "look"));
  db.staff[0].sections = [];
  assert.equal(await auth.requireStaff("orders", "look"), null);
});

// ------------------------------------------------------------------------------------------------- serious parts inside open routes
test("CEO with every tick: no free plan inside an approval, no change of a store's seller, no product delete", async () => {
  await signIn(person("ceo", "CEO", ALL));
  const review = "app/api/admin/stores/[storeId]/review/route.ts";
  assert.equal(await call(review, "POST", { action: "approve", complimentary: { tier: "BASIC", reason: "long enough reason" } }), 403);
  assert.notEqual(await call(review, "POST", { action: "approve" }), 403, "the approval itself is open");
  const resource = "app/api/admin/[...resource]/route.ts";
  assert.equal(await call(resource, "PATCH", { id: "s1", vendorId: "seller-b" }, { resource: ["stores"] }), 403);
  assert.notEqual(await call(resource, "PATCH", { id: "s1", name: "Yeni ad", vendorId: "seller-a" }, { resource: ["stores"] }), 403, "the same seller is no change");
  const actions = "app/api/admin/products/actions/route.ts";
  for (const body of [{ action: "delete", ids: ["p1"] }, { action: "DELETE", ids: ["p1"] }, { ids: ["p1"] }, []]) assert.equal(await call(actions, "POST", body), 403, JSON.stringify(body));
});

test("switching accounts off: a customer needs the customers tick, a seller the stores tick; admins are never a target", async () => {
  const resource = "app/api/admin/[...resource]/route.ts", params = { resource: ["users"] };
  const run = async (ticks: string[], id: string) => {
    for (const rows of Object.values(db)) rows.length = 0;
    person("owner", "OWNER"); person("other", "HELPER"); person("buyer", null, [], { role: "CUSTOMER" }); person("seller", null, [], { role: "VENDOR" });
    await signIn(person("p", "MANAGER", ticks));
    const status = await call(resource, "PATCH", { id, isActive: false }, params);
    return [status, db.users.find((user) => user.id === id)!.isActive];
  };
  assert.deepEqual(await run(["customers", "customers:edit"], "buyer"), [200, false]);
  assert.deepEqual(await run(["customers", "customers:edit"], "seller"), [404, true]);
  assert.deepEqual(await run(["stores", "stores:edit"], "seller"), [200, false]);
  assert.deepEqual(await run(["stores", "stores:edit"], "buyer"), [404, true]);
  for (const target of ["owner", "other"]) assert.deepEqual(await run(ALL, target), [404, true], target);
  assert.deepEqual(await run(ALL, "p"), [403, true], "not oneself");
});

test("search: staff find only groups of their ticks; other groups are not even read", async () => {
  const { adminGlobalSearch } = await import("../lib/admin-global-search");
  const asked: string[] = [];
  const spy = (name: string) => ({ findMany: async (args: { where: { role?: { in: string[] } } }) => { asked.push(name + (args.where.role ? `:${args.where.role.in.join("+")}` : "")); return []; } });
  const run = async (sections: string[]) => { asked.length = 0; await adminGlobalSearch({ store: spy("store"), product: spy("product"), order: spy("order"), user: spy("user") } as never, { ok: true, like: "abcdef", orderFragment: "abcdef" } as never, { level: "CEO", sections }); return [...asked].sort(); };
  assert.deepEqual(await run([]), []);
  assert.deepEqual(await run(["customers"]), ["user:CUSTOMER"]);
  assert.deepEqual(await run(["stores"]), ["store", "user:VENDOR"]);
  assert.deepEqual(await run(["orders", "products"]), ["order", "product"]);
});

// ------------------------------------------------------------------------------------------------- creating staff and the link
const STAFF = "app/api/admin/staff/route.ts", ONE = "app/api/admin/staff/[userId]/route.ts", SETUP = "app/api/admin/setup/route.ts";
const PASSWORD = "my-own-long-phrase";
const newStaff = { name: "Aysel", email: " Aysel@Example.test ", level: "MANAGER", sections: ["orders:edit", "products"] };
async function post(path: string, method: string, body: unknown, params: Record<string, unknown> = {}) {
  const response = await (await handlerOf(path, method))(request("/x", method, body), { params: Promise.resolve(params) });
  for (const cookie of response.headers.getSetCookie()) { const [pair] = cookie.split(";"), at = pair.indexOf("="); if (pair.slice(at + 1)) jar.set(pair.slice(0, at), pair.slice(at + 1)); else jar.delete(pair.slice(0, at)); }
  return { status: response.status, json: await response.json() as Row };
}
async function createOne(): Promise<{ id: string; token: string }> {
  await signIn(db.users.find((user) => user.id === "owner") ?? person("owner", "OWNER"));
  const { status, json } = await post(STAFF, "POST", newStaff);
  assert.equal(status, 201, JSON.stringify(json));
  assert.match(json.link, /^\/admin\/setup#token=[\w-]{43}$/, "only the path; the owner's browser adds the address");
  return { id: json.userId, token: json.link.split("#token=")[1] };
}

test("create: the account can not sign in yet, only the link's fingerprint is stored, the link ends after 24 hours", async () => {
  const { id, token } = await createOne();
  const user = userOf(id)!, staff = db.staff.find((row) => row.userId === id)!;
  assert.deepEqual([user.email, user.role, user.passwordAuthEnabled], ["aysel@example.test", "ADMIN", false]);
  assert.doesNotMatch(user.passwordHash, /^\$2/, "no password can match");
  assert.deepEqual([staff.level, staff.sections, staff.displayName, staff.createdById], ["MANAGER", ["orders", "orders:edit", "products"], "Aysel", "owner"]);
  assert.equal(staff.setupTokenHash, createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(db).includes(token), "the link itself is stored nowhere, also not in the audit log");
  const hours = (staff.setupExpiresAt.getTime() - Date.now()) / 3_600_000;
  assert.ok(hours > 23.9 && hours <= 24);
  assert.deepEqual(db.audits.at(-1)!.action, "STAFF_CREATED");
});

test("create is refused: e-mail in use, bad level or ticks, owner without 2-step login, missing server key", async () => {
  const owner = person("owner", "OWNER");
  person("buyer", null, [], { role: "CUSTOMER" });
  await signIn(owner);
  const attempt = async (over: Row) => { const { status, json } = await post(STAFF, "POST", { ...newStaff, ...over }); return [status, json.error]; };
  assert.deepEqual(await attempt({ email: "BUYER@example.test" }), [409, STAFF_TEXT.emailTaken]);
  assert.deepEqual(await attempt({ email: "owner@example.test" }), [409, STAFF_TEXT.emailTaken]);
  for (const over of [{ level: "OWNER" }, { level: "ADMIN" }, { level: "ceo" }, { level: undefined }, { sections: ["settings"] }, { sections: ["orders", "*"] }, { sections: "orders" }, { name: " " }, { email: "x" }]) assert.equal((await attempt(over))[0], 422, JSON.stringify(over));
  db.twoFactor.length = 0;
  assert.deepEqual(await attempt({}), [409, STAFF_TEXT.ownerTwoFactorFirst]);
  const key = process.env.BAGATI_ADMIN_2FA_KEY;
  delete process.env.BAGATI_ADMIN_2FA_KEY;
  try { assert.deepEqual(await attempt({}), [409, STAFF_TEXT.keyMissing]); } finally { process.env.BAGATI_ADMIN_2FA_KEY = key; }
  assert.equal(db.staff.length, 1, "nobody was created");
});

/** Password with the link, then the phone. Returns the TOTP secret of the new person. */
async function setUp(token: string, password = PASSWORD) {
  jar.clear();
  const first = await post(SETUP, "POST", { token, password });
  if (first.status !== 200) return first;
  const { totpAt, base32Decode } = await import("../lib/totp");
  const setup = await post("app/api/admin/2fa/setup/route.ts", "POST", {});
  const secret = base32Decode(setup.json.manualKey.replace(/\s/g, ""))!;
  return { ...await post("app/api/admin/2fa/activate/route.ts", "POST", { code: totpAt(secret, Date.now()) }), secret };
}

test("the whole way: link -> own password -> still closed -> phone -> in, with exactly the ticked rights", async () => {
  const { id, token } = await createOne();
  jar.clear();
  assert.deepEqual(await post(SETUP, "POST", { token, password: PASSWORD }), { status: 200, json: { next: "enroll" } });
  assert.equal(jar.has("bagati_session"), false, "no session after the password alone");
  assert.equal(await auth.adminAccount(), null);
  jar.clear();
  db.staff.find((row) => row.userId === id)!.setupUsedAt = null; // only for this test: take the same link once more from the start
  Object.assign(db.staff.find((row) => row.userId === id)!, { setupTokenHash: createHash("sha256").update(token).digest("hex") });
  const done = await setUp(token);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.recoveryCodes.length, 10);
  assert.equal((await auth.adminAccount())?.id, id);
  assert.ok(await auth.requireStaff("orders", "change") && await auth.requireStaff("products", "look"));
  assert.equal(await auth.requireStaff("products", "change"), null);
  assert.equal(await auth.requireRole("ADMIN"), null, "never the owner's rights");
  assert.ok(db.audits.some((row) => row.action === "STAFF_SETUP_DONE" && row.actorId === id));
});

test("a link works once; an expired, replaced, blocked, owner's or invented link gets the same refusal and changes nothing", async () => {
  const bad = { status: 400, json: { error: STAFF_TEXT.badLink } };
  const { id, token } = await createOne();
  assert.equal((await setUp(token)).status, 200);
  assert.deepEqual(await setUp(token, "somebody-elses-phrase"), bad, "used");

  const second = await post2(id, "link");
  assert.deepEqual(await setUp(token), bad, "the first link after a new one");
  const staff = db.staff.find((row) => row.userId === id)!;
  staff.setupExpiresAt = new Date(Date.now() - 1);
  assert.deepEqual(await setUp(second), bad, "expired");

  const third = await post2(id, "link");
  await post2(id, "block");
  assert.deepEqual(await setUp(third), bad, "blocked");
  await post2(id, "unblock");
  assert.deepEqual(await setUp(third), bad, "a block also ends the open link");
  assert.deepEqual(await setUp("A".repeat(43)), bad, "invented");
  assert.deepEqual(await setUp("short"), bad);

  const own = db.staff.find((row) => row.userId === "owner")!;
  Object.assign(own, { setupTokenHash: createHash("sha256").update("B".repeat(43)).digest("hex"), setupExpiresAt: new Date(Date.now() + 1000), setupUsedAt: null });
  assert.deepEqual(await setUp("B".repeat(43)), bad, "never the owner's account, even if a hash were there");
  assert.equal(userOf("owner")!.passwordHash, "x");
});
/** An owner action on one staff account; returns the new link's token for "link". */
async function post2(id: string, action: string): Promise<string> {
  await signIn(userOf("owner")!);
  const { status, json } = await post(ONE, "POST", { action }, { userId: id });
  assert.equal(status, 200, `${action}: ${JSON.stringify(json)}`);
  return json.link ? json.link.split("#token=")[1] : "";
}

test("two people with the same link at the same moment: only one wins", async () => {
  const { completeStaffSetup } = await import("../lib/admin-staff-manage");
  const { id, token } = await createOne();
  const results = [await completeStaffSetup(fake as never, { token, userId: id, passwordHash: "one" }), await completeStaffSetup(fake as never, { token, userId: id, passwordHash: "two" })];
  assert.deepEqual(results, [true, false]);
  assert.equal(userOf(id)!.passwordHash, "one");
});

test("a new link for an existing person ends the old password, phone, reset links and every session", async () => {
  const { id, token } = await createOne();
  await setUp(token);
  const oldSession = jar.get("bagati_session")!;
  db.resets.push({ userId: id });
  await post2(id, "link");
  assert.deepEqual([userOf(id)!.passwordAuthEnabled, db.twoFactor.some((row) => row.userId === id), db.codes.some((row) => row.userId === id), db.resets.length], [false, false, false, 0]);
  jar.clear(); jar.set("bagati_session", oldSession);
  assert.equal(await auth.adminAccount(), null);
});

test("block: out on the next click, no sign-in; the owner can unblock; every step is in the audit log", async () => {
  const { id, token } = await createOne();
  await setUp(token);
  const session = jar.get("bagati_session")!;
  await post2(id, "block");
  jar.clear(); jar.set("bagati_session", session);
  assert.equal(await auth.adminAccount(), null);
  const login = () => { jar.clear(); return post("app/api/admin/login/route.ts", "POST", { email: "aysel@example.test", password: PASSWORD }); };
  assert.equal((await login()).status, 401);
  await post2(id, "unblock");
  const again = await login();
  assert.deepEqual([again.status, again.json.next], [200, "code"], "and the phone is still asked");
  jar.clear(); jar.set("bagati_session", session);
  assert.equal(await auth.adminAccount(), null, "the old session stays closed");
  assert.deepEqual(db.audits.filter((row) => row.entityId === id && row.action.startsWith("STAFF_")).map((row) => row.action), ["STAFF_CREATED", "STAFF_SETUP_DONE", "STAFF_BLOCKED", "STAFF_UNBLOCKED"]);
});

test("2-step login is mandatory for staff without any server setting: the password alone only opens the set-up step", async () => {
  const { id, token } = await createOne();
  jar.clear();
  await post(SETUP, "POST", { token, password: PASSWORD }); // the person stops before connecting the phone
  jar.clear();
  const login = await post("app/api/admin/login/route.ts", "POST", { email: "aysel@example.test", password: PASSWORD });
  assert.deepEqual([login.status, login.json], [200, { next: "enroll" }]);
  assert.equal(jar.has("bagati_session"), false);
  assert.equal(db.sessions.filter((row) => row.userId === id).length, 0);
});

test("the owner is never a target: not by the owner, not by staff; staff can not manage anybody", async () => {
  // Its own owner id: the 30-per-minute cap of the staff routes counts per account across this file.
  person("victim", "HELPER", ["orders"]);
  const owner = person("owner2", "OWNER");
  await signIn(owner);
  const before = JSON.stringify([userOf("owner2"), db.staff.find((row) => row.userId === "owner2")]);
  for (const action of ["link", "block", "unblock"]) assert.equal((await post(ONE, "POST", { action }, { userId: "owner2" })).status, 404, action);
  assert.equal((await post(ONE, "PATCH", { name: "Yeni", level: "HELPER", sections: [] }, { userId: "owner2" })).status, 404);
  assert.equal((await post(ONE, "PATCH", { name: "Yeni", level: "OWNER", sections: [] }, { userId: "victim" })).status, 422, "nobody becomes the owner");
  for (const level of STAFF_LEVELS) {
    await signIn(person(`boss-${level}`, level, ALL));
    for (const userId of ["owner2", "victim", `boss-${level}`]) {
      assert.equal((await post(ONE, "PATCH", { name: "Yeni", level: "CEO", sections: ALL }, { userId })).status, 403);
      for (const action of ["link", "block", "unblock"]) assert.equal((await post(ONE, "POST", { action }, { userId })).status, 403);
    }
    assert.equal((await post(STAFF, "POST", newStaff)).status, 403);
  }
  assert.equal(JSON.stringify([userOf("owner2"), db.staff.find((row) => row.userId === "owner2")]), before);
  assert.equal(db.staff.find((row) => row.userId === "victim")!.level, "HELPER");
});

// ------------------------------------------------------------------------------------------------- rules, menu, pages
test("ticks: 'Dəyişir' brings 'Baxır'; unknown values refuse the whole list; the approved defaults", () => {
  assert.deepEqual(parseStaffSections(["orders:edit"]), ["orders", "orders:edit"]);
  assert.deepEqual(parseStaffSections(["support", "orders", "orders"]), ["orders", "support"]);
  for (const bad of [null, "orders", ["payments"], ["orders:delete"], [1], Array(40).fill("orders")]) assert.equal(parseStaffSections(bad), null);
  const look = (level: StaffLevel) => ADMIN_SECTION_KEYS.map((key) => DEFAULT_STAFF_SECTIONS[level].includes(`${key}:edit`) ? "D" : DEFAULT_STAFF_SECTIONS[level].includes(key) ? "B" : "-").join("");
  assert.deepEqual(STAFF_LEVELS.map(look), ["DDDDDDDD", "DBDBDDD-", "BBB-B-D-"], "orders, customers, products, catalog, stores, applications, support, homepage");
  assert.equal(mayUseSection({ level: "ADMIN" as never, sections: ALL }, "orders", "look"), false, "an unknown level has no right");
  assert.equal(mayUseSection({ level: "CEO", sections: ALL }, "settings" as never, "look"), false);
});

test("the menu shows staff only their pages; every other item is the owner's", async () => {
  const { ADMIN_NAV_GROUPS } = await import("../lib/admin-nav");
  const hrefs = ADMIN_NAV_GROUPS.flatMap((group) => group.items.map(([href]) => href as string));
  for (const href of Object.keys(ADMIN_MENU_SECTION)) assert.ok(hrefs.includes(href), href);
  const ceo = hrefs.filter((href) => mayOpenMenuItem({ level: "CEO", sections: ALL }, href));
  assert.deepEqual(hrefs.filter((href) => !ceo.includes(href)).sort(), [
    "/admin/audit-log", "/admin/commissions", "/admin/email", "/admin/notifications", "/admin/pages", "/admin/payments", "/admin/reports", "/admin/returns",
    "/admin/security-center", "/admin/seller-api", "/admin/settings", "/admin/staff", "/admin/subscriptions", "/admin/system",
  ]);
  assert.deepEqual(hrefs.filter((href) => mayOpenMenuItem({ level: "HELPER", sections: [] }, href)), ["/admin", "/admin/security", "/admin/security/sessions"]);
  assert.deepEqual(hrefs.filter((href) => mayOpenMenuItem(undefined, href)), hrefs);
});

test("section pages: the same rule as the menu; a section without a tick is owner-only", () => {
  const index = read("app/admin/_sections/index.ts");
  const entries = [...index.matchAll(/render: render(\w+)(?:, staff: \["(\w+)", "(\w+)"\])? \}/g)].map((match) => [match[1], match[2] ? `${match[2]} ${match[3]}` : "owner"]);
  assert.deepEqual(entries.filter(([, rule]) => rule === "owner").map(([name]) => name).sort(), ["Commissions", "Notifications", "PageEditor", "Pages", "Payments", "Refunds", "Reports", "Returns", "SellerApi", "Settings", "StoresNew", "Subscriptions", "VendorsNew"]);
  for (const [href, rule] of Object.entries(ADMIN_MENU_SECTION)) {
    const route = href.replace("/admin/", ""), line = index.split("\n").find((item) => item.includes(`route==="${route}"`));
    if (line) assert.match(line, new RegExp(`staff: \\["${rule.section}", "${rule.need}"\\]`), href);
    else assert.match(read(`app${href}/page.tsx`), new RegExp(`await requireStaff\\("${rule.section}", "${rule.need}"\\)`), href);
  }
  for (const path of files("app/admin", /^page\.tsx$/).filter((item) => !/admin\/(login|setup)\/page/.test(item))) {
    assert.match(read(path), /await (requireRole\("ADMIN"\)|requireStaff\(|adminAccount\(\))/, path);
  }
});

test("staff never get an admin's e-mail or the money parts of a store page", () => {
  assert.equal(adminNameFor({ level: "CEO", sections: ALL }, "owner@example.test"), "Admin");
  assert.equal(adminNameFor({ level: "OWNER", sections: [] }, "owner@example.test"), "owner@example.test");
  assert.equal(adminNameFor({ level: "CEO", sections: ALL }, null), null);
  const store = read("app/admin/_sections/store-detail-staff.tsx").replace(/\/\*[\s\S]*?\*\//, "");
  assert.doesNotMatch(store, /epoint|complimentary|subscription|commission|auditLog|managedByAdmin|managementReason|aggregate|plan\b/i);
  assert.match(read("app/admin/_sections/store-detail.tsx"), /export async function renderStoreDetail\(ctx: SectionContext\) \{\n[^\n]*\n  if \(!ctx\.owner\) return renderStoreDetailForStaff\(ctx\);\n/, "before anything is read");
  // Admin e-mails on pages staff can open always go through adminNameFor.
  for (const [path, field] of [["app/admin/seller-applications/[id]/page.tsx", "reviewedBy"], ["app/admin/messages/reports/[reportId]/page.tsx", "reviewedBy"]]) {
    for (const use of read(path).match(new RegExp(`.{0,40}${field}\\??\\.email`, "g")) ?? []) assert.match(use, /adminNameFor\(admin\.access, /, path);
  }
  assert.match(read("app/admin/seller-applications/[id]/page.tsx"), /\(email\) => adminNameFor\(admin\.access, email\)\)/);
  const dashboard = read("app/admin/page.tsx");
  assert.ok(dashboard.indexOf("return <AdminStaffStart") > 0 && dashboard.indexOf("return <AdminStaffStart") < dashboard.indexOf("Promise.all(["), "staff never reach the owner's dashboard reads");
});

test("the approved texts, T11 exactly as the owner wrote it", () => {
  assert.equal(STAFF_TEXT.levelHint.CEO, "Ən etibarlı adamınız. Pul və təhlükəsizlikdən başqa bütün bölmələrdə işləyir.");
  assert.equal(STAFF_TEXT.closedNote, "Pul, ödəniş, komissiya, parametrlər, təhlükəsizlik və silmə heç bir işçiyə açılmır.");
  assert.equal(STAFF_TEXT.linkReady, "Keçid hazırdır. Kopyalayın və işçiyə göndərin. 24 saat işləyir, bir dəfə istifadə olunur.");
});

test("the level migration renames ADMIN to CEO, adds MANAGER and touches nothing else", () => {
  const sql = read("prisma/migrations/20261218120000_admin_staff_levels/migration.sql").replace(/--.*$/gm, "").trim();
  assert.match(sql, /ALTER TYPE "AdminLevel" RENAME VALUE 'ADMIN' TO 'CEO';/);
  assert.match(sql, /ALTER TYPE "AdminLevel" ADD VALUE IF NOT EXISTS 'MANAGER' BEFORE 'HELPER';$/);
  assert.doesNotMatch(sql, /\b(UPDATE|INSERT|DELETE|DROP|CREATE|TABLE)\b/);
  assert.match(read("prisma/schema.prisma"), /enum AdminLevel \{\n  OWNER\n  CEO\n  MANAGER\n  HELPER\n\}/);
});
