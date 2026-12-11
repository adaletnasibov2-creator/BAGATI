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

test("routes: the seller API never reads the session (no cookies, no currentUser, no requireStoreAccess)", () => {
  const files = ["lib/seller-api-auth.ts", "lib/seller-api-route.ts", "lib/seller-api-http.ts", "lib/seller-api-key.ts"];
  if (existsSync(join(root, "app/api/seller/v1"))) {
    for (const name of readdirSync(join(root, "app/api/seller/v1"))) files.push(`app/api/seller/v1/${name}/route.ts`);
  }
  for (const file of files) assert.doesNotMatch(read(file), /cookies\(|currentUser|requireStoreAccess|requireRole|bagati_session|getSession/, file);
});
