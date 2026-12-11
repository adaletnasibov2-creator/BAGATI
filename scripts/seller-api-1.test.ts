/**
 * SELLER-API-1: the per-store seller API (pure tests, no database). Commit 1: the migration is additive and can run twice,
 * and the Prisma schema matches it.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { SellerApiScope, SellerApiStockMode } from "../lib/seller-api-key";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const MIGRATION = "prisma/migrations/20261211120000_seller_api/migration.sql";
const model = (name: string) => {
  const match = read("prisma/schema.prisma").match(new RegExp(`\\nmodel ${name} \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `model ${name}`);
  return match[1];
};
/** The SQL without comments, one statement per item ($$ … $$ bodies stay whole). */
const statements = () => {
  const sql = read(MIGRATION).replace(/--[^\n]*/g, "");
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < sql.length; index += 1) {
    if (sql.startsWith("$$", index)) { quoted = !quoted; current += "$$"; index += 1; continue; }
    if (sql[index] === ";" && !quoted) { out.push(current.trim()); current = ""; continue; }
    current += sql[index];
  }
  if (current.trim()) out.push(current.trim());
  return out.filter(Boolean);
};

test("migration: LF line endings (CLEANUP-1 rule for SQL files)", () => {
  assert.equal(read(MIGRATION).includes("\r"), false);
});

test("migration: additive only: no DROP of data, no UPDATE/DELETE/TRUNCATE, no column type change, no backfill", () => {
  const sql = read(MIGRATION).replace(/--[^\n]*/g, "");
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT|FUNCTION|TYPE|SCHEMA)\b/i);
  assert.doesNotMatch(sql, /\b(DELETE\s+FROM|TRUNCATE|INSERT\s+INTO)\b/i);
  assert.doesNotMatch(sql, /^\s*UPDATE\s+"/im);
  assert.doesNotMatch(sql, /ALTER\s+COLUMN/i);
  assert.doesNotMatch(sql, /RENAME/i);
  // The only DROP is the guard that lets the new trigger be created again.
  assert.deepEqual(sql.match(/\bDROP\s+\w+[^;]*/gi), ['DROP TRIGGER IF EXISTS "StoreOrder_updatedAt_trigger" ON "StoreOrder"']);
});

test("migration: every statement can run twice (IF NOT EXISTS / OR REPLACE / guarded constraints)", () => {
  for (const statement of statements()) {
    if (/^CREATE\s+(UNIQUE\s+)?INDEX/i.test(statement)) assert.match(statement, /INDEX IF NOT EXISTS/i, statement);
    else if (/^CREATE\s+TABLE/i.test(statement)) assert.match(statement, /TABLE IF NOT EXISTS/i, statement);
    else if (/^ALTER\s+TABLE[^;]*ADD\s+COLUMN/i.test(statement)) assert.match(statement, /ADD COLUMN IF NOT EXISTS/i, statement);
    else if (/^CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i.test(statement)) assert.match(statement, /CREATE OR REPLACE FUNCTION/i, statement);
    else if (/^CREATE\s+TRIGGER/i.test(statement)) assert.ok(true);
    else if (/^DROP\s+TRIGGER/i.test(statement)) assert.match(statement, /IF EXISTS/i, statement);
    else if (/^DO\s+\$\$/i.test(statement)) {
      const adds = statement.match(/ADD CONSTRAINT "([^"]+)"/g) ?? [];
      const guards = statement.match(/c\.conname = '([^']+)'/g) ?? [];
      assert.equal(adds.length, guards.length, "each constraint has its own pg_constraint guard");
      for (const add of adds) assert.ok(statement.includes(`c.conname = '${add.slice(16, -1)}'`), add);
    } else assert.fail(`unexpected statement: ${statement.slice(0, 80)}`);
  }
});

test("migration: new columns on existing tables are nullable without default (instant, old rows untouched)", () => {
  const columns = read(MIGRATION).match(/ALTER TABLE "\w+" ADD COLUMN IF NOT EXISTS "\w+" [^;]+;/g) ?? [];
  assert.deepEqual(columns, [
    'ALTER TABLE "Inventory" ADD COLUMN IF NOT EXISTS "apiStockAsOf" TIMESTAMP(3);',
    'ALTER TABLE "InventoryAdjustment" ADD COLUMN IF NOT EXISTS "sellerApiKeyId" TEXT;',
    'ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "apiPriceAt" TIMESTAMP(3);',
    'ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "apiPriceAsOf" TIMESTAMP(3);',
    'ALTER TABLE "ProductVariant" ADD COLUMN IF NOT EXISTS "apiPriceAt" TIMESTAMP(3);',
    'ALTER TABLE "ProductVariant" ADD COLUMN IF NOT EXISTS "apiPriceAsOf" TIMESTAMP(3);',
    'ALTER TABLE "StoreOrder" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3);',
  ]);
  assert.match(read(MIGRATION), /FOREIGN KEY \("sellerApiKeyId"\)[^;]*NOT VALID;/, "the history table is not scanned");
});

test("migration: the store-order trigger sets only the new updatedAt column, in UTC like every Prisma DateTime", () => {
  const fn = read(MIGRATION).match(/FUNCTION bagati_store_order_updated_at\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)![1];
  assert.deepEqual(fn.match(/NEW\."\w+"/g), ['NEW."updatedAt"']);
  assert.match(fn, /clock_timestamp\(\) AT TIME ZONE 'UTC'/);
  assert.match(read(MIGRATION), /BEFORE INSERT OR UPDATE ON "StoreOrder"\s+FOR EACH ROW EXECUTE FUNCTION bagati_store_order_updated_at\(\)/);
});

test("schema: the new fields are optional and never set by Prisma itself", () => {
  assert.match(model("Product"), /\n\s+apiPriceAt\s+DateTime\?\s*\r?\n\s+apiPriceAsOf\s+DateTime\?/);
  assert.match(model("ProductVariant"), /\n\s+apiPriceAt\s+DateTime\?\s*\r?\n\s+apiPriceAsOf\s+DateTime\?/);
  assert.match(model("Inventory"), /\n\s+apiStockAsOf\s+DateTime\?\s*\r?\n/);
  assert.match(model("InventoryAdjustment"), /\n\s+sellerApiKeyId\s+String\?\s*\r?\n/);
  // Kept by the database trigger: a plain optional field, NOT @updatedAt (Prisma would then write it on every update).
  assert.match(model("StoreOrder"), /\n\s+updatedAt\s+DateTime\?\s*\r?\n/);
  assert.doesNotMatch(model("StoreOrder"), /updatedAt[^\n]*@updatedAt/);
});

test("schema: the three new models match the migration's tables", () => {
  const sql = read(MIGRATION);
  for (const name of ["SellerApiKey", "SellerApiRequest", "SellerApiLog"]) {
    const table = sql.match(new RegExp(`CREATE TABLE IF NOT EXISTS "${name}" \\(([\\s\\S]*?)\\n\\);`))![1];
    const sqlColumns = [...table.matchAll(/^\s+"(\w+)"/gm)].map((match) => match[1]).sort();
    const prismaColumns = [...model(name).matchAll(/^\s+(\w+)\s+(String|Int|DateTime|Json)\b/gm)].map((match) => match[1]).sort();
    assert.deepEqual(prismaColumns, sqlColumns, name);
  }
  assert.match(model("SellerApiKey"), /prefix\s+String\s+@unique/);
  assert.match(model("SellerApiRequest"), /@@unique\(\[keyId, idempotencyKey\]\)/);
});

// ---- Commit 2: key text, hash, parsing -------------------------------------------------------------------------------
const PEPPER = "test-pepper-".repeat(3);

test("key: generated keys have the fixed start, a 10-character prefix and a 32-character secret, all base62", async () => {
  const { generateSellerApiKey, parseSellerApiKey } = await import("../lib/seller-api-key");
  const seen = new Set<string>();
  for (let index = 0; index < 200; index += 1) {
    const { key, prefix, secret } = generateSellerApiKey();
    assert.match(key, /^bgt_live_[0-9A-Za-z]{10}_[0-9A-Za-z]{32}$/);
    assert.deepEqual(parseSellerApiKey(key), { prefix, secret });
    seen.add(prefix);
  }
  assert.equal(seen.size, 200, "prefixes do not repeat");
});

test("key: base62 sampling skips bytes >= 248 so every character is equally likely", async () => {
  const { randomBase62 } = await import("../lib/seller-api-key");
  const bytes = [255, 248, 0, 61, 62, 247];
  const random = (size: number) => Buffer.from(Array.from({ length: size }, (_, index) => bytes[index % bytes.length]));
  assert.equal(randomBase62(4, random), "0z0z"); // 255 and 248 skipped; 62 -> "0"; 247 % 62 = 61 -> "z"
});

test("key: parse refuses anything that is not exactly the key format", async () => {
  const { parseSellerApiKey } = await import("../lib/seller-api-key");
  const good = `bgt_live_${"a".repeat(10)}_${"B".repeat(32)}`;
  assert.ok(parseSellerApiKey(good));
  for (const bad of [undefined, null, 42, "", good.toUpperCase(), ` ${good}`, `${good} `, good.slice(0, -1), `${good}x`,
    good.replace("bgt_live_", "bgt_test_"), good.replace("_B", "-B"), `bgt_live_${"a".repeat(10)}_${"B".repeat(31)}+`]) {
    assert.equal(parseSellerApiKey(bad), null, String(bad));
  }
});

test("key: only the HMAC of the secret is stored; verify is exact and needs the same pepper", async () => {
  const { hashSellerApiSecret, verifySellerApiSecret } = await import("../lib/seller-api-key");
  const secret = "S".repeat(32);
  const hash = hashSellerApiSecret(secret, PEPPER);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hash.includes(secret), false);
  assert.equal(verifySellerApiSecret(secret, hash, PEPPER), true);
  assert.equal(verifySellerApiSecret(`${"S".repeat(31)}T`, hash, PEPPER), false);
  assert.equal(verifySellerApiSecret(secret, hash, `${PEPPER}x`), false);
  assert.equal(verifySellerApiSecret(secret, "not-a-hash", PEPPER), false);
  assert.equal(verifySellerApiSecret(secret, hash.toUpperCase(), PEPPER), false);
});

test("key: no pepper (or a short one) = API off", async () => {
  const { sellerApiPepper } = await import("../lib/seller-api-key");
  assert.equal(sellerApiPepper({}), null);
  assert.equal(sellerApiPepper({ BAGATI_SELLER_API_KEY_PEPPER: "x".repeat(31) }), null);
  assert.equal(sellerApiPepper({ BAGATI_SELLER_API_KEY_PEPPER: PEPPER }), PEPPER);
});

test("key: only the Bearer header carries the key; a key-like value in the address is refused", async () => {
  const { bearerToken, keyInUrl } = await import("../lib/seller-api-key");
  assert.equal(bearerToken("Bearer abc"), "abc");
  assert.equal(bearerToken("bearer  abc "), "abc");
  for (const bad of [null, undefined, "", "Bearer", "Bearer a b", "Basic abc", "abc"]) assert.equal(bearerToken(bad), null);
  assert.equal(keyInUrl(new URLSearchParams("cursor=abc&limit=50")), false);
  for (const bad of ["key=x", "api_key=x", "apiKey=x", "TOKEN=x", "access_token=x", "q=bgt_live_abc"]) assert.equal(keyInUrl(new URLSearchParams(bad)), true, bad);
});

test("key: scopes, expiry options 3/6/12 months (no open end), label and stock-history reason (T12)", async () => {
  const key = await import("../lib/seller-api-key");
  assert.deepEqual([...key.SELLER_API_SCOPES], ["catalog:read", "stock:write", "price:write", "orders:read"]);
  assert.equal(key.isSellerApiScope("products:write"), false, "phase-2 scopes are not accepted yet");
  assert.deepEqual([...key.SELLER_API_EXPIRY_MONTHS], [3, 6, 12]);
  assert.equal(key.SELLER_API_DEFAULT_EXPIRY_MONTHS, 12);
  assert.equal(key.sellerApiKeyExpiry(new Date("2026-12-11T10:00:00Z"), 12).toISOString(), "2027-12-11T10:00:00.000Z");
  assert.equal(key.sellerApiKeyExpiry(new Date("2026-12-11T10:00:00Z"), 3).toISOString(), "2027-03-11T10:00:00.000Z");
  assert.throws(() => key.sellerApiKeyExpiry(new Date(), 0), /SELLER_API_EXPIRY_INVALID/);
  assert.throws(() => key.sellerApiKeyExpiry(new Date(), 24), /SELLER_API_EXPIRY_INVALID/);
  assert.equal(key.sellerApiKeyLabel("k7Qp2xR9aZ"), "bgt_live_k7Qp2xR9aZ_…");
  assert.equal(key.sellerApiStockReason("k7Qp2xR9aZ"), "Satıcı API (açar k7Qp2xR9aZ)");
});

// ---- Commit 3: authentication, limits, journal -----------------------------------------------------------------------
async function authFixture(overrides: Record<string, unknown> = {}) {
  const { generateSellerApiKey, hashSellerApiSecret } = await import("../lib/seller-api-key");
  const generated = generateSellerApiKey();
  const now = new Date("2026-12-11T10:00:00Z");
  const keyRow = {
    id: "key-1", prefix: generated.prefix, secretHash: hashSellerApiSecret(generated.secret, PEPPER), scopes: ["catalog:read", "stock:write"],
    stockMode: "ON_HAND", expiresAt: new Date("2027-12-11T10:00:00Z"), revokedAt: null as Date | null, createdByUserId: "seller-1",
    store: { id: "store-1", name: "Mağaza", status: "ACTIVE", vendor: { userId: "seller-1", user: { isActive: true } } },
    ...overrides,
  };
  const consumed: string[] = [];
  const touched: string[] = [];
  const events: string[] = [];
  const state = { enabled: true, pepper: PEPPER as string | null, allow: new Set<string>(), entitlement: { eligible: true, plan: "BASIC" as string | null } };
  const deps = {
    now: () => now,
    pepper: () => state.pepper,
    enabled: async () => state.enabled,
    findKey: async (prefix: string) => (prefix === keyRow.prefix ? keyRow : null),
    entitlements: async () => state.entitlement,
    consume: async (identity: string) => { consumed.push(identity); return !state.allow.has(identity.split(":")[0]) ? true : false; },
    touch: async (keyId: string) => { touched.push(keyId); },
    securityEvent: (_request: Request, path: string) => { events.push(path); },
  };
  const request = (headers: Record<string, string> = { authorization: `Bearer ${generated.key}` }, path = "/api/seller/v1/catalog") =>
    new Request(`https://shopbagati.com${path}`, { headers });
  return { generated, keyRow, deps, state, consumed, touched, events, request };
}

test("auth: a valid key with the right scope passes and carries the store, actor and stock mode", async () => {
  const { authenticateSellerApi } = await import("../lib/seller-api-auth");
  const f = await authFixture();
  const result = await authenticateSellerApi(f.request(), { endpoint: "catalog", scopes: ["catalog:read"], requestId: "r1" }, f.deps);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.context.storeId, "store-1");
  assert.equal(result.context.actorUserId, "seller-1");
  assert.equal(result.context.stockMode, "ON_HAND");
  assert.deepEqual(result.context.scopes, ["catalog:read", "stock:write"]);
  assert.deepEqual(f.touched, ["key-1"]);
  assert.deepEqual(f.consumed, ["key:key-1:all", "store:store-1"]);
});

test("auth: OFF by default: no pepper or the switch not exactly true -> 503 API_DISABLED before anything else", async () => {
  const { authenticateSellerApi, readSellerApiEnabled } = await import("../lib/seller-api-auth");
  const f = await authFixture();
  f.state.enabled = false;
  let result = await authenticateSellerApi(f.request({}), { endpoint: "ping", scopes: [], requestId: "r" }, f.deps);
  assert.equal(result.ok ? null : result.code, "API_DISABLED");
  assert.equal(result.ok ? 0 : result.response.status, 503);
  f.state.enabled = true; f.state.pepper = null;
  result = await authenticateSellerApi(f.request(), { endpoint: "ping", scopes: [], requestId: "r" }, f.deps);
  assert.equal(result.ok ? null : result.code, "API_DISABLED");
  assert.deepEqual(f.consumed, [], "no limiter row written while the API is off");
  const db = (value: unknown, fails = false) => ({ siteSetting: { findUnique: async () => { if (fails) throw new Error("db down"); return value === undefined ? null : { value }; } } });
  assert.equal(await readSellerApiEnabled(db(undefined)), false, "no row = OFF");
  assert.equal(await readSellerApiEnabled(db(null)), false);
  assert.equal(await readSellerApiEnabled(db("true")), false, "only the JSON value true");
  assert.equal(await readSellerApiEnabled(db(1)), false);
  assert.equal(await readSellerApiEnabled(db(true, true)), false, "a read error = OFF");
  assert.equal(await readSellerApiEnabled(db(true)), true);
});

test("auth: every bad key is the same 401; revoked, expired and previous-owner keys too", async () => {
  const { authenticateSellerApi } = await import("../lib/seller-api-auth");
  const cases: Array<[Record<string, unknown>, ((key: string) => Record<string, string>) | null]> = [
    [{}, () => ({})],
    [{}, (key) => ({ authorization: `Basic ${key}` })],
    [{}, (key) => ({ authorization: `Bearer ${key.slice(0, -1)}${key.endsWith("x") ? "y" : "x"}` })],
    [{}, () => ({ authorization: `Bearer bgt_live_${"Z".repeat(10)}_${"Z".repeat(32)}` })],
    [{ revokedAt: new Date("2026-12-01T00:00:00Z") }, null],
    [{ expiresAt: new Date("2026-12-11T10:00:00Z") }, null],
    [{ createdByUserId: "old-owner" }, null],
  ];
  for (const [overrides, headers] of cases) {
    const f = await authFixture(overrides);
    const result = await authenticateSellerApi(f.request(headers ? headers(f.generated.key) : undefined), { endpoint: "catalog", scopes: [], requestId: "r" }, f.deps);
    assert.equal(result.ok ? null : result.code, "UNAUTHORIZED", JSON.stringify(overrides));
    assert.equal(result.ok ? 0 : result.response.status, 401);
    assert.equal(result.ok ? undefined : result.known, undefined, "a bad key never reaches a store journal");
    const body = result.ok ? null : await result.response.json();
    assert.deepEqual(body.error, { code: "UNAUTHORIZED", message: "Missing, invalid, revoked or expired API key." });
    assert.equal(result.ok ? null : result.response.headers.get("cache-control"), "no-store");
  }
});

test("auth: failed keys are counted per trusted IP; over the limit -> 429 and a security event", async () => {
  const { authenticateSellerApi } = await import("../lib/seller-api-auth");
  const previous = process.env.BAGATI_TRUST_CLOUDFLARE_IP;
  process.env.BAGATI_TRUST_CLOUDFLARE_IP = "true";
  try {
    const f = await authFixture();
    let result = await authenticateSellerApi(f.request({ "cf-connecting-ip": "203.0.113.7" }), { endpoint: "catalog", scopes: [], requestId: "r" }, f.deps);
    assert.equal(result.ok ? null : result.code, "UNAUTHORIZED");
    assert.deepEqual(f.consumed, ["auth-fail-ip:203.0.113.7"]);
    f.state.allow.add("auth-fail-ip");
    result = await authenticateSellerApi(f.request({ "cf-connecting-ip": "203.0.113.7" }), { endpoint: "catalog", scopes: [], requestId: "r" }, f.deps);
    assert.equal(result.ok ? null : result.code, "RATE_LIMITED");
    assert.equal(result.ok ? null : result.response.headers.get("retry-after"), "600");
    assert.deepEqual(f.events, ["/api/seller/v1/catalog"]);
  } finally {
    if (previous === undefined) delete process.env.BAGATI_TRUST_CLOUDFLARE_IP; else process.env.BAGATI_TRUST_CLOUDFLARE_IP = previous;
  }
});

test("auth: a key in the address is refused before the key is even read", async () => {
  const { authenticateSellerApi } = await import("../lib/seller-api-auth");
  const f = await authFixture();
  const result = await authenticateSellerApi(f.request(undefined, `/api/seller/v1/catalog?api_key=${f.generated.key}`), { endpoint: "catalog", scopes: [], requestId: "r" }, f.deps);
  assert.equal(result.ok ? null : result.code, "KEY_IN_URL");
  assert.equal(result.ok ? 0 : result.response.status, 400);
});

test("auth: store rules: suspended/rejected or inactive seller -> 403; an ACTIVE store needs BASIC or PRO; ping still answers", async () => {
  const { authenticateSellerApi } = await import("../lib/seller-api-auth");
  const store = (status: string, isActive = true) => ({ store: { id: "store-1", name: "M", status, vendor: { userId: "seller-1", user: { isActive } } } });
  for (const [overrides, entitlement, allowed] of [
    [store("ACTIVE"), { eligible: true, plan: "BASIC" }, true],
    [store("ACTIVE"), { eligible: true, plan: "PRO" }, true],
    [store("ACTIVE"), { eligible: false, plan: null }, false],
    [store("DRAFT"), { eligible: false, plan: null }, true],
    [store("PENDING_REVIEW"), { eligible: false, plan: null }, true],
    [store("SUSPENDED"), { eligible: false, plan: null }, false],
    [store("REJECTED"), { eligible: false, plan: null }, false],
    [store("ACTIVE", false), { eligible: false, plan: null }, false],
  ] as const) {
    const f = await authFixture(overrides);
    f.state.entitlement = { ...entitlement };
    const result = await authenticateSellerApi(f.request(), { endpoint: "catalog", scopes: [], requestId: "r" }, f.deps);
    assert.equal(result.ok, allowed, JSON.stringify([overrides, entitlement]));
    if (!result.ok) {
      assert.equal(result.code, "STORE_NOT_ALLOWED");
      assert.deepEqual(result.known, { keyId: "key-1", storeId: "store-1" });
      const ping = await authenticateSellerApi(f.request(), { endpoint: "ping", scopes: [], requestId: "r", allowBlockedStore: true }, f.deps);
      assert.equal(ping.ok && ping.context.storeAllowed, false);
    }
  }
});

test("auth: missing scope -> 403 SCOPE_MISSING; limits per key (stock-price has its own) and per store -> 429", async () => {
  const { authenticateSellerApi } = await import("../lib/seller-api-auth");
  let f = await authFixture();
  let result = await authenticateSellerApi(f.request(), { endpoint: "orders", scopes: ["orders:read"], requestId: "r" }, f.deps);
  assert.equal(result.ok ? null : result.code, "SCOPE_MISSING");
  assert.equal(result.ok ? 0 : result.response.status, 403);
  f = await authFixture();
  result = await authenticateSellerApi(f.request(), { endpoint: "stock-price", scopes: ["stock:write"], requestId: "r" }, f.deps);
  assert.deepEqual(f.consumed, ["key:key-1:stock-price", "store:store-1"]);
  f.state.allow.add("store");
  result = await authenticateSellerApi(f.request(), { endpoint: "catalog", scopes: [], requestId: "r" }, f.deps);
  assert.equal(result.ok ? null : result.code, "RATE_LIMITED");
  assert.equal(result.ok ? null : result.response.headers.get("retry-after"), "60");
});

test("route: one journal row per request with a valid key; bad keys and floods write nothing; errors never leak", async () => {
  const { runSellerApiRoute, journalErrorCodes } = await import("../lib/seller-api-route");
  const { sellerApiJson } = await import("../lib/seller-api-http");
  const f = await authFixture();
  const rows: Array<Record<string, unknown>> = [];
  let tick = 1000;
  const deps = { auth: f.deps, writeLog: async (entry: Record<string, unknown>) => { rows.push(entry); }, cleanup: async () => undefined, random: () => 0.5, clock: () => (tick += 7) };
  let response = await runSellerApiRoute(f.request(), { endpoint: "catalog", scopes: ["catalog:read"] }, async (context) => ({ response: sellerApiJson({ ok: true }, context.requestId), itemsReceived: 3, itemsChanged: 2, itemsRefused: 1, errorCodes: ["NOT_FOUND"] }), deps);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("x-request-id") ?? "", /^[0-9a-f-]{36}$/);
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0], requestId: "-" }, { storeId: "store-1", keyId: "key-1", requestId: "-", method: "GET", endpoint: "catalog", httpStatus: 200, itemsReceived: 3, itemsChanged: 2, itemsRefused: 1, errorCodes: ["NOT_FOUND"], durationMs: 7 });
  response = await runSellerApiRoute(f.request({}), { endpoint: "catalog", scopes: [] }, async () => assert.fail("not reached"), deps);
  assert.equal(response.status, 401);
  assert.equal(rows.length, 1, "no journal row without a valid key");
  response = await runSellerApiRoute(f.request(), { endpoint: "orders", scopes: ["orders:read"] }, async () => assert.fail("not reached"), deps);
  assert.equal(response.status, 403);
  assert.deepEqual(rows[1].errorCodes, ["SCOPE_MISSING"], "a refusal of a valid key is in the store's journal");
  const logged: string[] = [];
  const originalError = console.error;
  console.error = (line: string) => { logged.push(line); };
  try {
    response = await runSellerApiRoute(f.request(), { endpoint: "catalog", scopes: [] }, async () => { throw new Error("SELECT secret FROM x"); }, deps);
  } finally { console.error = originalError; }
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.error.code, "INTERNAL");
  assert.equal(JSON.stringify(body).includes("SELECT"), false);
  assert.equal(logged.join("").includes("SELECT"), false, "the log line has the error name only");
  assert.deepEqual(rows[2].errorCodes, ["INTERNAL"]);
  f.state.allow.add("key");
  response = await runSellerApiRoute(f.request(), { endpoint: "catalog", scopes: [] }, async () => assert.fail("not reached"), deps);
  assert.equal(response.status, 429);
  assert.equal(rows.length, 3, "rate-limited refusals are not journaled");
  assert.deepEqual(journalErrorCodes(["A", "A", "", "B".repeat(50)]), ["A", "B".repeat(40)]);
});

test("route: a failed journal write never changes the answer; cleanup runs only sometimes and never awaits", async () => {
  const { runSellerApiRoute } = await import("../lib/seller-api-route");
  const { sellerApiJson } = await import("../lib/seller-api-http");
  const f = await authFixture();
  let cleanups = 0;
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const deps = { auth: f.deps, writeLog: async () => { throw new Error("db down"); }, cleanup: async () => { cleanups += 1; }, random: () => 0, clock: () => 0 };
    const response = await runSellerApiRoute(f.request(), { endpoint: "catalog", scopes: [] }, async (context) => ({ response: sellerApiJson({ ok: true }, context.requestId) }), deps);
    assert.equal(response.status, 200);
    assert.equal(cleanups, 1);
  } finally { console.error = originalError; }
});

test("auth: limiter keys are HMAC hashes under their own label; the shared key function is untouched", async () => {
  const { sellerApiRateLimitKey } = await import("../lib/seller-api-auth");
  const secret = "s".repeat(32);
  const a = sellerApiRateLimitKey("store:store-1", secret);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a.includes("store-1"), false);
  assert.notEqual(a, sellerApiRateLimitKey("store:store-2", secret));
  assert.throws(() => sellerApiRateLimitKey("x", "short"), /SESSION_SECRET/);
  assert.doesNotMatch(read("lib/auth-rate-limit.ts"), /seller-api/);
});

test("http: error answers, ISO times, cursors and query numbers", async () => {
  const http = await import("../lib/seller-api-http");
  const response = http.sellerApiError("BATCH_TOO_LARGE", "rid");
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: { code: "BATCH_TOO_LARGE", message: "Too many items in one request." }, requestId: "rid" });
  for (const code of Object.keys(http.SELLER_API_ERROR_MESSAGES)) assert.ok(http.SELLER_API_ERROR_STATUS[code as keyof typeof http.SELLER_API_ERROR_STATUS] >= 400, code);
  assert.equal(http.parseIsoTime("2026-12-11T08:59:30Z")?.toISOString(), "2026-12-11T08:59:30.000Z");
  assert.equal(http.parseIsoTime("2026-12-11T12:59:30+04:00")?.toISOString(), "2026-12-11T08:59:30.000Z");
  for (const bad of ["2026-12-11", "2026-12-11T08:59:30", "yesterday", 1733900000, "2026-13-45T99:99:99Z"]) assert.equal(http.parseIsoTime(bad), null, String(bad));
  const cursor = http.encodeCursor({ at: "2026-12-11T08:59:30.000Z", id: "abc" });
  assert.deepEqual(http.decodeCursor(cursor, ["at", "id"]), { at: "2026-12-11T08:59:30.000Z", id: "abc" });
  for (const bad of [null, "", "!!", http.encodeCursor({ at: "x" }), http.encodeCursor({ at: "x", id: "y", z: "1" }), Buffer.from("[1]").toString("base64url")]) assert.equal(http.decodeCursor(bad, ["at", "id"]), null);
  assert.equal(http.queryInteger(null, 50, 1, 100), 50);
  assert.equal(http.queryInteger("100", 50, 1, 100), 100);
  for (const bad of ["0", "101", "-1", "1.5", "abc"]) assert.equal(http.queryInteger(bad, 50, 1, 100), null, bad);
});

// ---- Commit 4: CSRF exemption for the API prefix only; no-store; maintenance still blocks --------------------------
/** Every API route folder of the app as a URL path ([param] -> x), without the new seller API. */
function existingApiPaths(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(root, dir))) {
      const path = `${dir}/${name}`;
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (name === "route.ts") out.push(dir.replace(/^app/, "").replace(/\[\.\.\.[^\]]+\]/g, "x/y").replace(/\[[^\]]+\]/g, "x"));
    }
  };
  walk("app/api");
  return out.filter((path) => !path.startsWith("/api/seller/")).sort();
}

test("csrf: only /api/seller/v1/* is newly exempt; every existing API route keeps its old rule", async () => {
  const { isCsrfExemptApiPath } = await import("../lib/csrf");
  for (const path of ["/api/seller/v1/ping", "/api/seller/v1/catalog", "/api/seller/v1/stock-price", "/api/seller/v1/orders"]) assert.equal(isCsrfExemptApiPath(path), true, path);
  for (const path of ["/api/seller/v1", "/api/seller/v2/ping", "/api/seller", "/api/seller-terms", "/api/sellerx/v1/ping", "/api/vendor/s1/inventory", "/api/vendor/s1/products", "/api/orders"]) assert.equal(isCsrfExemptApiPath(path), false, path);
  const before = (path: string) => path === "/api/payments/epoint/callback" || ["/api/security/ingest/", "/api/health"].some((prefix) => path === prefix || path.startsWith(prefix));
  const paths = existingApiPaths();
  assert.ok(paths.length > 100, `found ${paths.length} existing API routes`);
  for (const path of paths) assert.equal(isCsrfExemptApiPath(path), before(path), path);
});

test("cache + maintenance: the seller API is private no-store and is NOT open during maintenance", async () => {
  const { isPersonalApiPath } = await import("../lib/personal-api-cache");
  const { isMaintenanceExempt } = await import("../lib/maintenance");
  assert.equal(isPersonalApiPath("/api/seller/v1/orders"), true);
  assert.equal(isPersonalApiPath("/api/sellerx"), false);
  for (const path of ["/api/seller/v1/ping", "/api/seller/v1/stock-price"]) assert.equal(isMaintenanceExempt(path), false, path);
});

test("middleware: a keyed POST without Origin reaches the API; the seller panel API is still refused; maintenance answers 503", async () => {
  const { NextRequest } = await import("next/server");
  const { middleware } = await import("../middleware");
  const { resetMaintenanceStateCache } = await import("../lib/maintenance-state");
  const post = (path: string, headers: Record<string, string> = {}) => new NextRequest(`http://localhost:3000${path}`, {
    method: "POST", body: "{}", headers: { host: "localhost:3000", "content-type": "application/json", authorization: "Bearer x", ...headers },
  });
  const realFetch = globalThis.fetch;
  let maintenance = false;
  globalThis.fetch = (async () => Response.json({ enabled: maintenance, message: "Texniki iş" })) as typeof fetch;
  try {
    resetMaintenanceStateCache();
    let response = await middleware(post("/api/seller/v1/stock-price"));
    assert.equal(response.status, 200, "passes on to the route");
    assert.equal(response.headers.get("x-middleware-next"), "1");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    response = await middleware(post("/api/vendor/s1/inventory"));
    assert.equal(response.status, 403, "the cookie-based seller panel API keeps its CSRF check");
    assert.equal((await response.json()).code, "CROSS_SITE_REQUEST");
    response = await middleware(post("/api/seller/v1/stock-price", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }));
    assert.equal(response.status, 200, "no cookie is used, so a foreign origin gains nothing; the key decides");
    maintenance = true;
    resetMaintenanceStateCache();
    response = await middleware(post("/api/seller/v1/stock-price"));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "MAINTENANCE");
  } finally {
    globalThis.fetch = realFetch;
    resetMaintenanceStateCache();
  }
});

// ---- Commit 5: GET /ping, GET /catalog ---------------------------------------------------------------------------------
test("catalog: every page is scoped to the key's store, ordered by id, one extra row to detect the next page", async () => {
  const { catalogFindArgs } = await import("../lib/seller-api-catalog");
  const args = catalogFindArgs("store-1", { limit: 100 });
  assert.deepEqual(args.where, { storeId: "store-1" });
  assert.deepEqual(args.orderBy, { id: "asc" });
  assert.equal(args.take, 101);
  const since = new Date("2026-12-11T00:00:00Z");
  const later = catalogFindArgs("store-1", { limit: 10, afterId: "p9", since });
  assert.equal(later.where.storeId, "store-1");
  assert.deepEqual(later.where.id, { gt: "p9" });
  assert.deepEqual(later.where.OR, [
    { updatedAt: { gte: since } },
    { variants: { some: { updatedAt: { gte: since } } } },
    { inventory: { some: { updatedAt: { gte: since } } } },
  ]);
  assert.deepEqual(args.select.inventory.where, { variantId: null }, "the product's own stock row only");
});

test("catalog: open units = this store's lines in orders not yet handed over; legacy lines without their variant are skipped", async () => {
  const { loadOpenUnits, openUnitKey, SELLER_API_OPEN_ORDER_STATUSES } = await import("../lib/seller-api-catalog");
  assert.deepEqual([...SELLER_API_OPEN_ORDER_STATUSES], ["PENDING", "NEW", "CONFIRMED", "PREPARING", "PROCESSING", "READY"]);
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const db = { $queryRaw: async (query: { text: string; values: unknown[] }) => { queries.push(query); return [{ productId: "p1", variantId: null, units: 2 }, { productId: "p1", variantId: "v1", units: 3 }]; } };
  assert.equal((await loadOpenUnits(db as never, "store-1", [])).size, 0, "no query without products");
  assert.equal(queries.length, 0);
  const units = await loadOpenUnits(db as never, "store-1", ["p1", "p1", "p2"]);
  assert.equal(units.get(openUnitKey("p1", null)), 2);
  assert.equal(units.get(openUnitKey("p1", "v1")), 3);
  assert.equal(units.get(openUnitKey("p2", null)), undefined);
  const { text, values } = queries[0];
  assert.match(text, /storeOrder\."storeId" = \$1/);
  assert.match(text, /NOT \(item\."variantId" IS NULL AND item\."variantName" IS NOT NULL\)/);
  assert.deepEqual(values, ["store-1", ...SELLER_API_OPEN_ORDER_STATUSES, ["p1", "p2"]]);
  for (const status of ["HANDED_TO_COURIER", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"]) assert.equal(values.includes(status), false, status);
});

test("catalog: item view: prices as 2-decimal strings, stock with open units, stockTarget follows the buyer rule", async () => {
  const { catalogProductView, openUnitKey } = await import("../lib/seller-api-catalog");
  const { Prisma } = await import("@prisma/client");
  const at = new Date("2026-12-11T09:00:00Z");
  const row = (quantity: number) => ({ quantity, reserved: 0, apiStockAsOf: null, updatedAt: at });
  const product = {
    id: "p1", sku: "kupa-01", name: "Kupa", status: "ACTIVE", price: new Prisma.Decimal("15"), discountPrice: new Prisma.Decimal("12.5"), updatedAt: at,
    inventory: [row(4)],
    variants: [
      { id: "v1", sku: "kupa-01-red", name: "Qırmızı", options: { Rəng: "Qırmızı" }, isActive: true, price: null, discountPrice: null, updatedAt: at, inventory: [row(7)] },
      { id: "v2", sku: null, name: "Mavi", options: { Rəng: "Mavi" }, isActive: false, price: new Prisma.Decimal("16.9"), discountPrice: null, updatedAt: at, inventory: [] },
    ],
  };
  const view = catalogProductView(product, new Map([[openUnitKey("p1", "v1"), 2]]));
  assert.equal(view.price, "15.00");
  assert.equal(view.discountPrice, "12.50");
  assert.equal(view.stockTarget, "variants");
  assert.deepEqual(view.variants[0].stock, { quantity: 7, openUnits: 2, available: 7, apiStockAsOf: null, updatedAt: at.toISOString() });
  assert.equal(view.variants[1].price, "16.90");
  assert.equal(view.variants[1].stock, null);
  assert.equal(view.variants[1].active, false);
  const plain = catalogProductView({ ...product, variants: [{ ...product.variants[1] }] }, new Map());
  assert.equal(plain.stockTarget, "product", "only switched-off variants: stock goes to the product");
  assert.equal(plain.stock?.openUnits, 0);
});

test("routes: ping answers any valid key (also a blocked store); catalog needs catalog:read; both through the route frame", () => {
  const ping = read("app/api/seller/v1/ping/route.ts");
  assert.match(ping, /endpoint: "ping", scopes: \[\], allowBlockedStore: true/);
  assert.doesNotMatch(ping, /prisma/);
  const catalog = read("app/api/seller/v1/catalog/route.ts");
  assert.match(catalog, /endpoint: "catalog", scopes: \["catalog:read"\]/);
  assert.match(catalog, /catalogFindArgs\(context\.storeId,/);
  assert.match(catalog, /loadOpenUnits\(prisma, context\.storeId,/);
  for (const file of [ping, catalog]) assert.match(file, /export const dynamic = "force-dynamic";/);
});

// ---- Commit 6: stock and price rules (pure) ------------------------------------------------------------------------------
const NOW = new Date("2026-12-11T10:00:00Z");
const ALL_SCOPES = ["catalog:read", "stock:write", "price:write", "orders:read"] as const;

test("rules: item targets: exactly one of sku / variantId / productId; codes are normalised like everywhere else", async () => {
  const { parseStockPriceItem, isItemFailure } = await import("../lib/seller-api-stock-price");
  const key = { scopes: ALL_SCOPES, stockMode: "ON_HAND" as const };
  const ok = parseStockPriceItem({ sku: "  KUPA-01 ", onHand: 3 }, 0, key, NOW);
  assert.ok(!isItemFailure(ok));
  if (!isItemFailure(ok)) assert.deepEqual(ok.target, { kind: "sku", sku: "kupa-01" });
  const byId = parseStockPriceItem({ variantId: "cmv123", onHand: 1 }, 1, key, NOW);
  assert.ok(!isItemFailure(byId) && byId.target.kind === "variantId");
  for (const bad of [null, [], "x", { onHand: 1 }, { sku: "a", productId: "p", onHand: 1 }, { sku: "   ", onHand: 1 }, { sku: "x".repeat(81), onHand: 1 }, { productId: "p 1", onHand: 1 }, { variantId: 5, onHand: 1 }]) {
    const result = parseStockPriceItem(bad, 2, key, NOW);
    assert.ok(isItemFailure(result), JSON.stringify(bad));
    assert.match(result.code, /^INVALID_(ITEM|TARGET)$/);
  }
});

test("rules: stock field must match the key's mode; whole numbers 0..1 000 000; field scopes", async () => {
  const { parseStockPriceItem, isItemFailure } = await import("../lib/seller-api-stock-price");
  const onHand = { scopes: ALL_SCOPES, stockMode: "ON_HAND" as const };
  const available = { scopes: ALL_SCOPES, stockMode: "AVAILABLE" as const };
  const code = (raw: unknown, key: { scopes: readonly SellerApiScope[]; stockMode: SellerApiStockMode }) => { const result = parseStockPriceItem(raw, 0, key, NOW); return isItemFailure(result) ? result.code : "OK"; };
  assert.equal(code({ sku: "a", onHand: 0 }, onHand), "OK");
  assert.equal(code({ sku: "a", onHand: 1_000_000 }, onHand), "OK");
  assert.equal(code({ sku: "a", available: 5 }, available), "OK");
  assert.equal(code({ sku: "a", available: 5 }, onHand), "STOCK_FIELD_MODE");
  assert.equal(code({ sku: "a", onHand: 5 }, available), "STOCK_FIELD_MODE");
  for (const bad of [-1, 1.5, 1_000_001, "", "abc", null, true]) assert.equal(code({ sku: "a", onHand: bad }, onHand), "INVALID_STOCK", String(bad));
  assert.equal(code({ sku: "a" }, onHand), "NOTHING_TO_CHANGE");
  assert.equal(code({ sku: "a", onHand: 1 }, { scopes: ["price:write"], stockMode: "ON_HAND" }), "SCOPE_MISSING_FIELD");
  assert.equal(code({ sku: "a", price: 1 }, { scopes: ["stock:write"], stockMode: "ON_HAND" }), "SCOPE_MISSING_FIELD");
  assert.equal(code({ sku: "a", discountPrice: null }, { scopes: ["stock:write"], stockMode: "ON_HAND" }), "SCOPE_MISSING_FIELD");
});

test("rules: prices: > 0, at most 2 decimals and 9 999 999 999.99; discount below price; null removes; AZN only; asOf", async () => {
  const { parseApiPrice, parseStockPriceItem, isItemFailure } = await import("../lib/seller-api-stock-price");
  for (const [value, text] of [[15, "15"], [12.5, "12.5"], ["42.90", "42.9"], [" 0.01 ", "0.01"], ["9999999999.99", "9999999999.99"]] as const) assert.equal(parseApiPrice(value)?.toString(), text, String(value));
  for (const bad of [0, "0", -1, "1.999", 0.001, "1,50", "1e3", 1e21, "10000000000", "9999999999.999", Infinity, NaN, null, "", " "]) assert.equal(parseApiPrice(bad), null, String(bad));
  const key = { scopes: ALL_SCOPES, stockMode: "ON_HAND" as const };
  const parse = (raw: Record<string, unknown>) => parseStockPriceItem({ sku: "a", ...raw }, 0, key, NOW);
  const removed = parse({ discountPrice: null });
  assert.ok(!isItemFailure(removed) && removed.discountPrice === null);
  const kept = parse({ price: "10" });
  assert.ok(!isItemFailure(kept) && kept.discountPrice === undefined);
  const code = (raw: Record<string, unknown>) => { const result = parse(raw); return isItemFailure(result) ? result.code : "OK"; };
  assert.equal(code({ price: 10, discountPrice: 10 }), "INVALID_DISCOUNT");
  assert.equal(code({ price: 10, discountPrice: 9.99 }), "OK");
  assert.equal(code({ price: 10, currency: "AZN" }), "OK");
  assert.equal(code({ price: 10, currency: "USD" }), "CURRENCY_NOT_SUPPORTED");
  assert.equal(code({ price: 10, asOf: "2026-12-11T10:04:59Z" }), "OK");
  assert.equal(code({ price: 10, asOf: "2026-12-11T10:05:01Z" }), "INVALID_AS_OF", "not more than 5 minutes ahead");
  assert.equal(code({ price: 10, asOf: "11.12.2026" }), "INVALID_AS_OF");
});

test("rules: ON_HAND subtracts open units (never below 0); AVAILABLE saves as sent; same number = no write", async () => {
  const { decideStock } = await import("../lib/seller-api-stock-price");
  const base = { asOf: null, lastApiAsOf: null, lastOutsideChangeAt: null };
  // The audit example: shelf 10, 2 sold and not shipped -> the site keeps 8.
  assert.deepEqual(decideStock({ ...base, mode: "ON_HAND", sent: 10, openUnits: 2, current: { quantity: 8, reserved: 0 } }), { kind: "UNCHANGED", quantity: 8 });
  assert.deepEqual(decideStock({ ...base, mode: "ON_HAND", sent: 14, openUnits: 2, current: { quantity: 8, reserved: 0 } }), { kind: "SET", quantity: 12, previous: 8, delta: 4 });
  assert.deepEqual(decideStock({ ...base, mode: "ON_HAND", sent: 1, openUnits: 3, current: { quantity: 2, reserved: 0 } }), { kind: "SET", quantity: 0, previous: 2, delta: -2 });
  assert.deepEqual(decideStock({ ...base, mode: "AVAILABLE", sent: 10, openUnits: 2, current: { quantity: 8, reserved: 0 } }), { kind: "SET", quantity: 10, previous: 8, delta: 2 });
  assert.deepEqual(decideStock({ ...base, mode: "AVAILABLE", sent: 1, openUnits: 0, current: { quantity: 5, reserved: 2 } }), { kind: "FAILED", code: "STOCK_BELOW_RESERVED" });
});

test("rules: latest change wins: an older asOf loses to the last API count and to a later change made on the site", async () => {
  const { decideStock, isStale, outsidePriceChangeAt } = await import("../lib/seller-api-stock-price");
  const t = (minute: number) => new Date(Date.UTC(2026, 11, 11, 9, minute));
  assert.equal(isStale(null, t(30), t(40)), false, "no asOf = now = newest");
  assert.equal(isStale(t(29), t(30), null), true);
  assert.equal(isStale(t(30), t(30), null), false, "the same count sent again is not stale");
  assert.equal(isStale(t(35), t(30), t(40)), true, "the seller changed it on the site after the count");
  assert.equal(isStale(t(45), t(30), t(40)), false);
  const current = { quantity: 5, reserved: 0 };
  assert.deepEqual(decideStock({ mode: "ON_HAND", sent: 9, openUnits: 0, current, asOf: t(35), lastApiAsOf: t(30), lastOutsideChangeAt: t(40) }), { kind: "FAILED", code: "STALE_UPDATE" });
  assert.equal(outsidePriceChangeAt({ updatedAt: t(10), apiPriceAt: null })?.getTime(), t(10).getTime(), "never written by the API: its last edit counts");
  assert.equal(outsidePriceChangeAt({ updatedAt: t(10), apiPriceAt: t(10) }), null, "the last write was the API's own");
  assert.equal(outsidePriceChangeAt({ updatedAt: t(20), apiPriceAt: t(10) })?.getTime(), t(20).getTime(), "edited on the site after the API");
});

test("rules: price decisions follow the product editor (discount below price, variants that use the product price)", async () => {
  const { decidePrice } = await import("../lib/seller-api-stock-price");
  const { Prisma } = await import("@prisma/client");
  const d = (value: string) => new Prisma.Decimal(value);
  const base = { asOf: null, lastApiAsOf: null, lastOutsideChangeAt: null };
  const product = { target: "product" as const, current: { price: d("20"), discountPrice: d("15") }, productPrice: d("20"), ...base };
  assert.deepEqual(decidePrice({ ...product, sentPrice: d("20"), sentDiscount: undefined }), { kind: "UNCHANGED" });
  assert.deepEqual(decidePrice({ ...product, sentPrice: d("14"), sentDiscount: undefined }), { kind: "FAILED", code: "INVALID_DISCOUNT" }, "the kept discount must stay below");
  const lower = decidePrice({ ...product, sentPrice: d("14"), sentDiscount: null });
  assert.equal(lower.kind, "SET");
  if (lower.kind === "SET") { assert.equal(lower.price?.toString(), "14"); assert.equal(lower.discountPrice, null); }
  assert.deepEqual(decidePrice({ ...product, sentPrice: d("12"), sentDiscount: null, inheritingVariantDiscounts: [d("12")] }), { kind: "FAILED", code: "VARIANT_DISCOUNT_CONFLICT" });
  const variant = { target: "variant" as const, current: { price: null, discountPrice: null }, productPrice: d("20"), ...base };
  assert.deepEqual(decidePrice({ ...variant, sentPrice: null, sentDiscount: d("20") }), { kind: "FAILED", code: "INVALID_DISCOUNT" }, "no own price: below the product price");
  const own = decidePrice({ ...variant, sentPrice: d("25"), sentDiscount: d("21") });
  assert.equal(own.kind, "SET");
  assert.deepEqual(decidePrice({ ...variant, sentPrice: null, sentDiscount: null }), { kind: "UNCHANGED" });
  assert.deepEqual(decidePrice({ ...product, sentPrice: d("30"), sentDiscount: undefined, asOf: new Date(1), lastOutsideChangeAt: new Date(2) }), { kind: "FAILED", code: "STALE_UPDATE" });
});

test("rules: the three order-driven stock reasons match the code that writes them (manual changes are everything else)", async () => {
  const { isOrderDrivenStockReason, ORDER_DRIVEN_STOCK_REASONS } = await import("../lib/seller-api-stock-price");
  assert.match(read("app/api/orders/route.ts"), new RegExp(`reason:"${ORDER_DRIVEN_STOCK_REASONS.checkout}"`));
  assert.match(read("lib/order-fulfillment.ts"), /reason: `Sifariş \$\{storeOrderId\} ləğv edildiyi üçün stok bərpa edildi`/);
  assert.match(read("app/api/vendor/[storeId]/returns/route.ts"), /reason: `Qaytarılan sifariş məhsulu qəbul edildi \(\$\{current\.id\}\)`/);
  assert.equal(isOrderDrivenStockReason("Customer order stock deduction"), true);
  assert.equal(isOrderDrivenStockReason("Sifariş cmo123 ləğv edildiyi üçün stok bərpa edildi"), true);
  assert.equal(isOrderDrivenStockReason("Qaytarılan sifariş məhsulu qəbul edildi (ret1)"), true);
  for (const manual of ["Toplu idxalla stok yeniləndi", "Anbar sayımı", "Satıcı API (açar abc)", "Customer order stock deduction (x)"]) assert.equal(isOrderDrivenStockReason(manual), false, manual);
  // Every stock-history writer in the app is either one of those three or a person / import (counted as a manual change).
  const writers = ["app/api/orders/route.ts", "lib/order-fulfillment.ts", "app/api/vendor/[storeId]/returns/route.ts", "lib/catalog-import-persistence.ts", "lib/store-product-create.ts", "lib/vendor-product-patch.ts", "lib/vendor-stock-update.ts", "app/api/admin/stores/[storeId]/imports/route.ts", "app/api/vendor/[storeId]/[section]/route.ts"];
  const found: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(join(root, dir))) { const path = `${dir}/${name}`; if (statSync(join(root, path)).isDirectory()) walk(path); else if (/\.tsx?$/.test(name) && /inventoryAdjustment\.(create|createMany)\(/.test(read(path))) found.push(path); } };
  walk("app"); walk("lib");
  assert.deepEqual(found.filter((path) => !path.startsWith("lib/seller-api")).sort(), [...writers].sort(), "a new stock writer must be classified here");
});

// ---- Commit 7: POST /stock-price (idempotency, resolution, chunk writer) ---------------------------------------------
function fakeIdempotencyDb() {
  const rows = new Map<string, { id: string; keyId: string; idempotencyKey: string; requestHash: string; state: string; responseStatus: number | null; responseBody: unknown; createdAt: Date; expiresAt: Date }>();
  const k = (keyId: string, idempotencyKey: string) => `${keyId}/${idempotencyKey}`;
  const matches = (row: { id: string; createdAt: Date; state: string }, where: Record<string, unknown>) =>
    row.id === where.id && (where.createdAt === undefined || (where.createdAt as Date).getTime() === row.createdAt.getTime()) && (where.state === undefined || where.state === row.state);
  return {
    rows,
    sellerApiRequest: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const key = k(String(data.keyId), String(data.idempotencyKey));
        if (rows.has(key)) throw Object.assign(new Error("unique"), { code: "P2002" });
        rows.set(key, { responseStatus: null, responseBody: null, ...(data as { id: string; keyId: string; idempotencyKey: string; requestHash: string; state: string; createdAt: Date; expiresAt: Date }) });
      },
      findUnique: async ({ where }: { where: { keyId_idempotencyKey: { keyId: string; idempotencyKey: string } } }) => rows.get(k(where.keyId_idempotencyKey.keyId, where.keyId_idempotencyKey.idempotencyKey)) ?? null,
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const row of rows.values()) if (matches(row, where)) { Object.assign(row, data); count += 1; }
        return { count };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [key, row] of rows) if (matches(row, where)) { rows.delete(key); count += 1; }
        return { count };
      },
    },
  };
}

test("idempotency: first run, replay of the same body, another body refused, in-progress, takeover after 5 minutes, release", async () => {
  const idem = await import("../lib/seller-api-idempotency");
  const db = fakeIdempotencyDb();
  const t0 = new Date("2026-12-11T10:00:00Z");
  const at = (ms: number) => new Date(t0.getTime() + ms);
  const claim = (hash: string, now: Date, key = "batch-1") => idem.claimIdempotency(db as never, { keyId: "key-1", idempotencyKey: key, endpoint: "stock-price", hash, now });
  const first = await claim("h1", t0);
  assert.equal(first.kind, "RUN");
  assert.deepEqual(await claim("h1", at(1000)), { kind: "IN_PROGRESS" });
  if (first.kind === "RUN") await idem.finishIdempotency(db as never, first.rowId, 200, { summary: { received: 1 } });
  assert.deepEqual(await claim("h1", at(2000)), { kind: "REPLAY", status: 200, body: { summary: { received: 1 } } });
  assert.deepEqual(await claim("h2", at(2000)), { kind: "REUSED" });
  const second = await claim("h3", t0, "batch-2");
  assert.equal(second.kind, "RUN");
  assert.deepEqual(await claim("h3", at(5 * 60_000), "batch-2"), { kind: "IN_PROGRESS" }, "not yet 5 minutes");
  assert.equal((await claim("h3", at(5 * 60_000 + 1), "batch-2")).kind, "RUN", "a crashed run is taken over");
  assert.deepEqual(await claim("h3", at(5 * 60_000 + 2), "batch-2"), { kind: "IN_PROGRESS" }, "only one takes it over");
  assert.equal((await claim("h9", at(24 * 3_600_000))).kind, "RUN", "an expired row is reused, even with another body");
  const third = await claim("h4", t0, "batch-3");
  if (third.kind === "RUN") await idem.releaseIdempotency(db as never, third.rowId);
  assert.equal((await claim("h4", at(1), "batch-3")).kind, "RUN", "a failed run can be retried with the same key");
  const headers = (value?: string) => new Headers(value === undefined ? {} : { "idempotency-key": value });
  assert.equal(idem.readIdempotencyKey(headers("sync-2026-12-11T10_00")), "sync-2026-12-11T10_00");
  for (const bad of [undefined, "", "a b", "x".repeat(81), "naïve"]) assert.equal(idem.readIdempotencyKey(headers(bad)), null, String(bad));
  assert.equal(idem.requestHash({ items: [{ a: 1, b: 2 }] }), idem.requestHash({ items: [{ b: 2, a: 1 }] }), "key order does not matter");
  assert.notEqual(idem.requestHash({ items: [1, 2] }), idem.requestHash({ items: [2, 1] }));
});

test("resolve: codes only inside the store; ambiguous codes and repeated rows are refused", async () => {
  const { resolveItems, findStoreVariantSkuMatches } = await import("../lib/seller-api-stock-price-write");
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const db = {
    $queryRaw: async (query: { text: string; values: unknown[] }) => {
      queries.push(query);
      if (query.text.includes('FROM "Product" AS product') || query.text.includes("JOIN \"Product\" AS product\n      ON product.\"storeId\"")) return [{ id: "p-both", sku: "both", incomingSku: "both", status: "ACTIVE" }, { id: "p-kupa", sku: "kupa", incomingSku: "kupa", status: "ACTIVE" }];
      return [{ id: "v-both", productId: "p-x", incomingSku: "both" }, { id: "v-red", productId: "p-shirt", incomingSku: "red" }];
    },
    productVariant: { findMany: async (args: { where: { id: { in: string[] }; product: { storeId: string } } }) => { assert.deepEqual(args.where.product, { storeId: "store-1" }); return args.where.id.in.includes("v-own") ? [{ id: "v-own", productId: "p-own" }] : []; } },
    product: {},
  };
  const item = (index: number, target: Record<string, string>) => ({ index, target: target as never, stock: 1, price: null, discountPrice: undefined, asOf: null });
  const results = await resolveItems(db as never, "store-1", [
    item(0, { kind: "sku", sku: "kupa" }), item(1, { kind: "sku", sku: "red" }), item(2, { kind: "sku", sku: "both" }),
    item(3, { kind: "sku", sku: "nope" }), item(4, { kind: "variantId", id: "v-own" }), item(5, { kind: "variantId", id: "v-other-store" }),
    item(6, { kind: "productId", id: "p-own" }), item(7, { kind: "productId", id: "p-own" }),
  ]);
  const view = results.map((result) => ("status" in result ? result.code : `${result.productId}/${result.variantId}`));
  assert.deepEqual(view, ["p-kupa/null", "p-shirt/v-red", "SKU_AMBIGUOUS", "NOT_FOUND", "p-own/v-own", "NOT_FOUND", "DUPLICATE_TARGET", "DUPLICATE_TARGET"]);
  assert.ok(queries.every((query) => query.values.includes("store-1")), "both code lookups carry the store");
  queries.length = 0;
  await findStoreVariantSkuMatches(db as never, "store-1", [" RED ", "red"]);
  assert.match(queries[0].text, /JOIN "Product" AS product ON product\."id" = variant\."productId" AND product\."storeId" = \$\d+/);
  assert.match(queries[0].text, /WHERE variant\."sku" IS NOT NULL\s+AND btrim\(normalize\(variant\."sku", NFKC\)/, "the canonical index condition");
  assert.deepEqual(queries[0].values.filter((value) => value === "red"), ["red"], "normalised and de-duplicated");
});

/** A transaction that records every statement and serves fixed rows. */
function fakeChunkTx(state: { products: unknown[]; openUnits?: unknown[]; outside?: unknown[] }) {
  const log: string[] = [];
  const writes: Array<[string, unknown]> = [];
  const tx = {
    $executeRawUnsafe: async (sql: string) => { log.push(sql); },
    $queryRaw: async (first: unknown, ...values: unknown[]) => {
      if (Array.isArray(first)) { log.push(`${(first as string[]).join("?").replace(/\s+/g, " ").trim()} [${values.join(",")}]`); return []; }
      const query = first as { text: string };
      if (query.text.includes('FROM "OrderItem"')) { log.push("openUnits"); return state.openUnits ?? []; }
      if (query.text.includes('FROM "InventoryAdjustment"')) { log.push("outside"); return state.outside ?? []; }
      log.push(query.text.includes('FROM "Inventory"') ? "lock inventory" : "other");
      return [];
    },
    product: { findMany: async () => { log.push("read products"); return state.products; }, update: async (args: unknown) => { writes.push(["product", args]); } },
    productVariant: { update: async (args: unknown) => { writes.push(["variant", args]); } },
    inventory: { update: async (args: unknown) => { writes.push(["inventory", args]); } },
    inventoryAdjustment: { create: async (args: unknown) => { writes.push(["adjustment", args]); } },
  };
  return { tx, log, writes };
}

test("writer: locks in checkout order (products by id, FOR UPDATE only for price), then stock rows; reads after the locks", async () => {
  const { writeChunk } = await import("../lib/seller-api-stock-price-write");
  const { Prisma } = await import("@prisma/client");
  const at = new Date("2026-12-11T09:00:00Z");
  const product = (id: string) => ({ id, status: "ACTIVE", price: new Prisma.Decimal("20"), discountPrice: null, updatedAt: at, apiPriceAt: null, apiPriceAsOf: null, inventory: [{ id: `i-${id}`, variantId: null, quantity: 5, reserved: 0, apiStockAsOf: null }], variants: [], promotionProducts: [] });
  const { tx, log } = fakeChunkTx({ products: [product("p-b"), product("p-a")] });
  const context = { storeId: "store-1", keyId: "key-1", prefix: "k7Qp2xR9aZ", actorUserId: "seller-1", stockMode: "ON_HAND" as const };
  const item = (index: number, productId: string, extra: Record<string, unknown>) => ({ index, target: { kind: "productId" as const, id: productId }, productId, variantId: null, stock: null, price: null, discountPrice: undefined, asOf: null, ...extra });
  await writeChunk(tx as never, context, [item(0, "p-b", { stock: 7 }), item(1, "p-a", { price: new Prisma.Decimal("19") })], new Date("2026-12-11T10:00:00Z"));
  assert.equal(log[0], "SET LOCAL lock_timeout = '5s'");
  assert.match(log[1], /^SELECT "id" FROM "Product" WHERE "id" = \? AND "storeId" = \? FOR UPDATE \[p-a,store-1\]$/);
  assert.match(log[2], /^SELECT "id" FROM "Product" WHERE "id" = \? AND "storeId" = \? FOR SHARE \[p-b,store-1\]$/);
  assert.equal(log[3], "lock inventory");
  assert.equal(log[4], "read products", "values are read only after every lock is held");
});

test("writer: ON_HAND stock write, history row with the key; price write stamps apiPriceAt = updatedAt; campaign warning", async () => {
  const { writeChunk } = await import("../lib/seller-api-stock-price-write");
  const { Prisma } = await import("@prisma/client");
  const at = new Date("2026-12-11T09:00:00Z");
  const now = new Date("2026-12-11T10:00:00Z");
  const products = [{ id: "p1", status: "ACTIVE", price: new Prisma.Decimal("20"), discountPrice: null, updatedAt: at, apiPriceAt: null, apiPriceAsOf: null,
    inventory: [{ id: "i1", variantId: null, quantity: 8, reserved: 0, apiStockAsOf: null }], variants: [], promotionProducts: [{ id: "pp1" }] }];
  const { tx, writes } = fakeChunkTx({ products, openUnits: [{ productId: "p1", variantId: null, units: 2 }] });
  const context = { storeId: "store-1", keyId: "key-1", prefix: "k7Qp2xR9aZ", actorUserId: "seller-1", stockMode: "ON_HAND" as const };
  const asOf = new Date("2026-12-11T09:59:00Z");
  const [result] = await writeChunk(tx as never, context, [{ index: 0, target: { kind: "sku", sku: "kupa" }, productId: "p1", variantId: null, stock: 14, price: new Prisma.Decimal("18.5"), discountPrice: undefined, asOf }], now);
  assert.deepEqual(result, { index: 0, status: "UPDATED", productId: "p1", variantId: null, stock: { sent: 14, openUnits: 2, quantity: 12, previous: 8 }, price: { price: "18.50", discountPrice: null }, warnings: ["CAMPAIGN_ACTIVE"] });
  assert.deepEqual(writes[0], ["inventory", { where: { id: "i1" }, data: { quantity: 12, apiStockAsOf: asOf } }]);
  assert.deepEqual(writes[1], ["adjustment", { data: { inventoryId: "i1", actorUserId: "seller-1", delta: 4, previousQuantity: 8, newQuantity: 12, reason: "Satıcı API (açar k7Qp2xR9aZ)", sellerApiKeyId: "key-1" } }]);
  const [kind, args] = writes[2] as [string, { where: unknown; data: Record<string, unknown> }];
  assert.equal(kind, "product");
  assert.deepEqual(args.where, { id: "p1" });
  assert.equal(String(args.data.price), "18.5");
  assert.equal(args.data.apiPriceAt, now);
  assert.equal(args.data.updatedAt, now, "same instant: a later updatedAt means a change outside the API");
  assert.equal(args.data.apiPriceAsOf, asOf);
  assert.deepEqual(Object.keys(args.data).sort(), ["apiPriceAsOf", "apiPriceAt", "discountPrice", "price", "updatedAt"], "nothing else of the product is written");
});

test("writer: items are all or nothing; variants-only stock, archived products and newer site changes are refused without writes", async () => {
  const { writeChunk } = await import("../lib/seller-api-stock-price-write");
  const { Prisma } = await import("@prisma/client");
  const at = new Date("2026-12-11T09:00:00Z");
  const base = { price: new Prisma.Decimal("20"), discountPrice: null, updatedAt: at, apiPriceAt: null, apiPriceAsOf: null, promotionProducts: [] };
  const products = [
    { id: "p-var", status: "ACTIVE", ...base, inventory: [{ id: "i-var", variantId: null, quantity: 0, reserved: 0, apiStockAsOf: null }, { id: "i-v1", variantId: "v1", quantity: 3, reserved: 0, apiStockAsOf: null }],
      variants: [{ id: "v1", isActive: true, price: null, discountPrice: null, updatedAt: at, apiPriceAt: null, apiPriceAsOf: null }] },
    { id: "p-arch", status: "ARCHIVED", ...base, inventory: [{ id: "i-arch", variantId: null, quantity: 1, reserved: 0, apiStockAsOf: null }], variants: [] },
    { id: "p-man", status: "ACTIVE", ...base, inventory: [{ id: "i-man", variantId: null, quantity: 4, reserved: 0, apiStockAsOf: null }], variants: [] },
  ];
  const { tx, writes } = fakeChunkTx({ products, outside: [{ inventoryId: "i-man", at: new Date("2026-12-11T09:30:00Z") }] });
  const context = { storeId: "store-1", keyId: "key-1", prefix: "abc", actorUserId: "seller-1", stockMode: "ON_HAND" as const };
  const item = (index: number, productId: string, extra: Record<string, unknown>) => ({ index, target: { kind: "productId" as const, id: productId }, productId, variantId: null, stock: null, price: null, discountPrice: undefined, asOf: null, ...extra });
  const results = await writeChunk(tx as never, context, [
    item(0, "p-var", { stock: 5 }),
    item(1, "p-arch", { stock: 5 }),
    item(2, "p-man", { stock: 9, asOf: new Date("2026-12-11T09:15:00Z") }),
    item(3, "p-man-missing", { stock: 1 }),
    item(4, "p-var", { stock: 9, price: new Prisma.Decimal("10"), discountPrice: new Prisma.Decimal("12"), variantId: "v1" }),
  ], new Date("2026-12-11T10:00:00Z"));
  assert.deepEqual(results.map((result) => ("code" in result ? result.code : result.status)), ["PRODUCT_HAS_VARIANTS", "PRODUCT_ARCHIVED", "STALE_UPDATE", "NOT_FOUND", "INVALID_DISCOUNT"]);
  assert.deepEqual(writes, [], "stock of item 4 was fine but its price was not: nothing of it is written");
});

test("writer: the stock-row lock filters by productId first (index), then the exact rows, in id order", () => {
  const source = read("lib/seller-api-stock-price-write.ts");
  assert.match(source, /SELECT "id" FROM "Inventory"\s+WHERE "productId" = ANY\(\$\{[^}]+\}::text\[\]\)\s+AND \("productId", COALESCE\("variantId", ''\)\) IN \(/);
  assert.match(source, /ORDER BY "id" FOR UPDATE`\);/);
});

test("writer: the manual-change query skips API rows and the three order reasons; busy errors are recognised", async () => {
  const source = read("lib/seller-api-stock-price-write.ts");
  assert.match(source, /"sellerApiKeyId" IS NULL\s+AND "reason" <> \$\{ORDER_DRIVEN_STOCK_REASONS\.checkout\}\s+AND "reason" NOT LIKE \$\{ORDER_DRIVEN_STOCK_REASONS\.cancelLike\}\s+AND "reason" NOT LIKE \$\{ORDER_DRIVEN_STOCK_REASONS\.returnLike\}/);
  const { isBusyError } = await import("../lib/seller-api-stock-price-write");
  assert.equal(isBusyError({ code: "P2010", meta: { code: "55P03", message: "canceling statement due to lock timeout" } }), true);
  assert.equal(isBusyError({ code: "P2034" }), true);
  assert.equal(isBusyError(new Error("deadlock detected")), true);
  assert.equal(isBusyError(new Error("relation does not exist")), false);
});

test("route: stock-price needs a write scope, an Idempotency-Key, at most 500 items and 20 000 an hour; chunks of 100", () => {
  const route = read("app/api/seller/v1/stock-price/route.ts");
  assert.match(route, /endpoint: "stock-price", scopes: \[\]/);
  assert.match(route, /!context\.scopes\.includes\("stock:write"\) && !context\.scopes\.includes\("price:write"\)/);
  assert.match(route, /readIdempotencyKey\(request\.headers\)/);
  assert.match(route, /readJsonCapped\(request, JSON_BODY_LIMITS\.large\)/);
  assert.match(route, /rawItems\.length > SELLER_API_BATCH_MAX_ITEMS/);
  assert.match(route, /SELLER_API_STORE_ITEMS_PER_HOUR/);
  assert.match(route, /isolationLevel: "ReadCommitted"/);
  assert.match(route, /releaseIdempotency\(prisma, claim\.rowId\)/);
});

// ---- Commit 8: GET /orders ---------------------------------------------------------------------------------------------
test("orders: page query is store-scoped first, change-time ordered, every time bound converted to UTC wall-clock", async () => {
  const { orderPageQuery } = await import("../lib/seller-api-orders");
  const at = new Date("2026-12-11T08:00:00Z");
  const query = orderPageQuery("store-1", { status: "NEW", createdFrom: at, createdTo: at, updatedSince: at, after: { at, id: "so-9" }, limit: 50 });
  assert.match(query.text, /WHERE storeOrder\."storeId" = \$1 AND/);
  assert.equal(query.values[0], "store-1");
  assert.equal((query.text.match(/::timestamptz AT TIME ZONE 'UTC'/g) ?? []).length, 4, "createdFrom, createdTo, updatedSince, cursor");
  assert.match(query.text, /ORDER BY COALESCE\(storeOrder\."updatedAt", storeOrder\."createdAt"\) ASC, storeOrder\."id" ASC\s+LIMIT \$\d+/);
  assert.equal(query.values[query.values.length - 1], 51, "one extra row for the next page");
  const plain = orderPageQuery("store-1", { limit: 10 });
  assert.match(plain.text, /WHERE storeOrder\."storeId" = \$1\s+ORDER BY/);
  // Same expression as the migration's index, so the index serves the list.
  assert.match(read(MIGRATION), /"StoreOrder"\("storeId", \(COALESCE\("updatedAt", "createdAt"\)\), "id"\)/);
});

test("orders: never buyer contact data, never another store's part, never payment amounts", async () => {
  const { orderDetailArgs, orderView } = await import("../lib/seller-api-orders");
  const { Prisma } = await import("@prisma/client");
  const args = orderDetailArgs("store-1", ["so-1"]);
  assert.deepEqual(args.where, { storeId: "store-1", id: { in: ["so-1"] } });
  assert.deepEqual(Object.keys(args.select.order.select), ["payments"]);
  assert.deepEqual(Object.keys(args.select.order.select.payments.select).sort(), ["status", "storeOrderId"]);
  for (const file of ["lib/seller-api-orders.ts", "app/api/seller/v1/orders/route.ts"]) {
    const code = read(file).replace(/\/\*\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(code, /addressSnapshot|customerProfile|user:|email|phone|deliveryNote|latitude|amount|splitUser|commission/i, file);
  }
  const d = (value: string) => new Prisma.Decimal(value);
  const at = new Date("2026-12-11T08:00:00Z");
  const view = orderView({
    id: "so-1", orderId: "cmorder0000abcd1234", status: "NEW", createdAt: at, updatedAt: null, subtotal: d("30"), deliveryFee: d("3.5"), deliveryMethod: "COURIER",
    deliveryCarrier: null, deliveryTrackingCode: null, shipmentStatus: null, shippedAt: null, outForDeliveryAt: null, deliveredAt: null,
    items: [{ id: "oi-1", productId: "p1", variantId: "v1", sku: "kupa-01-red", productName: "Kupa", variantName: "Qırmızı", variantOptions: { Rəng: "Qırmızı" }, quantity: 2, unitPrice: d("15"), lineTotal: d("30") }],
    order: { payments: [{ status: "PENDING", storeOrderId: "so-1" }, { status: "PAID", storeOrderId: "so-OTHER-STORE" }] },
  });
  assert.equal(view.orderNumber, "#ABCD1234", "the same short number as the panel and e-mails");
  assert.equal(view.paymentStatus, "PENDING", "only this store order's own payment counts");
  assert.equal(view.total, "33.50");
  assert.equal(view.changedAt, at.toISOString(), "old rows: createdAt");
  assert.deepEqual(Object.keys(view).sort(), ["changedAt", "createdAt", "currency", "deliveredAt", "deliveryCarrier", "deliveryFee", "deliveryMethod", "deliveryTrackingCode", "items", "orderNumber", "outForDeliveryAt", "paymentStatus", "shipmentStatus", "shippedAt", "status", "storeOrderId", "subtotal", "total"]);
  assert.deepEqual(Object.keys(view.items[0]).sort(), ["lineId", "lineTotal", "productId", "productName", "quantity", "sku", "unitPrice", "variantId", "variantName", "variantOptions"]);
});

test("orders route: orders:read, validated filters and cursor, details read store-scoped, kept in page order", () => {
  const route = read("app/api/seller/v1/orders/route.ts");
  assert.match(route, /endpoint: "orders", scopes: \["orders:read"\]/);
  assert.match(route, /orderPageQuery\(context\.storeId,/);
  assert.match(route, /orderDetailArgs\(context\.storeId, ids\)/);
  assert.match(route, /SELLER_API_ORDER_STATUSES/);
  assert.match(route, /sellerApiError\("INVALID_CURSOR"/);
  assert.match(route, /sellerApiError\("INVALID_DATE"/);
});

// ---- Hard rule (owner): existing flows unchanged when no key exists -----------------------------------------------------
/**
 * Stage B integration points: the only existing files that may name the seller API, and what each may use (texts,
 * audit codes, the menu visibility). Every other file of app/, lib/, components/ and middleware.ts must not.
 */
const STAGE_B_INTEGRATION: Record<string, RegExp> = {
  "app/vendor/[storeId]/layout.tsx": /import \{ sellerApiNavVisible \} from "@\/lib\/seller-api-panel";/,
  "components/vendor-navigation.tsx": /import \{ SELLER_API_TEXT \} from "@\/lib\/seller-api-text";/,
  "lib/audit-action-labels.ts": /import \{ SELLER_API_AUDIT, SELLER_API_TEXT \} from "@\/lib\/seller-api-text";/,
  "lib/email-templates.ts": /import \{ SELLER_API_TEXT \} from "@\/lib\/seller-api-text";/,
  "lib/admin-nav.ts": /import \{ SELLER_API_TEXT \} from "@\/lib\/seller-api-text";/,
};

test("hard rule: nothing outside the seller API imports its modules or touches its new columns and tables", () => {
  const own = (path: string) => /^(lib\/seller-api-|app\/api\/seller\/v1\/|app\/api\/vendor\/\[storeId\]\/api-keys\/|app\/vendor\/\[storeId\]\/api\/|app\/api\/admin\/seller-api\/|app\/admin\/_sections\/seller-api\.tsx$|app\/\(customer\)\/seller-api\/|components\/(vendor-api-keys|seller-api-notice|admin-seller-api)\.tsx$)/.test(path);
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(root, dir))) {
      const path = `${dir}/${name}`;
      if (statSync(join(root, path)).isDirectory()) { walk(path); continue; }
      if (!/\.(ts|tsx)$/.test(name) || own(path)) continue;
      const text = read(path);
      if (/@\/lib\/seller-api-|apiPriceAt|apiPriceAsOf|apiStockAsOf|sellerApiKeyId|sellerApiKey\b|sellerApiRequest|sellerApiLog|SellerApi(Key|Request|Log)\b|sellerApi\.enabled/.test(text)) offenders.push(path);
    }
  };
  for (const dir of ["app", "lib", "components", "middleware.ts"].filter((entry) => existsSync(join(root, entry)))) {
    if (dir.endsWith(".ts")) { if (/seller-api/.test(read(dir))) offenders.push(dir); } else walk(dir);
  }
  assert.deepEqual(offenders.sort(), Object.keys(STAGE_B_INTEGRATION).sort(), "Excel/CSV import, product forms, stock pages, checkout and orders never see the API; only the listed integration points name it");
  for (const [file, use] of Object.entries(STAGE_B_INTEGRATION)) assert.match(read(file), use, file);
});

test("hard rule: the only shared files touched are the CSRF exempt check and the no-store list (one line each)", () => {
  const csrf = read("lib/csrf.ts");
  assert.match(csrf, /const EXEMPT_API_PREFIXES = \["\/api\/security\/ingest\/", "\/api\/health"\];/, "existing exemptions unchanged");
  assert.match(csrf, /\|\| pathname\.startsWith\(SELLER_API_PREFIX\);/);
  assert.match(read("lib/personal-api-cache.ts"), /\["\/api\/cart", "\/api\/orders", "\/api\/account", "\/api\/vendor", "\/api\/seller"\]/);
  assert.doesNotMatch(read("lib/auth-rate-limit.ts"), /seller-api|sellerApi/i);
});

// ---- Stage B: texts, panel, admin -----------------------------------------------------------------------------------
test("texts: every visible word is the owner-approved text (T1-T19 with T7 = 3/6/12 ay, J1-J7, N1, A1-A10)", async () => {
  const { SELLER_API_TEXT: T, SELLER_API_EXISTING_TEXT: E } = await import("../lib/seller-api-text");
  assert.equal(T.title, "API açarları");
  assert.equal(T.intro, "Öz anbar və ya mühasibat proqramınızı (məsələn 1C) BAGATI-yə qoşun: stok və qiymətlər avtomatik yenilənsin, sifarişlər proqramınıza gəlsin.");
  assert.equal(T.create, "Yeni açar yarat");
  assert.equal(T.nameLabel, "Açarın adı (məsələn: 1C anbar)");
  assert.deepEqual([T.scopesLabel, ...Object.values(T.scopes)], ["İcazələr", "Məhsul siyahısını oxumaq", "Stoku yeniləmək", "Qiyməti yeniləmək", "Sifarişləri oxumaq"]);
  assert.deepEqual([T.stockModeLabel, ...Object.values(T.stockModes)], ["Stok necə göndərilir", "Rəfdəki say (sayt açıq sifarişləri özü çıxır)", "Satışa hazır say (proqramım sifarişləri artıq çıxır)"]);
  assert.deepEqual([T.expiryLabel, ...[3, 6, 12].map(T.expiryOption)], ["Bitmə tarixi", "3 ay", "6 ay", "12 ay"]);
  assert.equal(T.shownOnce, "Açar yalnız indi göstərilir. Kopyalayın və təhlükəsiz yerdə saxlayın. Sonra onu yenidən görmək mümkün olmayacaq.");
  assert.deepEqual([T.copy, T.revoke, T.revokeConfirm], ["Kopyala", "Ləğv et", "Bu açar dərhal işləməyəcək. Davam edilsin?"]);
  assert.deepEqual(Object.values(T.columns), ["Ad", "Açarın başlanğıcı", "İcazələr", "Yaradılıb", "Son istifadə", "Bitir", "Vəziyyət"]);
  assert.deepEqual(Object.values(T.states), ["Aktiv", "Ləğv edilib", "Müddəti bitib", "Dayandırılıb"]);
  assert.deepEqual([T.docsLink, T.adminCardTitle, T.adminRevokeReason], ["API təlimatı", "Satıcı API açarları", "Ləğv səbəbi"]);
  assert.deepEqual(Object.values(T.audit), ["API açarı yaradıldı", "API açarı ləğv edildi (satıcı)", "API açarı ləğv edildi (admin)"]);
  assert.deepEqual([T.emailCreatedSubject, T.emailRevokedSubject], ["BAGATI: mağazanız üçün yeni API açarı yaradıldı", "BAGATI: API açarı ləğv edildi"]);
  assert.equal(T.emailAdvice, "Əgər bunu siz etməmisinizsə, dərhal panelə daxil olub açarı ləğv edin və şifrənizi dəyişin.");
  assert.equal(T.expiryWarning("1C anbar", "11.12.2027"), "API açarınızın (1C anbar) müddəti 11.12.2027 tarixində bitir. Yeni açar yaradıb proqramınıza daxil edin.");
  assert.deepEqual([T.docsTitle, T.docsSubtitle], ["Satıcı API", "Mağazanızın stok, qiymət və sifarişlərini öz proqramınızla idarə edin"]);
  assert.deepEqual([T.journalTitle, T.journalIntro, T.journalLastSync("x"), T.journalEmpty], ["Sinxronizasiya jurnalı", "Proqramınızın bu mağaza üçün göndərdiyi son 50 sorğu. Açar və göndərilən məlumatlar burada göstərilmir.", "Son sinxronizasiya: x", "Hələ sorğu olmayıb."]);
  assert.deepEqual(Object.values(T.journalColumns), ["Vaxt", "Açar", "Əməliyyat", "Nəticə", "Dəyişdi", "Rədd edildi", "Xəta kodları"]);
  assert.deepEqual(Object.values(T.journalOperations), ["Yoxlama", "Məhsul siyahısı", "Stok və qiymət", "Sifarişlər"]);
  assert.deepEqual(Object.values(T.journalResults), ["Uğurlu", "Rədd edildi", "Xəta"]);
  assert.equal(T.manualChangeNotice, "Bu mağazanın aktiv API açarı var. Burada etdiyiniz stok və qiymət dəyişikliklərini proqramınızın növbəti sinxronizasiyası yenidən yaza bilər.");
  assert.equal(T.admin.title, "Satıcı API");
  assert.deepEqual(Object.values(T.admin.columns), ["Mağaza", "Açar", "Paket", "Son istifadə", "Sorğular (24 saat)", "Xətalar (24 saat)", "Vəziyyət"]);
  assert.deepEqual([T.admin.switchTitle, T.admin.switchOn, T.admin.switchOff, T.admin.turnOff, T.admin.turnOn], ["Satıcı API-nin ümumi açarı", "Açıqdır — mağazaların proqramları işləyir", "Söndürülüb — bütün API sorğuları dayandırılıb", "API-ni söndür", "API-ni aç"]);
  assert.deepEqual([T.admin.confirmOff, T.admin.confirmOn, T.admin.reason, T.admin.auditOff, T.admin.auditOn, T.admin.pepperMissing, T.admin.empty], ["Bütün mağazaların API sorğuları dərhal dayanacaq. Davam edilsin?", "Mağazaların proqramları yenidən işləyəcək. Davam edilsin?", "Səbəb (məcburi)", "Satıcı API söndürüldü", "Satıcı API açıldı", "Server açarı qurulmayıb: ümumi açar açıq olsa da API işləməyəcək.", "Hələ API açarı yaradılmayıb."]);
  // Existing words, really existing elsewhere (not new text).
  assert.match(read("components/password-change-form.tsx"), new RegExp(`label="${E.currentPassword}"`));
  assert.match(read("app/api/account/security/password/route.ts"), new RegExp(`"${E.wrongPassword}"`));
  assert.match(read("components/admin-complimentary-manager.tsx"), /Səbəb yazın \(ən azı 8 simvol\)\./);
  for (const file of ["lib/seller-api-text.ts", "components/vendor-api-keys.tsx", "app/vendor/[storeId]/api/page.tsx"]) assert.doesNotMatch(read(file).replace(/\/\*[\s\S]*?\*\//g, ""), /Müddətsiz/, `${file}: owner removed "Müddətsiz"`);
});

test("docs page (commit 11): D1-D12 word for word, noindex, examples and error tables from the API's own messages", async () => {
  const { SELLER_API_DOCS_TEXT: D, SELLER_API_TEXT: T } = await import("../lib/seller-api-text");
  assert.deepEqual(Object.values(D.sections), ["Başlamaq", "Ünvan və başlıqlar", "Məhsul kodları", "Stok rejimləri", "Ən son dəyişiklik qalib gəlir", "Təkrar sorğular", "Limitlər", "Son nöqtələr", "Nümunələr", "Xəta kodları", "Təhlükəsizlik"]);
  assert.equal(D.start, "Açarı satıcı panelində «API açarları» bölməsində yaradın. Açarı yalnız serverinizdə saxlayın; brauzerdə və ya mobil tətbiqdə istifadə etməyin.");
  assert.equal(D.address, "Bütün sorğular https://shopbagati.com/api/seller/v1/ ünvanına göndərilir (www olmadan). Açar yalnız «Authorization: Bearer …» başlığında göndərilir. Vaxtlar ISO-8601 formatında, saat qurşağı ilə yazılır.");
  assert.equal(D.codes, "Kodlarda böyük-kiçik hərf (yalnız A–Z) və kənar boşluqlar nəzərə alınmır; kod ən çox 80 simvoldur. Kodlarınızı uyğunlaşdırmaq üçün əvvəlcə GET /catalog çağırın. Eyni kod həm məhsulda, həm variantda varsa, variantId və ya productId göndərin.");
  assert.equal(D.stockModes, "Rəfdəki say: sayt hələ kuryerə verilməmiş sifarişləri özü çıxır. Satışa hazır say: göndərdiyiniz rəqəm olduğu kimi saxlanılır.");
  assert.equal(D.latest, "Hər məhsul üçün asOf (saymağın vaxtı) göndərin. Saytda sonradan edilmiş dəyişiklikdən və ya API-nin son dəyərindən köhnə olan dəyər tətbiq edilmir (STALE_UPDATE).");
  assert.equal(D.repeat, "POST /stock-price üçün Idempotency-Key başlığı məcburidir. Eyni açar və eyni məzmun təkrar göndərilsə, ilk cavab qaytarılır və heç nə iki dəfə yazılmır.");
  assert.equal(D.limits, "Hər açar üçün dəqiqədə 60 sorğu (stok və qiymət üçün 30), mağaza üçün dəqiqədə 120 sorğu, bir sorğuda ən çox 500 məhsul, saatda ən çox 20 000 məhsul.");
  assert.equal(D.endpoints, "GET /ping — açarı və mağazanın vəziyyətini yoxlayır. GET /catalog — məhsulları, variantları, qiymət və stokları qaytarır. POST /stock-price — stok və qiymətləri yeniləyir. GET /orders — sifarişləri alıcının əlaqə məlumatları olmadan qaytarır.");
  assert.equal(D.errors, "429, 503 və BUSY_RETRY: Retry-After qədər gözləyib eyni Idempotency-Key ilə təkrarlayın. Digər 4xx cavablar: sorğunu düzəldin.");
  assert.equal(D.security, "Açar sızıbsa, dərhal ləğv edin və yenisini yaradın. Açarları ən azı ildə bir dəfə yeniləyin.");
  assert.equal(D.audience, "Bu səhifə satıcıların proqramçıları üçündür.");
  // The limits sentence states the real limits.
  const { SELLER_API_LIMITS } = await import("../lib/seller-api-auth");
  const { SELLER_API_BATCH_MAX_ITEMS, SELLER_API_STORE_ITEMS_PER_HOUR } = await import("../lib/seller-api-stock-price");
  assert.deepEqual([SELLER_API_LIMITS.keyPerMinute.limit, SELLER_API_LIMITS.stockPricePerMinute.limit, SELLER_API_LIMITS.storePerMinute.limit, SELLER_API_BATCH_MAX_ITEMS, SELLER_API_STORE_ITEMS_PER_HOUR], [60, 30, 120, 500, 20_000]);

  const page = await import("../app/(customer)/seller-api/page");
  assert.deepEqual(page.metadata.robots, { index: false, follow: false }, "noindex until launch");
  assert.equal(page.metadata.title, T.docsTitle);
  const React = await import("react");
  (globalThis as unknown as { React?: unknown }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const markup = renderToStaticMarkup(page.default());
  const decoded = markup.replace(/<[^>]+>/g, " ").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  for (const text of [T.docsTitle, T.docsSubtitle, D.audience, D.start, D.address, D.codes, D.stockModes, D.latest, D.repeat, D.limits, D.errors, D.security, ...Object.values(D.sections)]) assert.ok(decoded.includes(text), text);
  const items = [...markup.matchAll(/<li>([^<]+)<\/li>/g)].map((match) => match[1].replace(/&gt;/g, ">"));
  assert.equal(items.length, 4);
  assert.equal(items.join(" "), D.endpoints, "D9 shown as four list items, same words");
  const { SELLER_API_ERROR_MESSAGES } = await import("../lib/seller-api-http");
  const { SELLER_API_ITEM_MESSAGES } = await import("../lib/seller-api-stock-price");
  for (const [code, message] of [...Object.entries(SELLER_API_ERROR_MESSAGES), ...Object.entries(SELLER_API_ITEM_MESSAGES)]) {
    assert.ok(markup.includes(`>${code}<`), code);
    assert.ok(decoded.includes(message), message);
  }
  assert.doesNotMatch(markup, /bgt_live_[A-Za-z0-9]{10}_/, "no key-looking text in the examples");
  assert.match(markup, /\$BAGATI_KEY/);
  assert.match(markup, /process\.env\.BAGATI_KEY/);
  assert.doesNotMatch(read("app/(customer)/seller-api/page.tsx"), /prisma|cookies\(|currentUser/, "static page");
  assert.match(read("app/vendor/[storeId]/api/page.tsx"), /<ButtonLink href="\/seller-api"[^>]*>\{T\.docsLink\}<\/ButtonLink>/, "T13 link from the seller page");
});

test("panel rules: key state order, journal results, 14-day warning, create-form parsing", async () => {
  const panel = await import("../lib/seller-api-panel");
  const now = new Date("2026-12-12T10:00:00Z");
  const later = new Date("2027-12-12T10:00:00Z");
  assert.equal(panel.sellerApiKeyState({ revokedAt: now, expiresAt: new Date(0) }, true, now), "revoked", "revoked wins");
  assert.equal(panel.sellerApiKeyState({ revokedAt: null, expiresAt: now }, true, now), "expired");
  assert.equal(panel.sellerApiKeyState({ revokedAt: null, expiresAt: later }, false, now), "paused");
  assert.equal(panel.sellerApiKeyState({ revokedAt: null, expiresAt: later }, true, now), "active");
  assert.deepEqual([200, 304, 400, 403, 429, 500, 503].map(panel.journalResult), ["ok", "ok", "refused", "refused", "refused", "error", "error"]);
  assert.equal(panel.expiresSoon({ revokedAt: null, expiresAt: new Date(now.getTime() + 13 * 86_400_000) }, now), true);
  assert.equal(panel.expiresSoon({ revokedAt: null, expiresAt: new Date(now.getTime() + 15 * 86_400_000) }, now), false);
  assert.equal(panel.expiresSoon({ revokedAt: now, expiresAt: new Date(now.getTime() + 86_400_000) }, now), false);
  assert.deepEqual(panel.parseCreateKeyInput({ name: " 1C anbar ", scopes: ["stock:write", "stock:write", "catalog:read"], stockMode: "ON_HAND", months: 12 }), { name: "1C anbar", scopes: ["stock:write", "catalog:read"], stockMode: "ON_HAND", months: 12 });
  for (const bad of [null, {}, { name: "", scopes: ["stock:write"], stockMode: "ON_HAND", months: 12 }, { name: "x".repeat(61), scopes: ["stock:write"], stockMode: "ON_HAND", months: 12 },
    { name: "a", scopes: [], stockMode: "ON_HAND", months: 12 }, { name: "a", scopes: ["products:write"], stockMode: "ON_HAND", months: 12 }, { name: "a", scopes: ["stock:write"], stockMode: "X", months: 12 },
    { name: "a", scopes: ["stock:write"], stockMode: "ON_HAND", months: 0 }, { name: "a", scopes: ["stock:write"], stockMode: "ON_HAND", months: "12" }]) {
    assert.equal(panel.parseCreateKeyInput(bad), null, JSON.stringify(bad));
  }
});

test("panel rules: the admin's free PRO grant counts as a plan; no plan on an ACTIVE store pauses the key; DRAFT is fine", async () => {
  const { storeApiAccess } = await import("../lib/seller-api-panel");
  const now = new Date("2026-12-12T10:00:00Z");
  const store = (extra: Record<string, unknown>) => ({ status: "ACTIVE", isActive: true, adminManaged: false, city: { isActive: true }, vendor: { userId: "u", user: { isActive: true, email: "s@x.invalid" } }, subscription: null, complimentaryEntitlements: [], ...extra });
  assert.deepEqual(storeApiAccess(store({ complimentaryEntitlements: [{ tier: "PRO", endsAt: null }] }) as never, now), { allowed: true, plan: "PRO" });
  assert.deepEqual(storeApiAccess(store({}) as never, now), { allowed: false, plan: null });
  assert.deepEqual(storeApiAccess(store({ status: "DRAFT", isActive: false }) as never, now).allowed, true);
  assert.deepEqual(storeApiAccess(store({ status: "SUSPENDED", complimentaryEntitlements: [{ tier: "PRO", endsAt: null }] }) as never, now).allowed, false);
});

function fakePanelTx(state: { liveKeys: number; keyRevoked?: boolean }) {
  const log: string[] = [];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { log.push(`${strings.join("?").replace(/\s+/g, " ").trim()} [${values.join(",")}]`); return []; },
    store: { findUnique: async () => ({ name: "Mağaza", vendor: { user: { email: "seller@x.invalid" } } }) },
    sellerApiKey: {
      count: async () => { log.push("count live keys"); return state.liveKeys; },
      create: async ({ data }: { data: Record<string, unknown> }) => { log.push(`create ${JSON.stringify(data)}`); return { id: "key-9", prefix: data.prefix, expiresAt: data.expiresAt }; },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => { log.push(`find ${JSON.stringify(where)}`); return where.id === "key-9" ? { id: "key-9", name: "1C", prefix: "abcdefghij", storeId: "store-1", store: { name: "Mağaza", vendor: { user: { email: "seller@x.invalid" } } } } : null; },
      updateMany: async ({ where }: { where: Record<string, unknown> }) => { log.push(`revoke ${JSON.stringify(where)}`); return { count: state.keyRevoked ? 0 : 1 }; },
    },
    auditLog: { create: async ({ data }: { data: Record<string, unknown> }) => { log.push(`audit ${data.action}`); } },
    emailOutbox: { upsert: async ({ create }: { create: Record<string, unknown> }) => { log.push(`email ${create.template} to ${create.recipient}`); return { id: "e" }; } },
  };
  return { tx, log };
}

test("panel: create locks the store, keeps the 5-key limit, stores only the hash, audits and e-mails; the key is returned once", async () => {
  const previous = process.env.EMAIL_ENCRYPTION_KEY;
  process.env.EMAIL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  try {
    const { createSellerApiKey, SellerApiPanelError } = await import("../lib/seller-api-panel");
    const { hashSellerApiSecret, parseSellerApiKey } = await import("../lib/seller-api-key");
    const { tx, log } = fakePanelTx({ liveKeys: 4 });
    const created = await createSellerApiKey(tx as never, { name: "1C", scopes: ["stock:write"], stockMode: "ON_HAND", months: 6, storeId: "store-1", actorUserId: "seller-1", pepper: PEPPER, now: NOW });
    const parsed = parseSellerApiKey(created.key)!;
    assert.match(log[0], /^SELECT "id" FROM "Store" WHERE "id" = \? FOR UPDATE \[store-1\]$/, "store lock first");
    assert.equal(log[1], "count live keys");
    const stored = JSON.parse(log[2].slice("create ".length));
    assert.equal(stored.secretHash, hashSellerApiSecret(parsed.secret, PEPPER));
    assert.equal(JSON.stringify(stored).includes(parsed.secret), false, "the secret is never stored");
    assert.equal(stored.expiresAt, "2027-06-11T10:00:00.000Z");
    assert.deepEqual(log.slice(3), ["audit SELLER_API_KEY_CREATED", "email SELLER_API_KEY_CREATED to seller@x.invalid"]);
    const full = fakePanelTx({ liveKeys: 5 });
    await assert.rejects(createSellerApiKey(full.tx as never, { name: "1C", scopes: ["stock:write"], stockMode: "ON_HAND", months: 6, storeId: "store-1", actorUserId: "seller-1", pepper: PEPPER, now: NOW }), (error) => error instanceof SellerApiPanelError && error.code === "LIMIT");
    assert.equal(full.log.some((line) => line.startsWith("create")), false);
  } finally {
    if (previous === undefined) delete process.env.EMAIL_ENCRYPTION_KEY; else process.env.EMAIL_ENCRYPTION_KEY = previous;
  }
});

test("panel: revoke is scoped to the store, compare-and-set, audited and e-mailed once; a second revoke writes nothing", async () => {
  const previous = process.env.EMAIL_ENCRYPTION_KEY;
  process.env.EMAIL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  try {
    const { revokeSellerApiKey, SellerApiPanelError } = await import("../lib/seller-api-panel");
    const first = fakePanelTx({ liveKeys: 1 });
    assert.equal(await revokeSellerApiKey(first.tx as never, { storeId: "store-1", keyId: "key-9", actorUserId: "seller-1", by: "SELLER" }), true);
    assert.match(first.log[0], /^find \{"id":"key-9","storeId":"store-1"\}$/);
    assert.match(first.log[1], /^revoke \{"id":"key-9","revokedAt":null\}$/);
    assert.deepEqual(first.log.slice(2), ["audit SELLER_API_KEY_REVOKED", "email SELLER_API_KEY_REVOKED to seller@x.invalid"]);
    const admin = fakePanelTx({ liveKeys: 1 });
    await revokeSellerApiKey(admin.tx as never, { keyId: "key-9", actorUserId: "admin-1", by: "ADMIN", reason: "Satıcı xahiş etdi" });
    assert.equal(admin.log[2], "audit ADMIN_SELLER_API_KEY_REVOKED");
    const again = fakePanelTx({ liveKeys: 0, keyRevoked: true });
    assert.equal(await revokeSellerApiKey(again.tx as never, { storeId: "store-1", keyId: "key-9", actorUserId: "seller-1", by: "SELLER" }), false);
    assert.equal(again.log.some((line) => line.startsWith("audit") || line.startsWith("email")), false);
    const other = fakePanelTx({ liveKeys: 1 });
    await assert.rejects(revokeSellerApiKey(other.tx as never, { storeId: "store-1", keyId: "key-of-another-store", actorUserId: "seller-1", by: "SELLER" }), (error) => error instanceof SellerApiPanelError && error.code === "NOT_FOUND");
  } finally {
    if (previous === undefined) delete process.env.EMAIL_ENCRYPTION_KEY; else process.env.EMAIL_ENCRYPTION_KEY = previous;
  }
});

test("e-mails: T16 subject, data line and T17 advice; never the key itself", async () => {
  const { buildTransactionalEmail, EMAIL_TEMPLATES } = await import("../lib/email-templates");
  assert.ok((EMAIL_TEMPLATES as readonly string[]).includes("SELLER_API_KEY_CREATED") && (EMAIL_TEMPLATES as readonly string[]).includes("SELLER_API_KEY_REVOKED"));
  const created = buildTransactionalEmail("SELLER_API_KEY_CREATED", { storeName: "Mağaza", keyName: "1C anbar", keyLabel: "bgt_live_abcdefghij_…" }, "from@example.test", "to@example.test", "id");
  assert.equal(created.subject, "BAGATI: mağazanız üçün yeni API açarı yaradıldı");
  assert.equal(created.text, "Mağaza · 1C anbar · bgt_live_abcdefghij_…\n\nƏgər bunu siz etməmisinizsə, dərhal panelə daxil olub açarı ləğv edin və şifrənizi dəyişin.");
  const revoked = buildTransactionalEmail("SELLER_API_KEY_REVOKED", { storeName: "Mağaza\r\nBcc: x", keyName: "1C", keyLabel: "bgt_live_abcdefghij_…" }, "from@example.test", "to@example.test", "id");
  assert.equal(revoked.subject, "BAGATI: API açarı ləğv edildi");
  assert.doesNotMatch(String(revoked.text), /\r|\nBcc/, "no header injection through the store name");
  assert.doesNotMatch(read("lib/seller-api-panel.ts"), /payload: \{[^}]*key: /, "the payload never carries the key");
});

test("audit labels: T15 and A8", async () => {
  const { auditActionLabel } = await import("../lib/audit-action-labels");
  assert.deepEqual(["SELLER_API_KEY_CREATED", "SELLER_API_KEY_REVOKED", "ADMIN_SELLER_API_KEY_REVOKED", "ADMIN_SELLER_API_DISABLED", "ADMIN_SELLER_API_ENABLED"].map(auditActionLabel),
    ["API açarı yaradıldı", "API açarı ləğv edildi (satıcı)", "API açarı ləğv edildi (admin)", "Satıcı API söndürüldü", "Satıcı API açıldı"]);
});

test("admin: switch is serialized, a no-op when already set, written with an audit row and the reason", async () => {
  const { setSellerApiEnabled, adminReason } = await import("../lib/seller-api-admin");
  const log: string[] = [];
  let stored: { value: unknown; version: number } | null = null;
  const tx = {
    // Only $executeRaw: pg_advisory_xact_lock returns void, which $queryRaw cannot read (5433 browser run, P2010).
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => { log.push(`${strings.join("?")} [${values.join(",")}]`); return 1; },
    siteSetting: {
      findUnique: async () => stored,
      upsert: async ({ create, update }: { create: { value: unknown }; update: { value: unknown } }) => { log.push(`upsert ${JSON.stringify(stored ? update.value : create.value)}`); stored = { value: stored ? update.value : create.value, version: (stored?.version ?? 0) + 1 }; },
    },
    auditLog: { create: async ({ data }: { data: { action: string; metadata: { reason: string } } }) => { log.push(`audit ${data.action} ${data.metadata.reason}`); } },
  };
  assert.equal(await setSellerApiEnabled(tx as never, { enabled: false, adminId: "a1", reason: "Gecə yoxlaması" }), false, "no row = already OFF");
  assert.equal(await setSellerApiEnabled(tx as never, { enabled: true, adminId: "a1", reason: "Pilot mağaza üçün" }), true);
  assert.equal(await setSellerApiEnabled(tx as never, { enabled: false, adminId: "a1", reason: "Təcili dayandırma" }), true);
  assert.deepEqual(log.filter((line) => !line.startsWith("SELECT")), ["upsert true", "audit ADMIN_SELLER_API_ENABLED Pilot mağaza üçün", "upsert false", "audit ADMIN_SELLER_API_DISABLED Təcili dayandırma"]);
  assert.match(log[0], /pg_advisory_xact_lock\(hashtext\(\?\)\) \[sellerApi\.enabled\]/);
  assert.equal(adminReason("  qısa "), null);
  assert.equal(adminReason("səbəb yazdım"), "səbəb yazdım");
  assert.equal(adminReason("x".repeat(501)), null);
  assert.equal(adminReason(5), null);
});

test("routes: seller create re-checks the password before bcrypt-limit; admin routes need ADMIN + same origin + reason", () => {
  const create = read("app/api/vendor/[storeId]/api-keys/route.ts");
  assert.match(create, /requireStoreAccess\(storeId\)/);
  assert.match(create, /if \(account\.passwordAuthEnabled\) \{[\s\S]*checkCurrentPassword\(\{\s*consumeAttempt: \(\) => consumeAuthRateLimit\(sellerApiRateLimitKey\(`password-check:\$\{access\.user\.id\}`\)/);
  assert.match(create, /createSellerApiKey\(tx, \{ \.\.\.input, storeId: access\.storeId, actorUserId: access\.user\.id, pepper \}\)/, "the store comes from the session check, never from the body");
  assert.doesNotMatch(create, /console\./, "nothing is logged");
  const revoke = read("app/api/vendor/[storeId]/api-keys/[keyId]/revoke/route.ts");
  assert.match(revoke, /revokeSellerApiKey\(tx, \{ storeId: access\.storeId, keyId, actorUserId: access\.user\.id, by: "SELLER" \}\)/);
  for (const file of ["app/api/admin/seller-api/switch/route.ts", "app/api/admin/seller-api/keys/[keyId]/revoke/route.ts"]) {
    const source = read(file);
    assert.match(source, /const admin = await requireRole\("ADMIN"\);\s*if \(!admin\)/, file);
    assert.match(source, /const crossSite = csrfRejection\(request\);\s*if \(crossSite\) return crossSite;/, file);
    assert.match(source, /adminReason\(/, file);
  }
});

test("visibility (hard rule): menu item, page and notice N1 appear only with the switch on / a key / a live key", () => {
  const nav = read("components/vendor-navigation.tsx");
  assert.match(nav, /sellerApi = false \}/, "hidden by default");
  assert.match(nav, /&& \(path !== "api" \|\| sellerApi\)\)/);
  assert.match(read("app/vendor/[storeId]/layout.tsx"), /const sellerApiNav = await sellerApiNavVisible\(prisma, access\.storeId\);[\s\S]*sellerApi=\{sellerApiNav\} conversations=\{conversations\}\/>/);
  const panel = read("lib/seller-api-panel.ts");
  assert.match(panel, /if \(await readSellerApiEnabled\(db\)\) return true;\s*return \(await db\.sellerApiKey\.count\(\{ where: \{ storeId \} \}\)\) > 0;/);
  assert.match(read("app/vendor/[storeId]/api/page.tsx"), /if \(!\(await sellerApiNavVisible\(prisma, access\.storeId\)\)\) notFound\(\);/);
  const notice = read("components/seller-api-notice.tsx");
  assert.match(notice, /if \(!live\) return null;/);
  assert.match(notice, /SELLER_API_NOTICE_SECTIONS = \["inventory", "products", "imports"\] as const;/);
  assert.match(read("app/vendor/[storeId]/[section]/page.tsx"), /if\(\(SELLER_API_NOTICE_SECTIONS as readonly string\[\]\)\.includes\(section\)\)return <><SellerApiManualChangeNotice storeId=\{storeId\}\/><VendorSection/);
  assert.match(read("app/vendor/[storeId]/products/[productId]/page.tsx"), /<SellerApiManualChangeNotice storeId=\{storeId\}\/><VendorProductEditor/);
});

test("layout at 375 px (Stage B browser run): page grids shrink, the key table's box contains its sr-only label", () => {
  const keys = read("components/vendor-api-keys.tsx");
  assert.match(keys, /className="relative overflow-x-auto rounded-card border border-line bg-white" data-seller-api-key-list/, "the absolutely positioned sr-only header label stays inside the scroll box");
  assert.match(keys, /<span className="sr-only">\{T\.revoke\}<\/span>/);
  assert.match(keys, /className="grid min-w-0 grid-cols-\[minmax\(0,1fr\)\] gap-5" data-seller-api-keys/);
  assert.match(keys, /<td className="whitespace-nowrap px-3 py-3 text-right">/, "the revoke button never wraps");
  assert.match(read("app/vendor/[storeId]/api/page.tsx"), /className="mx-auto grid max-w-5xl grid-cols-\[minmax\(0,1fr\)\] gap-6" data-seller-api-page/);
});

test("routes: the seller API never reads the session (no cookies, no currentUser, no requireStoreAccess)", () => {
  const files = ["lib/seller-api-auth.ts", "lib/seller-api-route.ts", "lib/seller-api-http.ts", "lib/seller-api-key.ts"];
  if (existsSync(join(root, "app/api/seller/v1"))) {
    for (const name of readdirSync(join(root, "app/api/seller/v1"))) files.push(`app/api/seller/v1/${name}/route.ts`);
  }
  for (const file of files) assert.doesNotMatch(read(file), /cookies\(|currentUser|requireStoreAccess|requireRole|bagati_session|getSession/, file);
});
