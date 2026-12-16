/**
 * SPEED-AND-HARDEN-1: password checks beside the main thread, limits per internet address (an IPv6 home counts once, shared
 * mobile addresses are not locked by a few mistakes, the admin login keeps its own protection), the waiting-orders limit, the
 * cart limit, /deals and the clean-up of old login rows. Unit tests only: an in-memory stand-in replaces the database; the
 * routes, limits and password code are the real ones. Everything that reaches lib/prisma is imported after the stand-in is set.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { before, beforeEach } from "node:test";
import type { Worker } from "node:worker_threads";
import bcryptjs from "bcryptjs";
import bcrypt, { isPasswordQueueFull, MAX_WAITING, priorityBcrypt } from "../lib/password-hash";
import { CART_FULL_TEXT, CART_MAX_LINES } from "../lib/cart-line-limit";
import { DEALS_PRODUCT_LIMIT } from "../lib/deals-campaigns";
import { canonicalHeaderIp, rateLimitAddress } from "../lib/trusted-proxy";
import { WAITING_ORDERS_CODE, WAITING_ORDERS_LIMIT, WAITING_ORDERS_TEXT, waitingOrdersWhere } from "../lib/waiting-orders";

process.env.SESSION_SECRET ??= "speed-harden-1-unit-test-secret-0123456789abcdef";
process.env.BAGATI_TRUST_CLOUDFLARE_IP = "true";
process.env.APP_BASE_URL = "http://localhost:3000";
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");

// ---- Passwords beside the main thread ----------------------------------------------------------------------------------

type Pool = { lanes: Array<{ worker: Worker | null; job: unknown }>; waiting: unknown[]; failures: number };
const pool = () => (globalThis as unknown as { __bagatiPasswordPool: Pool }).__bagatiPasswordPool;
const PASS = "right-password-1", weak = bcryptjs.hashSync(PASS, 4);

test("same answers as bcryptjs, worked out in a worker thread; hashes of both kinds fit each other", async () => {
  assert.deepEqual(await Promise.all([bcrypt.compare(PASS, weak), bcrypt.compare("wrong", weak), priorityBcrypt.compare(PASS, weak), bcrypt.compare(PASS, "not-a-hash")]), [true, false, true, false]);
  const hash = await bcrypt.hash(PASS, 5);
  assert.equal(bcryptjs.getRounds(hash), 5);
  assert.ok(await bcryptjs.compare(PASS, hash));
  assert.ok(pool().lanes.some((lane) => lane.worker), "a worker did it, not the main thread");
  assert.equal(pool().failures, 0);
});

test("a flood is refused at once, people already known go first and are never refused, nothing is lost", async () => {
  const lanes = pool().lanes.length, done: string[] = [];
  const flood = Array.from({ length: lanes + MAX_WAITING }, (_, index) => bcrypt.compare("wrong", weak).then((value) => { assert.equal(value, false); done.push(`public ${index}`); }));
  await assert.rejects(bcrypt.compare(PASS, weak), (error) => isPasswordQueueFull(error));
  const admin = priorityBcrypt.compare(PASS, weak).then((value) => { assert.equal(value, true); done.push("admin"); });
  await Promise.all([...flood, admin]);
  assert.ok(done.indexOf("admin") <= lanes * 2, `the admin waited for ${done.indexOf("admin")} others`);
  assert.equal(done.length, lanes + MAX_WAITING + 1);
  assert.deepEqual([pool().waiting.length, pool().lanes.every((lane) => !lane.job)], [0, true]);
});

test("a worker that dies in the middle: the check is done on the main thread, and the next one works again", async () => {
  const running = bcrypt.compare(PASS, bcryptjs.hashSync(PASS, 10)), lane = pool().lanes.find((item) => item.job && item.worker)!;
  await lane.worker!.terminate();
  assert.equal(await running, true);
  assert.equal(await bcrypt.compare("wrong", weak), false);
  assert.equal(pool().failures, 0, "a later success clears the count");
});

test("no password code is left on the main thread of a route, and only public forms can be refused", () => {
  const refusable = ["app/api/auth/login/route.ts", "app/api/auth/vendor-login/route.ts", "app/api/auth/register/route.ts"];
  const first = ["app/api/admin/login/route.ts", "app/api/admin/vendors/route.ts", "app/api/auth/google/link/route.ts", "app/api/auth/reset-password/route.ts", "app/api/account/security/password/route.ts", "app/api/vendor/[storeId]/api-keys/route.ts", "lib/google-customer-account.ts", "lib/admin-2fa.ts", "lib/login-timing.ts"];
  for (const path of [...refusable, ...first]) assert.doesNotMatch(read(path), /"bcryptjs"/, path);
  for (const path of refusable) assert.match(read(path), /import bcrypt from "@\/lib\/password-hash";[\s\S]*answerWhenPasswordQueueIsFull\(/, path);
  for (const path of first.slice(0, 7)) assert.match(read(path), /import \{ priorityBcrypt as bcrypt \} from "@\/lib\/password-hash";/, path);
  assert.match(read("lib/password-hash.ts"), /new Worker\(WORKER_SOURCE, \{ eval: true, env: \{\}, execArgv: \[\] \}\)/, "the worker gets no secrets of the server");
});

// ---- One address -------------------------------------------------------------------------------------------------------

test("an IPv6 home (/64) counts as one, IPv4 as itself", () => {
  const of = (ip: string) => rateLimitAddress(canonicalHeaderIp(ip)!);
  assert.equal(of("2001:db8:1:1::1"), of("2001:0db8:0001:0001:ffff:1:2:3"));
  assert.notEqual(of("2001:db8:1:1::1"), of("2001:db8:1:2::1"));
  assert.deepEqual([of("2001:db8:1:1::1"), of("2001:db8::7"), of("::1"), of("fe80::"), of("2001:db8:1:2:3:4:5:6")], ["2001:db8:1:1::/64", "2001:db8:0:0::/64", "0:0:0:0::/64", "fe80:0:0:0::/64", "2001:db8:1:2::/64"]);
  assert.deepEqual([of("203.0.113.5"), of("::ffff:203.0.113.5")], ["203.0.113.5", "203.0.113.5"]);
});

// ---- The routes on an in-memory rate table -------------------------------------------------------------------------------

type User = { id: string; email: string; passwordHash: string; role: string; isActive: boolean; passwordAuthEnabled: boolean; emailVerifiedAt: Date | null };
const state = { users: [] as User[], limits: new Map<string, number>(), created: 0 };
const sqlOf = (query: unknown) => (Array.isArray(query) ? query.join("?") : (query as { sql: string }).sql), valuesOf = (query: unknown) => (query as { values?: unknown[] }).values ?? [];
const fake: Record<string, unknown> = {
  user: {
    findUnique: async ({ where }: { where: { id: string } }) => { const user = state.users.find((row) => row.id === where.id); return user ? { ...user, customerProfile: null, vendorProfile: null, adminTwoFactor: null } : null; },
    findFirst: async () => null,
    create: async ({ data }: { data: { email: string } }) => { state.created += 1; return { id: `new-${state.created}`, ...data }; },
  },
  vendorProfile: { findUnique: async () => ({ id: "vp" }) },
  authSession: { create: async () => ({}), findUnique: async () => null, updateMany: async () => ({ count: 0 }) },
  deviceBlock: { findFirst: async () => null },
  legalAcceptance: { findUnique: async () => ({ id: "acceptance" }), createMany: async () => ({ count: 1 }) },
  auditLog: { create: async () => ({}) },
  securityEvent: { create: async () => ({}), findFirst: async () => null },
  $executeRaw: async (query: unknown) => {
    const sql = sqlOf(query), key = String(valuesOf(query)[0]);
    if (sql.includes("GREATEST")) state.limits.set(key, Math.max(0, (state.limits.get(key) ?? 0) - 1));
    else if (sql.includes('DELETE FROM "AuthRateLimit" WHERE "keyHash"')) state.limits.delete(key);
    return 0;
  },
  $queryRaw: async (query: unknown, ...values: unknown[]) => {
    if (sqlOf(query).includes('"AuthRateLimit"')) { const key = String(valuesOf(query)[0]); state.limits.set(key, (state.limits.get(key) ?? 0) + 1); return [{ attempts: state.limits.get(key) }]; }
    return state.users.filter((user) => user.email === String(values[0]).trim().toLowerCase()).map(({ id }) => ({ id }));
  },
  $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(fake),
};
type Route = (request: never) => Promise<Response>;
let login: Route, vendorLogin: Route, register: Route, forgot: Route, limits: typeof import("../lib/auth-rate-limit"), addressLimits: typeof import("../lib/login-address-limit"), NextRequestClass: typeof import("next/server").NextRequest;
before(async () => {
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  const nextHeaders = (await import("node:module")).createRequire(__filename)("next/headers") as { cookies: unknown; headers: unknown };
  nextHeaders.cookies = async () => ({ get: () => undefined });
  nextHeaders.headers = async () => new Headers({ host: "localhost" });
  assert.equal((await import("../lib/prisma")).prisma as unknown, fake, "no real database client");
  ({ NextRequest: NextRequestClass } = await import("next/server"));
  login = (await import("../app/api/auth/login/route")).POST as never;
  vendorLogin = (await import("../app/api/auth/vendor-login/route")).POST as never;
  register = (await import("../app/api/auth/register/route")).POST as never;
  forgot = (await import("../app/api/auth/forgot-password/route")).POST as never;
  limits = await import("../lib/auth-rate-limit");
  addressLimits = await import("../lib/login-address-limit");
});
beforeEach(() => { state.users = []; state.limits = new Map(); state.created = 0; });
const post = async (route: Route, body: unknown, ip?: string) => {
  const response = await route(new NextRequestClass("http://localhost/api/auth/x", { method: "POST", headers: { "content-type": "application/json", ...(ip ? { "cf-connecting-ip": ip } : {}) }, body: JSON.stringify(body) }) as never);
  return { status: response.status, json: await response.json() as { error?: string } };
};
const person = (email: string, role = "CUSTOMER") => { state.users.push({ id: `id-${email}`, email, passwordHash: weak, role, isActive: true, passwordAuthEnabled: true, emailVerifiedAt: new Date() }); return email; };
const MOBILE = "203.0.113.7", addressKey = (ip: string) => limits.authRateLimitKey("login", `ip:${ip}`);

test("shared mobile address: somebody's wrong passwords do not lock other people out; a right password does not count", async () => {
  const forgetful = person("forgetful@x.test"), other = person("other@x.test"), seller = person("seller@x.test", "VENDOR");
  for (let i = 0; i < 9; i++) assert.equal((await post(login, { email: forgetful, password: "wrong" }, MOBILE)).status, 401);
  assert.equal(state.limits.get(addressKey(MOBILE)), 9, "only the mistakes are counted");
  for (let i = 0; i < 3; i++) assert.equal((await post(login, { email: other, password: PASS }, MOBILE)).status, 200, "another person on the same address");
  assert.equal((await post(vendorLogin, { email: seller, password: PASS }, MOBILE)).status, 200);
  assert.equal(state.limits.get(addressKey(MOBILE)), 9);
  assert.equal((await post(login, { email: forgetful, password: PASS }, MOBILE)).status, 200, "the 10th try with the right password still works");
  // The forgetful person's own limit (10 in 15 minutes) is theirs alone, as before.
  for (let i = 0; i < 10; i++) await post(login, { email: forgetful, password: "wrong" }, MOBILE);
  assert.equal((await post(login, { email: forgetful, password: PASS }, MOBILE)).status, 429);
  assert.equal((await post(login, { email: other, password: PASS }, MOBILE)).status, 200);
});

test("200 wrong logins from one address stop that address only, before any e-mail's own limit is touched", async () => {
  const { limit, windowMs } = addressLimits.LOGIN_ADDRESS_RATE_LIMIT;
  assert.deepEqual([limit, windowMs], [200, 900_000]);
  const email = person("b@x.test");
  state.limits.set(addressKey(MOBILE), limit);
  const refused = await post(login, { email, password: PASS }, MOBILE);
  assert.deepEqual([refused.status, refused.json.error], [429, "Çox sayda giriş cəhdi edildi. Bir müddət sonra yenidən yoxlayın."]);
  assert.equal(state.limits.get(limits.loginRateLimitKey("customer", email)), undefined);
  assert.equal((await post(login, { email, password: PASS }, "198.51.100.1")).status, 200);
});

test("admin login: its own stricter address limit and account limit, never the shared one; its password check goes first", () => {
  const route = read("app/api/admin/login/route.ts");
  assert.match(route, /const ipBucket = adminLoginIpBucket\(request\.headers\);/);
  assert.ok(route.indexOf("consumeAuthRateLimit(ipBucket.key") < route.indexOf('loginRateLimitKey("admin", email)'));
  assert.doesNotMatch(route, /checkLoginAddress|answerWhenPasswordQueueIsFull/);
  assert.match(route, /equalizeAdminLoginTiming as equalizeLoginTiming/);
  assert.match(read("lib/admin-login-rate-limit.ts"), /ADMIN_LOGIN_IP_RATE_LIMIT = \{ limit: 20, windowMs: FIFTEEN_MINUTES \}/);
  assert.notEqual(limits.authRateLimitKey("admin-login", `ip:${MOBILE}`), addressKey(MOBILE), "wrong customer logins never use up the admin's tries");
});

test("sign-up: 30 an hour for one IPv6 home, also with another address each time; a missing address shares one wide limit", async () => {
  const form = (n: number) => ({ email: `p${n}@x.test`, password: "long-enough-phrase", acceptTerms: true }), key = limits.authRateLimitKey("registration", "ip:2001:db8:1:1::1");
  state.limits.set(key, 29);
  assert.equal((await post(register, form(1), "2001:db8:1:1::abcd")).status, 201);
  assert.equal((await post(register, form(2), "2001:db8:1:1:9:9:9:9")).status, 429);
  assert.equal((await post(register, form(3), "2001:db8:1:2::1")).status, 201, "another home");
  state.limits.set(limits.authRateLimitKey("registration", limits.UNKNOWN_ADDRESS), limits.REGISTRATION_UNKNOWN_ADDRESS_RATE_LIMIT.limit);
  assert.equal((await post(register, form(4))).status, 429);
  assert.equal((await post(register, form(5), MOBILE)).status, 201, "people with a known address are not touched by it");
});

test("forgot password: 60 an hour per address, the same answer for known and unknown e-mails, the e-mail's own limit untouched", async () => {
  state.limits.set(limits.authRateLimitKey("password-reset", `ip:${MOBILE}`), 59);
  assert.equal((await post(forgot, { email: "nobody@x.test" }, MOBILE)).status, 202);
  const refused = await post(forgot, { email: "victim@x.test" }, MOBILE);
  assert.deepEqual([refused.status, refused.json.error], [429, "Çox sayda cəhd edildi. Bir müddət sonra yenidən yoxlayın."]);
  assert.equal(state.limits.get(limits.authRateLimitKey("password-reset", "victim@x.test")), undefined);
  assert.equal((await post(forgot, { email: "victim@x.test" }, "198.51.100.2")).status, 202);
});

test("existing IPv4 and e-mail counters keep their keys after the update", () => {
  const old = (scope: string, identity: string) => createHmac("sha256", process.env.SESSION_SECRET!).update(`BAGATI_AUTH_RATE_LIMIT_V1:${scope}:${identity}`).digest("hex");
  assert.equal(limits.authRateLimitKey("registration", `ip:${MOBILE}`), old("registration", `ip:${MOBILE}`));
  assert.equal(limits.authRateLimitKey("login", " A@X.test "), old("login", "a@x.test"));
});

// ---- Waiting orders and the cart ---------------------------------------------------------------------------------------

type Order = { status: string; payments: string[]; storeOrders: string[] };
/** The small part of Prisma's `where` that waitingOrdersWhere uses. */
const counts = (order: Order) => {
  const where = waitingOrdersWhere("me"), list = (values: readonly string[], value: string) => values.includes(value);
  return list(where.status.in, order.status) && !order.payments.some((status) => list(where.payments.none.status.in, status))
    && order.storeOrders.some((status) => list(where.storeOrders.some.status.in, status)) && !order.storeOrders.some((status) => !list(where.storeOrders.none.status.notIn, status));
};

test("waiting orders: the owner's text and number; only what really waits counts, one checkout once", () => {
  assert.equal(WAITING_ORDERS_LIMIT, 10);
  assert.equal(WAITING_ORDERS_TEXT, "Sifarişlərinizdən 10-u hələ gözləyir. Mağaza qəbul etdikdən və ya ödəniş olduqdan sonra yenidən sifariş verə bilərsiniz.");
  const order = (storeOrders: string[], payments = storeOrders.map(() => "PENDING"), status = "PENDING"): Order => ({ status, payments, storeOrders });
  assert.equal(counts(order(["NEW"])), true);
  assert.equal(counts(order(["NEW", "NEW", "NEW"])), true, "three stores in one checkout: one Order row");
  assert.equal(counts(order(["NEW", "CANCELLED"], ["PENDING", "FAILED"])), true, "the other half still waits");
  assert.equal(counts(order(["NEW"], ["PAID"])), false, "paid");
  assert.equal(counts(order(["NEW", "NEW"], ["PAID", "PENDING"])), false, "partly paid: not an empty order");
  assert.equal(counts(order(["CONFIRMED"], ["PENDING"], "CONFIRMED")), false, "accepted");
  assert.equal(counts(order(["CONFIRMED", "NEW"], ["PENDING", "PENDING"], "CONFIRMED")), false, "one store accepted");
  for (const [done, status] of [["CANCELLED", "CANCELLED"], ["DELIVERED", "DELIVERED"], ["RETURNED", "RETURNED"]]) assert.equal(counts(order([done], ["FAILED"], status)), false, done);
  assert.equal(waitingOrdersWhere("me").userId, "me");
});

test("auto-cancel frees the count: it cancels through the same transition, which writes the order's own status", () => {
  assert.match(read("lib/order-expiry.ts"), /await cancelStoreOrderLocked\(tx, \{[^\n]*source: "UNPAID_EXPIRY" \}\);/);
  assert.match(read("lib/order-fulfillment.ts"), /applyStoreOrderTransition\(tx, \{ \.\.\.input, targetStatus: "CANCELLED" \}\)/);
  assert.match(read("lib/order-fulfillment.ts"), /await tx\.order\.update\(\{ where: \{ id: storeOrder\.orderId \}, data: \{ status: aggregateParentOrderStatus\(/);
});

test("order route: counted under the buyer's cart lock, before any product or stock is locked; refused with the owner's text", () => {
  const route = read("app/api/orders/route.ts"), at = (text: string) => { const index = route.indexOf(text); assert.ok(index > 0, text); return index; };
  assert.ok(at(`FROM "Cart" WHERE "userId" = $1 FOR UPDATE'`) < at("tx.order.count({where:waitingOrdersWhere(user.id)})") && at("tx.order.count({where:waitingOrdersWhere(user.id)})") < at("await lockCartProducts(tx,cartRows)"));
  assert.ok(route.includes("[WAITING_ORDERS_CODE]:WAITING_ORDERS_TEXT,") && WAITING_ORDERS_CODE === "WAITING_ORDERS_LIMIT");
});

test("cart: at most 50 different products, more pieces of one already there still work; the owner's text", () => {
  assert.deepEqual([CART_MAX_LINES, CART_FULL_TEXT], [50, "Səbətdə ən çox 50 fərqli məhsul ola bilər."]);
  const route = read("app/api/cart/items/route.ts");
  assert.ok(route.includes('if (!existing && await tx.cartItem.count({ where: { cartId: cart.id } }) >= CART_MAX_LINES) throw new Error("CART_FULL");') && route.includes("{ CART_FULL: CART_FULL_TEXT,"));
});

// ---- /deals and old login rows -----------------------------------------------------------------------------------------

test("/deals: the 48 newest single products; campaigns as before", () => {
  assert.equal(DEALS_PRODUCT_LIMIT, 48);
  const page = read("app/(customer)/deals/page.tsx");
  assert.ok(page.includes("deals.filter(product => !promotedIds.has(product.id)).slice(0, DEALS_PRODUCT_LIMIT)") && page.includes('orderBy: { updatedAt: "desc" }, take: 100,') && page.includes("campaignId ? null : DEALS_CAMPAIGN_PRODUCT_LIMIT"));
});

test("old login rows: only those that ended over 90 days ago, in batches, inside the locked maintenance run", async () => {
  const jobs = await import("../lib/security-monitoring/jobs"), calls: Array<{ sql: string; values: unknown[] }> = [];
  await jobs.deleteOldSessions({ $executeRaw: async (query: TemplateStringsArray, ...values: unknown[]) => { calls.push({ sql: query.join("?"), values }); return 0; } } as never, new Date("2026-12-16T00:00:00Z"));
  assert.match(calls[0].sql.replace(/\s+/g, " "), /^ DELETE FROM "AuthSession" WHERE "id" IN \(SELECT "id" FROM "AuthSession" WHERE "expiresAt" < \? ORDER BY "expiresAt" LIMIT \?\)$/);
  assert.equal(jobs.OLD_SESSION_DAYS, 90);
  assert.equal(calls[0].values[1], 5_000);
  assert.ok(JSON.stringify(calls[0].values[0]).includes("2026-09-17"), JSON.stringify(calls[0].values[0]));
  assert.match(read("lib/security-monitoring/jobs.ts"), /await maskOldAdminLoginIps\(tx, now\);\n    await deleteOldSessions\(tx, now\);\n    return true;/);
});
