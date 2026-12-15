/**
 * SIGNUP-SIMPLE-1 hard rules: a customer registers with e-mail + password, gets no code and is signed in at once; seller
 * and admin rules, rate limits and existing accounts stay as they were. Unit tests only: an in-memory stand-in replaces
 * the database and the cookie store; the routes, session code, hashing and limits are the real ones. Everything that
 * reaches lib/prisma is imported dynamically, after the stand-in is set.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test, { before, beforeEach } from "node:test";
import bcrypt from "bcryptjs";
import { SIGNUP_SIMPLE_TEXT } from "../lib/signup-simple-text";
import { LEGAL_VERSIONS } from "../lib/legal-versions";

process.env.SESSION_SECRET ??= "signup-simple-1-unit-test-secret-0123456789abcdef";
process.env.BAGATI_TRUST_CLOUDFLARE_IP = "true";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");

type Role = "CUSTOMER" | "VENDOR" | "ADMIN";
type Row = { id: string; email: string; passwordHash: string; role: Role; isActive: boolean; passwordAuthEnabled: boolean; emailVerifiedAt: Date | null };
type Session = { id: string; userId: string; expiresAt: Date; revokedAt: Date | null; createdAt: Date; lastSeenAt: Date | null; deviceHash: string | null; userAgent: string | null; ipMasked: string | null; ipFull: string | null };
const state = { users: [] as Row[], sessions: [] as Session[], acceptances: [] as Record<string, unknown>[], outbox: 0, codes: 0, limits: new Map<string, number>(), created: [] as Record<string, unknown>[], raceOnCreate: false, failSession: false };
const cookieJar = new Map<string, string>();

const sqlText = (query: unknown) => Array.isArray(query) ? query.join("?") : (query as { sql: string }).sql;
const fake = {
  user: {
    create: async ({ data }: { data: Record<string, unknown> & { email: string } }) => {
      if (state.raceOnCreate || state.users.some((user) => user.email.toLowerCase() === data.email)) throw Object.assign(new Error("unique"), { code: "P2002", meta: { target: ["email"] } });
      state.created.push(data);
      const user = { id: `u${state.users.length + 1}`, isActive: true, passwordAuthEnabled: true, ...data } as unknown as Row;
      state.users.push(user);
      return user;
    },
    findUnique: async ({ where }: { where: { id: string; isActive?: boolean } }) => {
      const user = state.users.find((row) => row.id === where.id && (where.isActive === undefined || row.isActive === where.isActive));
      return user ? { ...user, customerProfile: null, vendorProfile: null, adminTwoFactor: null } : null;
    },
  },
  authSession: {
    create: async ({ data }: { data: Partial<Session> & { id: string; userId: string; expiresAt: Date } }) => {
      if (state.failSession) throw new Error("db down");
      state.sessions.push({ revokedAt: null, createdAt: new Date(), lastSeenAt: null, deviceHash: null, userAgent: null, ipMasked: null, ipFull: null, ...data });
    },
    findUnique: async ({ where }: { where: { id: string } }) => state.sessions.find((row) => row.id === where.id) ?? null,
    updateMany: async () => ({ count: 0 }),
  },
  deviceBlock: { findFirst: async () => null },
  legalAcceptance: {
    findUnique: async () => state.acceptances.length ? { id: "acceptance" } : null,
    createMany: async ({ data }: { data: Record<string, unknown>[] }) => { state.acceptances.push(...data); return { count: data.length }; },
  },
  auditLog: { create: async () => ({}) },
  emailOutbox: { upsert: async () => { state.outbox += 1; return { id: "mail" }; } },
  emailVerification: { create: async () => { state.codes += 1; } },
  $executeRaw: async () => 0,
  $queryRaw: async (query: unknown, ...values: unknown[]) => {
    const text = sqlText(query);
    if (text.includes('"AuthRateLimit"')) {
      const key = String((query as { values: unknown[] }).values[0]);
      state.limits.set(key, (state.limits.get(key) ?? 0) + 1);
      return [{ attempts: state.limits.get(key) }];
    }
    assert.match(text, /lower\(btrim\("email"\)\)/);
    return state.users.filter((user) => user.email.trim().toLowerCase() === String(values[0]).trim().toLowerCase()).map(({ id }) => ({ id }));
  },
  $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(fake),
};

let register: (request: never) => Promise<Response>;
let login: (request: never) => Promise<Response>;
let vendorLogin: (request: never) => Promise<Response>;
let currentUser: () => Promise<{ id: string; role: Role } | null>;
let subject: () => Promise<{ userId: string; role: string } | null>;
let verification: typeof import("../lib/email-verification");
let NextRequestClass: typeof import("next/server").NextRequest;

before(async () => {
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  const nextHeaders = createRequire(__filename)("next/headers") as { cookies: unknown; headers: unknown };
  nextHeaders.cookies = async () => ({ get: (name: string) => cookieJar.has(name) ? { name, value: cookieJar.get(name) } : undefined });
  nextHeaders.headers = async () => new Headers({ host: "localhost" });
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, fake, "no real database client");
  ({ NextRequest: NextRequestClass } = await import("next/server"));
  register = (await import("../app/api/auth/register/route")).POST as never;
  login = (await import("../app/api/auth/login/route")).POST as never;
  vendorLogin = (await import("../app/api/auth/vendor-login/route")).POST as never;
  ({ currentUser } = await import("../lib/auth") as never);
  ({ currentEmailVerificationSubject: subject } = await import("../lib/email-verification-subject") as never);
  verification = await import("../lib/email-verification");
});
beforeEach(() => { Object.assign(state, { users: [], sessions: [], acceptances: [], outbox: 0, codes: 0, limits: new Map(), created: [], raceOnCreate: false, failSession: false }); cookieJar.clear(); });

const PASS = "long-enough-phrase";
const hash = bcrypt.hashSync(PASS, 4);
const account = (role: Role, email: string, verified: boolean): Row => { const user = { id: `${role}-${email}`, email, passwordHash: hash, role, isActive: true, passwordAuthEnabled: true, emailVerifiedAt: verified ? new Date() : null }; state.users.push(user); return user; };
async function call(route: typeof register, body: unknown, ip?: string) {
  const response = await route(new NextRequestClass("http://localhost/api/auth/x", { method: "POST", headers: { "content-type": "application/json", ...(ip ? { "cf-connecting-ip": ip } : {}) }, body: JSON.stringify(body) }) as never);
  const cookies = (response as unknown as { cookies: { get(name: string): { value: string } | undefined } }).cookies;
  return { status: response.status, json: await response.json(), session: cookies.get("bagati_session")?.value || null, cookies };
}
const form = (email: string, extra = {}) => ({ email, password: PASS, acceptTerms: true, ...extra });

test("registration works with e-mail + password only: no code, no e-mail, signed in at once, consent recorded", async () => {
  const result = await call(register, form(" New@Example.Test "));
  assert.equal(result.status, 201);
  assert.deepEqual(result.json, { registered: true, signedIn: true });
  assert.ok(result.session);
  assert.ok(result.cookies.get("bagati_device")?.value, "device cookie as for every login");
  const [user] = state.users;
  assert.deepEqual([user.email, user.role, user.emailVerifiedAt], ["new@example.test", "CUSTOMER", null], "stays 'not verified'");
  assert.ok(await bcrypt.compare(PASS, user.passwordHash));
  assert.deepEqual([state.outbox, state.codes], [0, 0]);
  assert.deepEqual(state.acceptances.map((row) => [row.userId, row.document, row.version, row.source]), [[user.id, "CUSTOMER_TERMS", LEGAL_VERSIONS.CUSTOMER_TERMS, "REGISTER_EMAIL"]]);
  assert.deepEqual(Object.keys(result.json).sort(), ["registered", "signedIn"], "no account data in the answer");
  cookieJar.set("bagati_session", result.session!);
  assert.equal((await currentUser())?.id, user.id, "the new session works on the next request");
});

test("the role, the active flag and the verified mark can never come from the request", async () => {
  await call(register, form("x@example.test", { role: "ADMIN", isActive: false, emailVerifiedAt: "2026-01-01" }));
  assert.deepEqual([state.users[0].role, state.users[0].emailVerifiedAt, state.users[0].isActive], ["CUSTOMER", null, true]);
  assert.ok(!("isActive" in state.created[0]));
});

test("consent and the 12-character password are still required", async () => {
  assert.equal((await call(register, { email: "a@example.test", password: PASS })).json.code, "TERMS_REQUIRED");
  assert.equal((await call(register, form("a@example.test", { password: "short-pass1" }))).status, 400);
  assert.equal(state.users.length, 0);
});

test("an existing account is never signed in, changed or described by registration", async () => {
  const before = [account("CUSTOMER", "old@example.test", true), account("CUSTOMER", "unverified@example.test", false), account("VENDOR", "seller@example.test", true), account("ADMIN", "admin@example.test", true)].map((user) => ({ ...user }));
  const answers = [];
  for (const user of before) for (const password of [PASS, "another-long-phrase"]) answers.push(await call(register, form(user.email.toUpperCase(), { password })));
  for (const answer of answers) {
    assert.equal(answer.status, 409);
    assert.deepEqual(answer.json, { error: SIGNUP_SIMPLE_TEXT.emailTaken, code: "EMAIL_TAKEN" }, "same answer for every role and password");
    assert.equal(answer.session, null);
  }
  assert.deepEqual(state.users, before);
  assert.deepEqual([state.sessions.length, state.acceptances.length], [0, 0]);
});

test("a parallel registration of the same address gets the 'already has an account' answer, no session", async () => {
  state.raceOnCreate = true;
  const result = await call(register, form("race@example.test"));
  assert.deepEqual([result.status, result.json.code, result.session, state.sessions.length], [409, "EMAIL_TAKEN", null, 0]);
});

test("a failed session after the account exists: the person is told to sign in", async () => {
  state.failSession = true;
  const result = await call(register, form("nosession@example.test"));
  assert.deepEqual([result.status, result.json, result.session], [201, { registered: true, signedIn: false }, null]);
  assert.equal(state.users.length, 1);
});

test("rate limits unchanged: 5 per hour per e-mail, 30 per hour per IP; the next try creates nothing", async () => {
  const limits = await import("../lib/auth-rate-limit");
  assert.deepEqual(limits.REGISTRATION_RATE_LIMIT, { limit: 5, windowMs: 3_600_000 });
  assert.deepEqual(limits.REGISTRATION_IP_RATE_LIMIT, { limit: 30, windowMs: 3_600_000 });
  assert.deepEqual(limits.LOGIN_RATE_LIMIT, { limit: 10, windowMs: 900_000 });
  assert.deepEqual(limits.PASSWORD_RESET_RATE_LIMIT, { limit: 3, windowMs: 3_600_000 });
  assert.equal((await call(register, form("same@example.test"))).status, 201);
  for (let i = 0; i < 4; i++) assert.equal((await call(register, form("same@example.test"))).status, 409);
  const sixth = await call(register, form("same@example.test"));
  assert.deepEqual([sixth.status, sixth.json.error, sixth.session], [429, SIGNUP_SIMPLE_TEXT.tooManyAttempts, null]);
  state.limits.set(limits.authRateLimitKey("registration", "ip:203.0.113.9"), 29);
  assert.equal((await call(register, form("ip30@example.test"), "203.0.113.9")).status, 201);
  const users = state.users.length;
  assert.equal((await call(register, form("ip31@example.test"), "203.0.113.9")).status, 429);
  assert.equal(state.users.length, users);
  assert.match(read("app/api/auth/register/route.ts"), /consumeAuthProcessRateLimit\("registration", 120, 60_000\)/);
});

test("login: an existing unverified customer now signs in; the password check and portals are unchanged", async () => {
  account("CUSTOMER", "unverified@example.test", false); account("CUSTOMER", "old@example.test", true); account("ADMIN", "admin@example.test", true); account("VENDOR", "seller@example.test", true);
  const unverified = await call(login, { email: "unverified@example.test", password: PASS });
  assert.equal(unverified.status, 200);
  assert.ok(unverified.session);
  assert.equal((await call(login, { email: "old@example.test", password: PASS })).status, 200);
  const wrong = await call(login, { email: "unverified@example.test", password: "not-the-password" });
  assert.deepEqual([wrong.status, wrong.session], [401, null]);
  for (const email of ["admin@example.test", "seller@example.test"]) {
    const result = await call(login, { email, password: PASS });
    assert.deepEqual([result.status, result.json.code, result.session], [403, "WRONG_PORTAL", null]);
  }
  assert.deepEqual([state.outbox, state.codes], [0, 0]);
});

test("seller rule unchanged: an unverified seller gets no session and an old session of theirs does not work", async () => {
  const seller = account("VENDOR", "seller@example.test", false);
  const result = await call(vendorLogin, { email: seller.email, password: PASS });
  assert.deepEqual([result.status, result.json.requiresEmailVerification, result.json.verificationPath, result.session], [403, true, "/vendor/verify-email", null]);
  const { createSession } = await import("../lib/auth");
  cookieJar.set("bagati_session", (await createSession(seller.id)).value);
  assert.equal(await currentUser(), null);
  seller.emailVerifiedAt = new Date();
  assert.equal((await currentUser())?.role, "VENDOR");
});

test("currentUser: unverified customer yes; inactive, revoked or expired no", async () => {
  const customer = account("CUSTOMER", "c@example.test", false);
  const { createSession } = await import("../lib/auth");
  cookieJar.set("bagati_session", (await createSession(customer.id)).value);
  assert.equal((await currentUser())?.id, customer.id);
  customer.isActive = false;
  assert.equal(await currentUser(), null);
  customer.isActive = true;
  state.sessions[0].revokedAt = new Date();
  assert.equal(await currentUser(), null);
  state.sessions[0].revokedAt = null; state.sessions[0].expiresAt = new Date(Date.now() - 1);
  assert.equal(await currentUser(), null);
});

test("who may verify: a signed-in customer only their own address; a seller's cookie still comes first; never an admin", async () => {
  assert.equal(await subject(), null);
  const customer = account("CUSTOMER", "c@example.test", false); const admin = account("ADMIN", "admin@example.test", true);
  const { createSession } = await import("../lib/auth");
  cookieJar.set("bagati_session", (await createSession(customer.id)).value);
  assert.deepEqual(await subject(), { userId: customer.id, role: "CUSTOMER" });
  cookieJar.set(verification.EMAIL_VERIFICATION_CONTEXT_COOKIE, await verification.createEmailVerificationContext("other-customer", "CUSTOMER"));
  assert.equal((await subject())?.userId, customer.id, "a stale customer cookie cannot point to another account");
  cookieJar.set(verification.EMAIL_VERIFICATION_CONTEXT_COOKIE, await verification.createEmailVerificationContext("seller-1", "VENDOR"));
  assert.deepEqual(await subject(), { userId: "seller-1", role: "VENDOR" });
  cookieJar.clear();
  cookieJar.set("bagati_session", (await createSession(admin.id)).value);
  assert.equal(await subject(), null);
});

test("seller application still needs a verified e-mail: on the page, when sending and when approving", () => {
  const page = read("app/vendor/apply/page.tsx");
  assert.match(page, /\? emailVerified\n\s+\? <VendorApplyForm /);
  assert.match(page, /href="\/verify-email\?next=%2Fvendor%2Fapply"/);
  const service = read("lib/seller-application-service.ts");
  assert.match(service, /!user\.isActive \|\| !user\.verified\) throw new SellerApplicationError\("ACCOUNT_CHANGED"\)/);
  assert.match(service, /!user\.isActive \|\| !user\.emailVerifiedAt\) throw new SellerApplicationError\("ACCOUNT_CHANGED"\)/);
});

test("the form: two fields, the tick and Google stay, no code page; the customer goes back to where they were", () => {
  const source = read("components/register-form.tsx");
  assert.deepEqual([...source.matchAll(/<Input id="([^"]+)"/g)].map((match) => match[1]), ["register-email", "register-password"]);
  assert.match(source, /<LegalConsentCheckbox id="register-accept-terms"/);
  assert.match(source, /<GoogleOAuthButton intent="customer" mode="register"/);
  assert.match(source, /data\.signedIn === true\) \{ finishAuthNavigation\(nextPath\); return; \}/);
  assert.doesNotMatch(source, /verify-email|verificationPath|requestAccepted/);
  assert.match(read("app/(customer)/register/page.tsx"), /safeOAuthNextPath\(next, "customer"\)/);
});

test("exactly the approved texts (2026-12-16); no reminder on /account", () => {
  assert.deepEqual(SIGNUP_SIMPLE_TEXT, {
    registerIntro: "E-poçt və şifrə yazın. Təsdiq kodu lazım deyil.",
    emailTaken: "Bu e-poçtla artıq hesab var. Daxil olun və ya şifrəni yeniləyin.",
    createdSignIn: "Hesab yaradıldı. İndi daxil olun.",
    applyNeedsEmail: "Satıcı müraciəti üçün əvvəlcə e-poçtunuzu təsdiqləyin.",
    verifyEmailButton: "E-poçtu təsdiqlə",
    tooManyAttempts: "Çox sayda cəhd edildi. Bir müddət sonra yenidən yoxlayın.",
  });
  assert.doesNotMatch(read("app/(customer)/account/page.tsx"), /emailVerified|SIGNUP_SIMPLE_TEXT|verify-email/);
});

test("admin dashboard: only unverified sellers are waiting work; new customers are not", () => {
  assert.match(read("app/admin/page.tsx"), /unverifiedAccounts: unverified\.vendors,/);
});
