/**
 * EPOINT-A: a store's Epoint ID (Store.epointSplitUser), entered by an admin only.
 * (a) validation and masking (pure); (b) storeCanReceiveOnlinePayment (pure, no callers);
 * (c) route handler: admin only, CSRF, id format, rate limit, body, format, not found, failure (in-memory deps);
 * (d) save / change / clear / unchanged: fields written, one audit row with masked values;
 * (e) wiring: route, store page, limiter scope; no seller-facing or customer-facing reader;
 * (f) texts: exactly the approved ones; (g) schema and migration.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { maskEpointSplitUser, parseEpointSplitUser, STORE_EPOINT_ID_TEXT, storeCanReceiveOnlinePayment } from "../lib/store-epoint-id";
import { ADMIN_STORE_EPOINT_ID_CODE, ADMIN_STORE_EPOINT_ID_RATE_LIMIT, handleStoreEpointId, setStoreEpointId, type StoreEpointIdRouteDeps } from "../lib/admin-store-epoint-id";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const exists = (path: string) => { try { statSync(join(root, path)); return true; } catch { return false; } };

const PURE = "lib/store-epoint-id.ts";
const LIB = "lib/admin-store-epoint-id.ts";
const ROUTE = "app/api/admin/stores/[storeId]/epoint-id/route.ts";
const FORM = "components/admin-store-epoint-id.tsx";
const STORE_PAGE = "app/admin/_sections/store-detail.tsx";
const MIGRATION = "prisma/migrations/20261130150000_store_epoint_split_user/migration.sql";

// ---------------------------------------------------------------- (a) validation and masking

test("(a) accepted: 'i' + 6-12 digits or 1-12 digits, trimmed; empty clears", () => {
  for (const value of ["i000000001", "i123456", "i123456789012", "1", "42", "123456789012"]) {
    assert.deepEqual(parseEpointSplitUser(value), { ok: true, value }, value);
  }
  assert.deepEqual(parseEpointSplitUser("  i000000001\t"), { ok: true, value: "i000000001" });
  assert.deepEqual(parseEpointSplitUser(" 77 "), { ok: true, value: "77" });
  for (const empty of ["", "   ", "\n", null]) assert.deepEqual(parseEpointSplitUser(empty), { ok: true, value: null });
});

test("(a) refused, never corrected: wrong prefix, case, length, inner spaces, signs, other types", () => {
  const refused: unknown[] = [
    "i12345", "i1234567890123", "1234567890123", "I000000001", "x000000001", "ii000000001", "i 000000001", "i00000000a",
    "i000000001;", "-5", "+5", "1.5", "1e3", "١٢٣", "i000000001\n1", "0x10", "i", "abc",
    undefined, 5, 0, true, {}, [], ["i000000001"],
  ];
  for (const value of refused) assert.deepEqual(parseEpointSplitUser(value), { ok: false }, String(value));
});

test("(a) masking keeps only the last 3 characters; short values are fully hidden", () => {
  assert.equal(maskEpointSplitUser("i000000001"), "i••••••001");
  assert.equal(maskEpointSplitUser("123456789012"), "•••••••••012");
  assert.equal(maskEpointSplitUser("12345"), "••345");
  assert.equal(maskEpointSplitUser("1234"), "••••");
  assert.equal(maskEpointSplitUser("7"), "•");
  assert.equal(maskEpointSplitUser(null), null);
  assert.equal(maskEpointSplitUser(""), null);
  for (const value of ["i000000001", "123456789012", "i123456"]) {
    const masked = maskEpointSplitUser(value)!;
    assert.equal(masked.length, value.length);
    assert.notEqual(masked, value);
  }
});

// ---------------------------------------------------------------- (b) helper

test("(b) storeCanReceiveOnlinePayment: true only when a well-formed ID is set", () => {
  assert.equal(storeCanReceiveOnlinePayment({ epointSplitUser: "i000000001" }), true);
  assert.equal(storeCanReceiveOnlinePayment({ epointSplitUser: "42" }), true);
  for (const store of [null, undefined, {}, { epointSplitUser: null }, { epointSplitUser: "" }, { epointSplitUser: "  " }, { epointSplitUser: "bad" }, { epointSplitUser: "i12" }]) {
    assert.equal(storeCanReceiveOnlinePayment(store), false, JSON.stringify(store));
  }
});

// ---------------------------------------------------------------- in-memory world

type StoreRow = { id: string; epointSplitUser: string | null; epointSplitUserSetAt: Date | null; epointSplitUserSetById: string | null };
function world(initial: Partial<StoreRow> = {}) {
  const stores = new Map<string, StoreRow>([
    ["store-1", { id: "store-1", epointSplitUser: null, epointSplitUserSetAt: null, epointSplitUserSetById: null, ...initial }],
    ["store-2", { id: "store-2", epointSplitUser: "i222222222", epointSplitUserSetAt: new Date(0), epointSplitUserSetById: "admin-0" }],
  ]);
  const audits: Array<Record<string, unknown>> = [];
  const calls: string[] = [];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => { calls.push(strings.join("?")); return []; },
    store: {
      findUnique: async ({ where }: { where: { id: string } }) => { const row = stores.get(where.id); return row ? { id: row.id, epointSplitUser: row.epointSplitUser } : null; },
      update: async ({ where, data }: { where: { id: string }; data: Partial<StoreRow> }) => { calls.push("update"); Object.assign(stores.get(where.id)!, data); return stores.get(where.id); },
    },
    auditLog: { create: async ({ data }: { data: Record<string, unknown> }) => { calls.push("audit"); audits.push(data); return data; } },
  };
  return { tx, stores, audits, calls };
}

function deps(over: Partial<StoreEpointIdRouteDeps> & { tx?: unknown; json?: unknown } = {}) {
  const log = { transactions: 0, bodies: 0 };
  const d: StoreEpointIdRouteDeps = {
    requireAdmin: async () => ({ id: "admin-1" }),
    csrf: () => null,
    allow: () => true,
    body: async () => { log.bodies++; return { ok: true, value: "json" in over ? over.json : { value: "i000000001" } }; },
    transaction: async (fn) => { log.transactions++; return fn(over.tx); },
    ...over,
  };
  return { d, log };
}
const json = async (response: Response) => await response.json() as Record<string, unknown>;

// ---------------------------------------------------------------- (c) route handler

test("(c) not an admin (signed out, customer, seller) -> 403, nothing is read or written", async () => {
  const w = world();
  const { d, log } = deps({ requireAdmin: async () => null, tx: w.tx });
  const response = await handleStoreEpointId("store-1", d);
  assert.equal(response.status, 403);
  assert.equal((await json(response)).error, "İcazə yoxdur");
  assert.deepEqual([log.bodies, log.transactions, w.audits.length], [0, 0, 0]);
  assert.equal(w.stores.get("store-1")!.epointSplitUser, null);
  // The route asks for the ADMIN role only (a seller or customer session gives null there).
  assert.match(read(ROUTE), /requireAdmin: \(\) => requireRole\("ADMIN"\)/);
  assert.equal(read(ROUTE).match(/requireRole\(/g)?.length, 1);
});

test("(c) CSRF rejection, invalid id and rate limit stop before the body and the transaction", async () => {
  const rejected = new Response(null, { status: 403 });
  const csrf = deps({ csrf: () => rejected });
  assert.equal(await handleStoreEpointId("store-1", csrf.d), rejected);
  const bad = deps();
  for (const id of ["", "a b", "../x", "x".repeat(65)]) assert.equal((await handleStoreEpointId(id, bad.d)).status, 422);
  const limited = deps({ allow: () => false });
  const response = await handleStoreEpointId("store-1", limited.d);
  assert.equal(response.status, 429);
  assert.equal((await json(response)).code, "RATE_LIMITED");
  assert.deepEqual([csrf.log, bad.log, limited.log], [{ transactions: 0, bodies: 0 }, { transactions: 0, bodies: 0 }, { transactions: 0, bodies: 0 }]);
  assert.deepEqual(ADMIN_STORE_EPOINT_ID_RATE_LIMIT, { limit: 20, windowMs: 60_000 });
});

test("(c) an oversized or broken body is answered by the route's ready response", async () => {
  const tooLarge = new Response(null, { status: 413 });
  const { d, log } = deps({ body: async () => ({ ok: false, response: tooLarge }) });
  assert.equal(await handleStoreEpointId("store-1", d), tooLarge);
  assert.equal(log.transactions, 0);
});

test("(c) a wrong format or a missing value -> 422 with the approved error, nothing written", async () => {
  const w = world();
  for (const body of [{ value: "i12" }, { value: "I000000001" }, { value: 5 }, {}, [], null, "i000000001", { other: "i000000001" }]) {
    const { d, log } = deps({ json: body, tx: w.tx });
    const response = await handleStoreEpointId("store-1", d);
    assert.equal(response.status, 422, JSON.stringify(body));
    assert.deepEqual(await json(response), { error: "Epoint ID formatı yanlışdır.", code: "EPOINT_ID_INVALID" });
    assert.equal(log.transactions, 0);
  }
  assert.deepEqual([w.audits.length, w.stores.get("store-1")!.epointSplitUser], [0, null]);
});

test("(c) unknown store -> 404; a failing transaction -> the existing error text", async () => {
  const w = world();
  const missing = await handleStoreEpointId("store-404", deps({ tx: w.tx }).d);
  assert.equal(missing.status, 404);
  assert.equal((await json(missing)).error, "Mağaza tapılmadı");
  assert.equal(w.audits.length, 0);
  const failing = await handleStoreEpointId("store-1", deps({ transaction: async () => { throw new Error("P2028"); } }).d);
  assert.equal(failing.status, 500);
  assert.equal((await json(failing)).error, "Yadda saxlamaq alınmadı.");
});

// ---------------------------------------------------------------- (d) save, change, clear

test("(d) save: row locked first, fields written, one audit row with masked values, approved success text", async () => {
  const w = world();
  const response = await handleStoreEpointId("store-1", deps({ json: { value: "  i000000001 " }, tx: w.tx }).d);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await json(response), { ok: true, value: "i000000001", message: "Epoint ID yadda saxlandı." });
  const row = w.stores.get("store-1")!;
  assert.equal(row.epointSplitUser, "i000000001");
  assert.equal(row.epointSplitUserSetById, "admin-1");
  assert.ok(row.epointSplitUserSetAt instanceof Date);
  assert.match(w.calls[0], /FROM "Store" WHERE "id" = \? FOR UPDATE/);
  assert.deepEqual(w.calls.slice(1), ["update", "audit"]);
  assert.deepEqual(w.audits, [{
    actorId: "admin-1", action: "ADMIN_STORE_EPOINT_ID", entityType: "Store", entityId: "store-1",
    metadata: { previous: null, next: "i••••••001", cleared: false },
  }]);
  assert.equal(ADMIN_STORE_EPOINT_ID_CODE, "ADMIN_STORE_EPOINT_ID");
  // Another store is never touched (no unique constraint: the same ID may be saved on a seller's second store).
  assert.equal(w.stores.get("store-2")!.epointSplitUser, "i222222222");
  const second = await handleStoreEpointId("store-2", deps({ json: { value: "i000000001" }, tx: w.tx }).d);
  assert.equal(second.status, 200);
  assert.equal(w.stores.get("store-2")!.epointSplitUser, "i000000001");
});

test("(d) change: the audit row holds the old and the new value, both masked, never in full", async () => {
  const w = world({ epointSplitUser: "i111111111", epointSplitUserSetAt: new Date(0), epointSplitUserSetById: "admin-0" });
  const now = new Date("2026-11-30T10:00:00.000Z");
  const outcome = await setStoreEpointId(w.tx, { storeId: "store-1", adminId: "admin-1", value: "987654321" }, now);
  assert.deepEqual(outcome, { kind: "SAVED", value: "987654321" });
  assert.deepEqual(w.stores.get("store-1"), { id: "store-1", epointSplitUser: "987654321", epointSplitUserSetAt: now, epointSplitUserSetById: "admin-1" });
  assert.deepEqual(w.audits[0].metadata, { previous: "i••••••111", next: "••••••321", cleared: false });
  const text = JSON.stringify(w.audits);
  assert.ok(!text.includes("i111111111") && !text.includes("987654321"));
});

test("(d) clear: an empty value removes the ID and both 'set' fields, audited, approved cleared text", async () => {
  for (const value of ["", "   ", null]) {
    const w = world({ epointSplitUser: "i111111111", epointSplitUserSetAt: new Date(0), epointSplitUserSetById: "admin-0" });
    const response = await handleStoreEpointId("store-1", deps({ json: { value }, tx: w.tx }).d);
    assert.equal(response.status, 200);
    assert.deepEqual(await json(response), { ok: true, value: null, message: "Epoint ID silindi." });
    assert.deepEqual(w.stores.get("store-1"), { id: "store-1", epointSplitUser: null, epointSplitUserSetAt: null, epointSplitUserSetById: null });
    assert.deepEqual(w.audits.map((row) => [row.action, row.metadata]), [["ADMIN_STORE_EPOINT_ID", { previous: "i••••••111", next: null, cleared: true }]]);
    assert.equal(storeCanReceiveOnlinePayment(w.stores.get("store-1")), false);
  }
});

test("(d) saving the same value again (or clearing an empty one) writes nothing and no audit row", async () => {
  const w = world({ epointSplitUser: "i111111111", epointSplitUserSetAt: new Date(0), epointSplitUserSetById: "admin-0" });
  assert.deepEqual(await setStoreEpointId(w.tx, { storeId: "store-1", adminId: "admin-1", value: "i111111111" }), { kind: "UNCHANGED", value: "i111111111" });
  assert.equal(w.stores.get("store-1")!.epointSplitUserSetById, "admin-0");
  const empty = world();
  const response = await handleStoreEpointId("store-1", deps({ json: { value: "" }, tx: empty.tx }).d);
  assert.deepEqual(await json(response), { ok: true, value: null, message: "Epoint ID silindi." });
  assert.deepEqual([w.audits.length, empty.audits.length, w.calls.includes("update"), empty.calls.includes("update")], [0, 0, false, false]);
});

// ---------------------------------------------------------------- (e) wiring and scope

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(join(root, path)).isDirectory()) return name === "node_modules" ? [] : sourceFiles(path);
    return /\.(ts|tsx|js|mjs)$/.test(name) ? [path] : [];
  });
}

test("(e) route: POST only, capped body, per-admin limiter scope, CSRF, one transaction", () => {
  const route = read(ROUTE);
  assert.deepEqual([...route.matchAll(/export async function (\w+)/g)].map((m) => m[1]), ["POST"]);
  assert.match(route, /csrf: \(\) => csrfRejection\(request\)/);
  assert.match(route, /allowAdminRequest\("admin-store-epoint-id", adminId, request\.headers, ADMIN_STORE_EPOINT_ID_RATE_LIMIT\)/);
  assert.match(route, /readJsonCapped\(request, JSON_BODY_LIMITS\.small\)/);
  assert.match(route, /bodyTooLargeResponse\(error\)/);
  assert.match(route, /prisma\.\$transaction\(/);
  // EPOINT-F appended two more scopes (admin-payment-check, admin-payment-refunded) after this one.
  assert.match(read("lib/admin-request-limit.ts"), /\| "admin-store-epoint-id"(?: \| "[a-z-]+")*, adminId/);
  // The route path is under /api/admin, which the middleware CSRF check and the private no-store rule already cover.
  assert.ok(exists(ROUTE));
});

test("(e) store page shows the form once; the form posts to the route and confirms before every write", () => {
  const page = read(STORE_PAGE);
  assert.equal(page.match(/<AdminStoreEpointId storeId=\{store\.id\} value=\{store\.epointSplitUser\}\/>/g)?.length, 1);
  assert.match(page, /freeDeliveryThreshold:true,epointSplitUser:true,city:/);
  const form = read(FORM);
  assert.match(form, /^"use client";/);
  assert.match(form, /fetch\(`\/api\/admin\/stores\/\$\{encodeURIComponent\(storeId\)\}\/epoint-id`, \{ method: "POST"/);
  assert.match(form, /\{dialog\}/);
  assert.match(form, /if \(!await confirm\(\{ message: `\$\{TEXT\.label\}: \$\{parsed\.value\}`, confirmLabel: TEXT\.save \}\)\) return;\s*await send\(parsed\.value\);/);
  assert.match(form, /if \(!await confirm\(\{ message: `\$\{TEXT\.label\}: \$\{saved\}`, confirmLabel: TEXT\.clear, danger: true \}\)\) return;\s*await send\(null\);/);
  assert.equal(form.match(/await send\(/g)?.length, 2, "no write without a confirm step");
});

test("(e) nothing else reads the field: no seller, customer, checkout, order, payment or delivery code", () => {
  // EPOINT-B3: three more readers. Order creation snapshots the ID on the Payment (route + row builder), and the split
  // start validates that snapshot. Still no seller or customer page, no checkout page and no delivery code.
  // ADMIN-TODAY-1: the admin dashboard counts stores WITHOUT an ID (filter `epointSplitUser: null`; the value is never read).
  // EPOINT-HARDEN-1 (G8): the checkout asks (Epoint on only) whether a store's goods would be payable online, with the
  // order-time rule; it uses the ID only as "present and well formed" and never shows or logs it.
  const allowed = new Set([PURE, LIB, ROUTE, FORM, STORE_PAGE, "app/api/orders/route.ts", "lib/payments/store-order-payments.ts", "lib/payments/epoint-split.ts", "lib/admin-today-queue.ts", "lib/payments/checkout-online-payable.ts"]);
  const readers = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib"), "middleware.ts", "instrumentation.ts", "public/sw.js"]
    .filter((path) => /epointSplitUser|lib\/store-epoint-id|storeCanReceiveOnlinePayment|AdminStoreEpointId/.test(read(path)));
  assert.deepEqual(readers.filter((path) => !allowed.has(path)), []);
  // The helper has no caller yet (only its definition and this test).
  const callers = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib")].filter((path) => path !== PURE && /storeCanReceiveOnlinePayment/.test(read(path)));
  assert.deepEqual(callers, []);
  // The pure module is safe for the browser bundle: no server imports.
  assert.doesNotMatch(read(PURE), /^import /m);
  // The full value is never logged.
  for (const path of [PURE, LIB, ROUTE, FORM]) assert.doesNotMatch(read(path), /console\./, path);
});

// ---------------------------------------------------------------- (f) texts

test("(f) texts are exactly the approved ones; the form adds no other new text", () => {
  assert.deepEqual(STORE_EPOINT_ID_TEXT, {
    label: "Epoint satıcı ID",
    hint: "Satıcının Epoint hesabının açıq açarı. Nümunə: i000000001",
    save: "Yadda saxla",
    clear: "Təmizlə",
    saved: "Epoint ID yadda saxlandı.",
    cleared: "Epoint ID silindi.",
    invalid: "Epoint ID formatı yanlışdır.",
  });
  const form = read(FORM).replace(/\/\*[\s\S]*?\*\//g, "");
  // String literals with letters in the form: only texts that already exist in the admin panel.
  const EXISTING = new Set(["Yadda saxlamaq alınmadı.", "Gözləyin…"]);
  const TECHNICAL = /^(use client|react|next\/navigation|@\/[\w/.-]+|POST|Content-Type|application\/json|success|error|Enter|text|off|primary|secondary|admin-store-epoint-id(-hint)?|mt-3|[a-z0-9:\[\]\/.-]+( [a-z0-9:\[\]\/.-]+)*|)$/;
  const literals = [...form.matchAll(/"([^"\n]*)"/g)].map((m) => m[1]).filter((text) => !TECHNICAL.test(text));
  assert.deepEqual(literals.filter((text) => !EXISTING.has(text)), []);
  for (const text of EXISTING) assert.ok(read("components/admin-voen-panel.tsx").includes(text) || read("components/admin-store-publish-drafts.tsx").includes(text), text);
  // No bare JSX text: everything visible comes from TEXT or the result.
  const jsx = form.slice(form.indexOf("return <section"));
  assert.doesNotMatch(jsx.replace(/\{[^{}]*\}/g, ""), />\s*[A-Za-zƏəÖöÜüĞğİıŞşÇç][^<]*</);
  assert.doesNotMatch(jsx, /aria-label="|title="|alt="|placeholder="/);
  // Route answers: the approved error plus existing admin route texts.
  const lib = read(LIB).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const answers = [...lib.matchAll(/error: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(answers, ["İcazə yoxdur", "Mağaza identifikatoru yanlışdır", "Mağaza tapılmadı", "Yadda saxlamaq alınmadı."]);
  for (const text of ["İcazə yoxdur", "Mağaza identifikatoru yanlışdır", "Mağaza tapılmadı"]) assert.ok(read("lib/admin-store-publish-drafts.ts").includes(text), text);
});

// ---------------------------------------------------------------- (g) schema and migration

test("(g) schema: three optional fields on Store, no unique constraint, no index", () => {
  const schema = read("prisma/schema.prisma");
  const store = schema.slice(schema.indexOf("model Store {"), schema.indexOf("model StoreComplimentaryEntitlement {"));
  assert.match(store, /\n\s+epointSplitUser +String\? +@db\.VarChar\(32\)\r?\n/);
  assert.match(store, /\n\s+epointSplitUserSetAt +DateTime\?\r?\n/);
  assert.match(store, /\n\s+epointSplitUserSetById +String\?\r?\n/);
  assert.doesNotMatch(store, /epointSplitUser[^\n]*@unique/);
  assert.doesNotMatch(store, /@@(?:unique|index)\(\[[^\]]*epointSplitUser/);
  assert.equal(schema.match(/epointSplitUser\w* +/g)?.length, 3, "the field exists on Store only");
});

test("(g) migration: additive, idempotent, LF, sorts last, matches the reviewed copy (sha256)", () => {
  const sql = read(MIGRATION);
  assert.ok(!sql.includes("\r"), "LF line endings");
  const statements = sql.replace(/^--.*$/gm, "").split(";").map((part) => part.trim()).filter(Boolean);
  assert.deepEqual(statements, [
    'ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "epointSplitUser" VARCHAR(32)',
    'ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "epointSplitUserSetAt" TIMESTAMP(3)',
    'ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "epointSplitUserSetById" TEXT',
  ]);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ""), /\b(DROP|DELETE|UPDATE|TRUNCATE|NOT NULL|DEFAULT|UNIQUE|INDEX|REFERENCES)\b/);
  assert.equal(createHash("sha256").update(readFileSync(join(root, MIGRATION))).digest("hex"), "f9203e35ea16a3e7f805e997c3bd287a82b8bcb42e5a1f36a6c1b19686733b27");
  const folders = readdirSync(join(root, "prisma/migrations")).filter((name) => /^\d{14}_/.test(name)).sort();
  const index = folders.indexOf("20261130150000_store_epoint_split_user");
  assert.equal(folders[index - 1], "20261130120000_push_subscription", "it sorts right after the previous migration");
});
