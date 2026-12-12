/**
 * PUSH-1: seller Web Push. DB-free: in-memory repo, fake sender (no push service is ever contacted), the service
 * worker run in a vm sandbox, and source pins for the hooks (after the commit, never awaited).
 */
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { isAllowedPushEndpoint, handleSellerPushSubscribe, handleSellerPushUnsubscribe, savePushSubscription, scheduleSellerPush,
  SELLER_PUSH_MAX_DEVICES, SELLER_PUSH_MAX_FAILURES, SELLER_PUSH_TEXT, sellerMessagePushMessage, sellerOrderPushMessage, sellerPushPayload,
  sellerPushTopic, sendSellerPush, type PushRepo, type PushSender, type SellerPushRouteDeps, type StoredPushSubscription } from "../lib/seller-push";
import { sellerPushConfig } from "../lib/push-config";
import { messageEmailEventKey } from "../lib/messaging";

const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");

// ---- fixtures -----------------------------------------------------------------------------------------------------

function vapid() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pub = publicKey.export({ format: "jwk" }), priv = privateKey.export({ format: "jwk" });
  return {
    VAPID_PUBLIC_KEY: Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, "base64url"), Buffer.from(pub.y!, "base64url")]).toString("base64url"),
    VAPID_PRIVATE_KEY: priv.d!,
    VAPID_SUBJECT: "mailto:info@example.az",
  };
}
const ENV = vapid();
const CONFIG = sellerPushConfig(ENV)!;
const p256dh = () => Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString("base64url");
const auth = () => randomBytes(16).toString("base64url");
const FCM = (n: number | string) => `https://fcm.googleapis.com/fcm/send/device-${n}`;
const enc = (value: string) => `enc(${value})`;
const dec = (value: string) => { const m = /^enc\((.*)\)$/.exec(value); if (!m) throw new Error("bad"); return m[1]; };

class MemoryRepo implements PushRepo {
  rows: (StoredPushSubscription & { storeId: string; userAgent: string | null; lastSuccessAt: Date | null })[] = [];
  private clock = 0;
  private seq = 0;
  async upsertByEndpoint(input: Parameters<PushRepo["upsertByEndpoint"]>[0]) {
    this.clock += 1;
    const existing = this.rows.find((row) => row.endpoint === input.endpoint);
    if (existing) Object.assign(existing, { userId: input.userId, storeId: input.storeId, p256dh: input.p256dh, auth: input.auth, userAgent: input.userAgent, failureCount: 0, updatedAt: new Date(this.clock) });
    else this.rows.push({ id: `sub${++this.seq}`, ...input, failureCount: 0, updatedAt: new Date(this.clock), lastSuccessAt: null });
  }
  async listByUser(userId: string) { return this.rows.filter((row) => row.userId === userId).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).map((row) => ({ ...row })); }
  async deleteByIds(ids: string[]) { this.rows = this.rows.filter((row) => !ids.includes(row.id)); }
  async deleteByEndpointForUser(userId: string, endpoint: string) { const before = this.rows.length; this.rows = this.rows.filter((row) => !(row.userId === userId && row.endpoint === endpoint)); return before - this.rows.length; }
  async markSuccess(id: string, at: Date) { const row = this.rows.find((r) => r.id === id); if (row) { row.lastSuccessAt = at; row.failureCount = 0; } }
  async markFailure(id: string) { const row = this.rows.find((r) => r.id === id); if (!row) throw new Error("gone"); row.failureCount += 1; return row.failureCount; }
}

const body = (value: unknown) => async () => ({ ok: true as const, value });
function routeDeps(repo: MemoryRepo, over: Partial<SellerPushRouteDeps> = {}): SellerPushRouteDeps {
  return {
    enabled: true,
    requireSeller: async () => ({ user: { id: "seller1" }, storeId: "store1" }),
    signedIn: async () => true,
    allow: async () => true,
    readBody: body({ endpoint: FCM(1), keys: { p256dh: p256dh(), auth: auth() } }),
    userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/131",
    repo,
    encrypt: enc,
    ...over,
  };
}

// ---- config -------------------------------------------------------------------------------------------------------

test("feature OFF unless all three VAPID settings are present and well-formed", () => {
  assert.deepEqual(sellerPushConfig(ENV), { publicKey: ENV.VAPID_PUBLIC_KEY, privateKey: ENV.VAPID_PRIVATE_KEY, subject: ENV.VAPID_SUBJECT });
  assert.equal(sellerPushConfig({}), null);
  for (const key of Object.keys(ENV) as (keyof typeof ENV)[]) {
    assert.equal(sellerPushConfig({ ...ENV, [key]: undefined }), null, `${key} missing`);
    assert.equal(sellerPushConfig({ ...ENV, [key]: "  " }), null, `${key} blank`);
  }
  assert.equal(sellerPushConfig({ ...ENV, VAPID_SUBJECT: "https://shopbagati.com" }), null, "mailto only");
  assert.equal(sellerPushConfig({ ...ENV, VAPID_PUBLIC_KEY: ENV.VAPID_PUBLIC_KEY.slice(1) }), null, "65-byte key");
  assert.equal(sellerPushConfig({ ...ENV, VAPID_PRIVATE_KEY: `${ENV.VAPID_PRIVATE_KEY}==` }), null, "base64url without padding");
  assert.equal(sellerPushConfig({ ...ENV, VAPID_PRIVATE_KEY: randomBytes(31).toString("base64url") }), null, "32-byte private key");
});

test("the key script prints keys that the config accepts, and writes no file", async () => {
  const source = read("scripts/generate-vapid-keys.mjs");
  assert.doesNotMatch(source, /writeFile|appendFile|createWriteStream|fetch\(|https?\.request/);
  const { execFileSync } = await import("node:child_process");
  const out = execFileSync(process.execPath, [resolve(root, "scripts/generate-vapid-keys.mjs")], { encoding: "utf8" });
  const env = Object.fromEntries(out.trim().split("\n").map((line) => line.split(/=([\s\S]*)/).slice(0, 2)));
  assert.ok(sellerPushConfig({ ...env, VAPID_SUBJECT: "mailto:a@b.az" }));
});

// ---- validation ---------------------------------------------------------------------------------------------------

test("endpoint: https on a known push service only (no SSRF to any host)", () => {
  for (const ok of [FCM("abc"), "https://web.push.apple.com/QGuQ", "https://updates.push.services.mozilla.com/wpush/v2/gAAA", "https://wns2-par02p.notify.windows.com/w/?token=AQE"]) assert.ok(isAllowedPushEndpoint(ok), ok);
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/x", "https://fcm.googleapis.com:8443/fcm/send/x", "https://user:pw@fcm.googleapis.com/x",
    "https://evil.example/fcm.googleapis.com", "https://fcm.googleapis.com.evil.example/x", "https://push.apple.com/x", "https://xpush.apple.com/x",
    "https://127.0.0.1/x", "https://localhost/x", "javascript:alert(1)", "", `${FCM("x")}${"a".repeat(1024)}`,
  ]) assert.equal(isAllowedPushEndpoint(bad), false, bad);
});

test("subscribe: http endpoint, bad keys and oversize values are rejected with 422 and nothing is stored", async () => {
  const cases: unknown[] = [
    { endpoint: "http://fcm.googleapis.com/fcm/send/1", keys: { p256dh: p256dh(), auth: auth() } },
    { endpoint: "https://example.com/push", keys: { p256dh: p256dh(), auth: auth() } },
    { endpoint: FCM(1), keys: { p256dh: "not base64!", auth: auth() } },
    { endpoint: FCM(1), keys: { p256dh: Buffer.concat([Buffer.from([2]), randomBytes(64)]).toString("base64url"), auth: auth() } },
    { endpoint: FCM(1), keys: { p256dh: randomBytes(65).toString("base64"), auth: auth() } },
    { endpoint: FCM(1), keys: { p256dh: p256dh(), auth: randomBytes(15).toString("base64url") } },
    { endpoint: FCM(1), keys: { p256dh: p256dh(), auth: "A".repeat(5000) } },
    { endpoint: FCM("x".repeat(2000)), keys: { p256dh: p256dh(), auth: auth() } },
    { endpoint: FCM(1) }, null, "text", [],
  ];
  for (const value of cases) {
    const repo = new MemoryRepo();
    const response = await handleSellerPushSubscribe(routeDeps(repo, { readBody: body(value) }));
    assert.equal(response.status, 422, JSON.stringify(value)?.slice(0, 80));
    assert.equal(repo.rows.length, 0);
  }
  // A body over the cap: the route's own 413 passes through untouched.
  const tooLarge = new Response("{}", { status: 413 });
  assert.equal(await handleSellerPushSubscribe(routeDeps(new MemoryRepo(), { readBody: async () => ({ ok: false, response: tooLarge }) })), tooLarge);
});

test("subscribe: OFF = 404 before anything; signed out 401; other store 404; rate limit 429", async () => {
  const repo = new MemoryRepo();
  let calls = 0;
  const counting = { requireSeller: async () => { calls += 1; return null; } };
  assert.equal((await handleSellerPushSubscribe(routeDeps(repo, { enabled: false, ...counting }))).status, 404);
  assert.equal((await handleSellerPushUnsubscribe(routeDeps(repo, { enabled: false, ...counting }))).status, 404);
  assert.equal(calls, 0, "no session read while OFF");
  assert.equal((await handleSellerPushSubscribe(routeDeps(repo, { requireSeller: async () => null, signedIn: async () => false }))).status, 401);
  assert.equal((await handleSellerPushSubscribe(routeDeps(repo, { requireSeller: async () => null, signedIn: async () => true }))).status, 404, "owner only");
  let read = 0;
  const limited = await handleSellerPushSubscribe(routeDeps(repo, { allow: async () => false, readBody: async () => { read += 1; return { ok: true, value: {} }; } }));
  assert.equal(limited.status, 429);
  assert.equal(read, 0, "limit checked before the body is read");
  assert.equal(repo.rows.length, 0);
});

test("subscribe: keys stored encrypted, same endpoint = one row (upsert), owner/store/user agent updated", async () => {
  const repo = new MemoryRepo();
  const keys = { p256dh: p256dh(), auth: auth() };
  const ok = await handleSellerPushSubscribe(routeDeps(repo, { readBody: body({ endpoint: FCM(1), keys }), userAgent: `Agent\n${"x".repeat(400)}` }));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal(repo.rows.length, 1);
  assert.equal(repo.rows[0].p256dh, enc(keys.p256dh));
  assert.equal(repo.rows[0].auth, enc(keys.auth));
  assert.equal(repo.rows[0].userAgent?.length, 160);
  assert.doesNotMatch(repo.rows[0].userAgent!, /\n/);
  // Same device again (new keys, other store panel): still one row.
  const again = { p256dh: p256dh(), auth: auth() };
  await handleSellerPushSubscribe(routeDeps(repo, { readBody: body({ endpoint: FCM(1), keys: again }), requireSeller: async () => ({ user: { id: "seller1" }, storeId: "store2" }) }));
  assert.equal(repo.rows.length, 1);
  assert.equal(repo.rows[0].p256dh, enc(again.p256dh));
  assert.equal(repo.rows[0].storeId, "store2");
});

test(`device cap: at most ${SELLER_PUSH_MAX_DEVICES} per user, the least recently registered goes; other users untouched`, async () => {
  const repo = new MemoryRepo();
  await savePushSubscription(repo, { userId: "other", storeId: "s9", endpoint: FCM("other"), p256dh: p256dh(), auth: auth(), userAgent: null }, enc);
  for (let i = 1; i <= 7; i += 1) await savePushSubscription(repo, { userId: "seller1", storeId: "store1", endpoint: FCM(i), p256dh: p256dh(), auth: auth(), userAgent: null }, enc);
  const mine = await repo.listByUser("seller1");
  assert.deepEqual(mine.map((row) => row.endpoint).sort(), [3, 4, 5, 6, 7].map(FCM).sort());
  assert.equal((await repo.listByUser("other")).length, 1);
  // Re-registering an old device refreshes it, so it is not the one dropped next.
  await savePushSubscription(repo, { userId: "seller1", storeId: "store1", endpoint: FCM(3), p256dh: p256dh(), auth: auth(), userAgent: null }, enc);
  await savePushSubscription(repo, { userId: "seller1", storeId: "store1", endpoint: FCM(8), p256dh: p256dh(), auth: auth(), userAgent: null }, enc);
  assert.deepEqual((await repo.listByUser("seller1")).map((row) => row.endpoint).sort(), [3, 5, 6, 7, 8].map(FCM).sort());
});

test("unsubscribe: removes only the caller's own row; unknown endpoint is fine", async () => {
  const repo = new MemoryRepo();
  await savePushSubscription(repo, { userId: "seller1", storeId: "store1", endpoint: FCM(1), p256dh: p256dh(), auth: auth(), userAgent: null }, enc);
  await savePushSubscription(repo, { userId: "seller2", storeId: "store2", endpoint: FCM(2), p256dh: p256dh(), auth: auth(), userAgent: null }, enc);
  assert.equal((await handleSellerPushUnsubscribe(routeDeps(repo, { readBody: body({ endpoint: FCM(2) }) }))).status, 200);
  assert.equal(repo.rows.length, 2, "another seller's device stays");
  assert.equal((await handleSellerPushUnsubscribe(routeDeps(repo, { readBody: body({ endpoint: FCM(1) }) }))).status, 200);
  assert.deepEqual(repo.rows.map((row) => row.userId), ["seller2"]);
  assert.equal((await handleSellerPushUnsubscribe(routeDeps(repo, { readBody: body({ endpoint: FCM(1) }) }))).status, 200);
  assert.equal((await handleSellerPushUnsubscribe(routeDeps(repo, { readBody: body({ endpoint: 5 }) }))).status, 422);
});

// ---- payload ------------------------------------------------------------------------------------------------------

test("payload: exactly { title, body, url, tag } with fixed texts and a seller path, no personal data", () => {
  const order = sellerOrderPushMessage("store1", "so123");
  assert.deepEqual(order, { title: "Yeni sifariş", body: "Sifarişlər bölməsinə baxın.", url: "/vendor/store1/orders", tag: "seller-new-order:so123" });
  assert.deepEqual(JSON.parse(sellerPushPayload(order)), order);
  assert.deepEqual(Object.keys(JSON.parse(sellerPushPayload(order))), ["title", "body", "url", "tag"]);
  const at = new Date("2026-11-30T10:07:00Z");
  const key = messageEmailEventKey("conv1", "STORE", at);
  const message = sellerMessagePushMessage("store1", "conv1", key);
  assert.deepEqual(message, { title: "Yeni müştəri mesajı", body: "Mesajlar bölməsinə baxın.", url: "/vendor/store1/messages/conv1", tag: key });
  assert.equal(message.tag, messageEmailEventKey("conv1", "STORE", new Date("2026-11-30T10:14:59Z")), "same 15-minute window = same tag");
  assert.deepEqual(SELLER_PUSH_TEXT, { orderTitle: "Yeni sifariş", orderBody: "Sifarişlər bölməsinə baxın.", messageTitle: "Yeni müştəri mesajı", messageBody: "Mesajlar bölməsinə baxın." });
  // The builders take ids only: there is no parameter through which a name, phone, address, product or amount could enter.
  assert.equal(sellerOrderPushMessage.length, 2);
  assert.equal(sellerMessagePushMessage.length, 3);
  assert.match(sellerPushTopic("seller-new-order:so123"), /^[A-Za-z0-9_-]{32}$/);
});

// ---- sending ------------------------------------------------------------------------------------------------------

async function seeded(count = 2) {
  const repo = new MemoryRepo();
  for (let i = 1; i <= count; i += 1) await savePushSubscription(repo, { userId: "seller1", storeId: "store1", endpoint: FCM(i), p256dh: p256dh(), auth: auth(), userAgent: null }, enc);
  return repo;
}
const statusError = (statusCode: number) => Object.assign(new Error(`push ${statusCode}`), { statusCode });

test("send: every device of the store owner gets the exact payload, decrypted keys and VAPID options", async () => {
  const repo = await seeded(2);
  const calls: Parameters<PushSender>[] = [];
  const result = await sendSellerPush({ config: CONFIG, repo, findOwner: async (storeId) => (storeId === "store1" ? "seller1" : null), decrypt: dec, send: async (...args) => { calls.push(args); return { statusCode: 201 }; }, now: () => new Date(5) },
    "store1", sellerOrderPushMessage("store1", "so1"));
  assert.deepEqual(result, { sent: 2, removed: 0, failed: 0 });
  assert.equal(calls.length, 2);
  for (const [subscription, payload, options] of calls) {
    assert.ok(subscription.endpoint.startsWith("https://fcm.googleapis.com/"));
    assert.doesNotMatch(subscription.keys.p256dh, /^enc\(/);
    assert.equal(payload, JSON.stringify({ title: "Yeni sifariş", body: "Sifarişlər bölməsinə baxın.", url: "/vendor/store1/orders", tag: "seller-new-order:so1" }));
    assert.deepEqual(options, { TTL: 86400, urgency: "high", topic: sellerPushTopic("seller-new-order:so1"), timeout: 5000, vapidDetails: { subject: CONFIG.subject, publicKey: CONFIG.publicKey, privateKey: CONFIG.privateKey } });
  }
  assert.ok(repo.rows.every((row) => row.lastSuccessAt?.getTime() === 5));
});

test("send: OFF (no config) does nothing at all; no active owner sends nothing", async () => {
  let touched = 0;
  const repo = await seeded(1);
  const spy = { findOwner: async () => { touched += 1; return "seller1"; }, send: async () => { touched += 1; return {}; } };
  assert.deepEqual(await sendSellerPush({ config: null, repo, decrypt: dec, ...spy }, "store1", sellerOrderPushMessage("store1", "so1")), { sent: 0, removed: 0, failed: 0, skipped: "OFF" });
  assert.equal(touched, 0);
  assert.deepEqual(await sendSellerPush({ config: CONFIG, repo, decrypt: dec, findOwner: async () => null, send: spy.send }, "store1", sellerOrderPushMessage("store1", "so1")), { sent: 0, removed: 0, failed: 0, skipped: "NO_OWNER" });
});

test("send: 404/410 delete the device; other failures count up and drop it after N in a row; undecryptable keys are dropped", async () => {
  for (const gone of [404, 410]) {
    const repo = await seeded(2);
    const result = await sendSellerPush({ config: CONFIG, repo, findOwner: async () => "seller1", decrypt: dec, send: async (sub) => { if (sub.endpoint === FCM(1)) throw statusError(gone); return {}; } }, "store1", sellerOrderPushMessage("store1", "so1"));
    assert.deepEqual(result, { sent: 1, removed: 1, failed: 0 });
    assert.deepEqual(repo.rows.map((row) => row.endpoint), [FCM(2)]);
  }
  const repo = await seeded(1);
  const failing = { config: CONFIG, repo, findOwner: async () => "seller1", decrypt: dec, send: async () => { throw statusError(500); } };
  for (let i = 1; i < SELLER_PUSH_MAX_FAILURES; i += 1) {
    assert.deepEqual(await sendSellerPush(failing, "store1", sellerOrderPushMessage("store1", `so${i}`)), { sent: 0, removed: 0, failed: 1 });
    assert.equal(repo.rows[0].failureCount, i);
  }
  assert.deepEqual(await sendSellerPush(failing, "store1", sellerOrderPushMessage("store1", "last")), { sent: 0, removed: 1, failed: 1 });
  assert.equal(repo.rows.length, 0);
  // A success resets the count.
  const healing = await seeded(1);
  await sendSellerPush({ ...failing, repo: healing }, "store1", sellerOrderPushMessage("store1", "a"));
  await sendSellerPush({ ...failing, repo: healing, send: async () => ({}) }, "store1", sellerOrderPushMessage("store1", "b"));
  assert.equal(healing.rows[0].failureCount, 0);
  // Keys that no longer decrypt (encryption key changed).
  const broken = await seeded(1);
  assert.deepEqual(await sendSellerPush({ ...failing, repo: broken, decrypt: () => { throw new Error("bad tag"); } }, "store1", sellerOrderPushMessage("store1", "c")), { sent: 0, removed: 1, failed: 0 });
  assert.equal(broken.rows.length, 0);
});

test("send never throws: failing repo, owner lookup, sender (sync or async) and a hanging push service", async () => {
  const message = sellerOrderPushMessage("store1", "so1");
  const repo = await seeded(1);
  const boom = () => { throw new Error("boom"); };
  assert.equal((await sendSellerPush({ config: CONFIG, repo, decrypt: dec, findOwner: async () => boom(), send: async () => ({}) }, "store1", message)).skipped, "ERROR");
  assert.equal((await sendSellerPush({ config: CONFIG, repo: { ...repo, listByUser: async () => boom() } as unknown as PushRepo, decrypt: dec, findOwner: async () => "seller1", send: async () => ({}) }, "store1", message)).skipped, "ERROR");
  assert.deepEqual(await sendSellerPush({ config: CONFIG, repo, decrypt: dec, findOwner: async () => "seller1", send: (() => boom()) as unknown as PushSender }, "store1", message), { sent: 0, removed: 0, failed: 1 });
  const brokenRepo = Object.assign(Object.create(MemoryRepo.prototype), repo, { markFailure: async () => boom(), markSuccess: async () => boom(), deleteByIds: async () => boom() });
  assert.deepEqual(await sendSellerPush({ config: CONFIG, repo: brokenRepo, decrypt: dec, findOwner: async () => "seller1", send: async () => { throw statusError(410); } }, "store1", message), { sent: 0, removed: 1, failed: 0 });
  const started = Date.now();
  const hanging = await sendSellerPush({ config: CONFIG, repo: await seeded(1), decrypt: dec, findOwner: async () => "seller1", send: () => new Promise(() => undefined), timeoutMs: 40 }, "store1", message);
  assert.deepEqual(hanging, { sent: 0, removed: 0, failed: 1 });
  assert.ok(Date.now() - started < 2000, "cut off by the timeout");
});

test("scheduleSellerPush returns at once and swallows every failure (caller never delayed or failed)", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    let started = false;
    const t0 = performance.now();
    scheduleSellerPush(() => { started = true; return new Promise(() => undefined); });
    scheduleSellerPush(() => Promise.reject(new Error("async boom")));
    scheduleSellerPush(() => { throw new Error("sync boom"); });
    assert.equal(started, false, "nothing runs before the caller continues");
    assert.ok(performance.now() - t0 < 50);
    await new Promise((done) => setImmediate(done));
    await new Promise((done) => setTimeout(done, 10));
    assert.equal(started, true);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

// ---- service worker -----------------------------------------------------------------------------------------------

function loadWorker() {
  const listeners: Record<string, (event: unknown) => void> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const focused: string[] = [];
  const windows: { url: string; focus: () => Promise<void> }[] = [];
  const self = {
    location: { origin: "https://shopbagati.com" },
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); } },
    clients: { matchAll: async () => windows, openWindow: async (url: string) => { opened.push(url); } },
    addEventListener: (type: string, fn: (event: unknown) => void) => { listeners[type] = fn; },
  };
  vm.runInNewContext(read("public/sw.js"), { self, URL });
  return { listeners, shown, opened, focused, windows };
}
async function fire(worker: ReturnType<typeof loadWorker>, type: string, event: Record<string, unknown>) {
  let pending: Promise<unknown> = Promise.resolve();
  worker.listeners[type]({ ...event, waitUntil: (p: Promise<unknown>) => { pending = p; } });
  await pending;
}

test("sw.js: only push + notificationclick; no fetch handler, no cache, no offline logic", () => {
  const worker = loadWorker();
  assert.deepEqual(Object.keys(worker.listeners).sort(), ["notificationclick", "push"]);
  const source = read("public/sw.js").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(source, /caches|fetch|importScripts|skipWaiting|clients\.claim|indexedDB|localStorage/);
});

test("sw.js: shows the payload; a click opens only an allow-listed seller path (else /vendor)", async () => {
  const worker = loadWorker();
  const payload = sellerOrderPushMessage("cmabc123", "so1");
  await fire(worker, "push", { data: { json: () => payload } });
  assert.equal(worker.shown[0].title, "Yeni sifariş");
  assert.deepEqual(JSON.parse(JSON.stringify(worker.shown[0].options)), { body: "Sifarişlər bölməsinə baxın.", tag: "seller-new-order:so1", icon: "/images/pwa/icon-192.png", data: { url: "/vendor/cmabc123/orders" } });
  await fire(worker, "push", { data: { json: () => { throw new SyntaxError("x"); } } });
  assert.equal(worker.shown[1].title, "BAGATI", "a broken payload still shows a notification (userVisibleOnly)");
  const click = async (url: unknown) => {
    const before = worker.opened.length;
    await fire(worker, "notificationclick", { notification: { close() {}, data: { url } } });
    return worker.opened.slice(before)[0];
  };
  assert.equal(await click("/vendor/cmabc123/orders"), "https://shopbagati.com/vendor/cmabc123/orders");
  assert.equal(await click("/vendor/cmabc123/messages/conv_1"), "https://shopbagati.com/vendor/cmabc123/messages/conv_1");
  for (const bad of ["https://evil.example/x", "//evil.example/x", "/vendor/a/../../admin", "/vendor/a/orders?x=1", "/admin", "javascript:alert(1)", "/vendor/a/messages", null]) {
    assert.equal(await click(bad), "https://shopbagati.com/vendor", String(bad));
  }
  // An open window on that page is focused instead of opening another one.
  let focusedUrl = "";
  worker.windows.push({ url: "https://shopbagati.com/vendor/cmabc123/orders", focus: async () => { focusedUrl = "yes"; } });
  assert.equal(await click("/vendor/cmabc123/orders"), undefined);
  assert.equal(focusedUrl, "yes");
});

// ---- wiring pins --------------------------------------------------------------------------------------------------

test("checkout: push is scheduled AFTER the commit, next to the seller e-mail, never awaited", () => {
  const route = read("app/api/orders/route.ts");
  const commit = route.indexOf("},{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted");
  const email = route.indexOf("void queueSellerNewOrderEmails(prisma,order as SellerOrderEmailOrder).catch(()=>undefined);");
  // EPOINT-HARDEN-1 addendum: both lines now carry "if(!sellerNoticeAtPayment)" (Epoint on: sent at payment instead).
  const push = route.indexOf("\n  if(!sellerNoticeAtPayment)scheduleNewOrderPushes(order as SellerOrderEmailOrder);");
  assert.ok(commit > 0 && email > commit && push > email, "after the transaction");
  assert.equal(route.match(/scheduleNewOrderPushes\(/g)?.length, 1);
  assert.doesNotMatch(route, /await scheduleNewOrderPushes|sendSellerPush/);
  const runtime = read("lib/seller-push-runtime.ts");
  assert.match(runtime, /export function scheduleNewOrderPushes\(order: \{ storeOrders\?: readonly \{ id: string; storeId: string \}\[\] \}\): void \{\n  try \{\n    const deps = runtimeDeps\(\);\n    if \(!deps\) return;/);
  assert.match(runtime, /scheduleSellerPush\(\(\) => sendSellerPush\(deps, storeOrder\.storeId, sellerOrderPushMessage\(storeOrder\.storeId, storeOrder\.id\)\)\);/);
  assert.match(runtime, /const webpush = \(await import\("web-push"\)\)\.default;/, "web-push loaded only when sending");
});

test("messages: only a customer's message, after the transaction, with the e-mail's time", () => {
  const service = read("lib/messaging-service.ts");
  assert.match(service, /    return \{ conversationId: conversation!\.id, messageId: message\.id, storeId: conversation!\.storeId, at: now \};\n  \}\);\n  \/\/ PUSH-1: committed; a customer's message tells the seller \(same `at` as the e-mail's 15-minute key\)\.\n  if \(input\.actor\.role === "CUSTOMER"\) announceStoreMessage\(input\.onStoreMessage,/);
  assert.match(service, /      return \{ conversationId: conversation\.id, messageId: message\.id, created: true \};\n    \}\);\n    \/\/ PUSH-1: committed; tell the seller \(same `now` as the e-mail's 15-minute key\)\.\n    announceStoreMessage\(ctx\.onStoreMessage, \{ storeId: input\.storeId, conversationId: started\.conversationId, at: now \}\);/);
  assert.equal(service.match(/onStoreMessage: ctx\.onStoreMessage/g)?.length, 2, "send + start race path");
  assert.match(service, /  if \(!hook\) return;\n  try \{ hook\(event\); \} catch \{ \/\* best effort \*\/ \}/);
  const routes = read("lib/messaging-routes.ts");
  assert.equal(routes.match(/onStoreMessage: scheduleStoreMessagePush/g)?.length, 2);
  assert.match(read("lib/seller-push-runtime.ts"), /const eventKey = messageEmailEventKey\(event\.conversationId, "STORE", event\.at\);/);
});

test("sw.js is served no-cache from the app; layout shows the control only with the VAPID key", () => {
  assert.match(read("next.config.ts"), /\{ source: "\/sw\.js", headers: \[\.\.\.headers, \{ key: "Cache-Control", value: "no-cache" \}\] \},\n      \{ source: "\/:path\*", headers \},/);
  const layout = read("app/vendor/[storeId]/layout.tsx");
  assert.match(layout, /const pushPublicKey = sellerPushConfig\(\)\?\.publicKey \?\? null;/);
  assert.match(layout, /<VendorOrderAlerts storeId=\{storeId\}\/>\n          \{pushPublicKey && <VendorPushControl storeId=\{storeId\} publicKey=\{pushPublicKey\}\/>\}/);
});

test("control: permission asked only inside the click handler; only the approved texts", () => {
  const source = read("components/vendor-push-control.tsx");
  const enable = source.slice(source.indexOf("async function enable()"), source.indexOf("async function disable()"));
  assert.equal(source.match(/requestPermission\(/g)?.length, 1);
  assert.match(enable, /Notification\.requestPermission\(\)/);
  assert.equal(source.match(/serviceWorker\.register\(/g)?.length, 1);
  assert.match(enable, /serviceWorker\.register\("\/sw\.js", \{ scope: "\/", updateViaCache: "none" \}\)/);
  assert.match(source, /if \(state === "idle"\) \{ void enable\(\); return; \}/);
  const texts = [...source.matchAll(/^ {2}(\w+): "([^"]+)",$/gm)].map((m) => m[2]);
  assert.deepEqual(texts, ["Telefona bildiriş ver", "Bildirişlər açıqdır", "Söndür", "Bu brauzer bildirişləri dəstəkləmir.",
    "Bildiriş icazəsi verilmədi. Telefonun brauzer ayarlarından icazə verə bilərsiniz.", "iPhone-da əvvəlcə saytı Ana ekrana əlavə edin."]);
  // No other Azerbaijani/English words in JSX text, aria-labels, titles, alt or placeholders.
  const jsx = source.slice(source.indexOf("return <div ref={wrapper}"));
  assert.doesNotMatch(jsx, /aria-label="|title="|alt="|placeholder="/);
  assert.doesNotMatch(jsx.replace(/\{[^{}]*\}/g, ""), />\s*[A-Za-zƏəÖöÜüĞğİıŞşÇç][^<]*</);
});

test("migration is additive and matches the model", () => {
  const sql = read("prisma/migrations/20261130120000_push_subscription/migration.sql");
  assert.doesNotMatch(sql.replace(/^--.*$/gm, "").replace(/ON (?:DELETE|UPDATE) (?:CASCADE|SET NULL)/g, ""), /\b(DROP|DELETE|UPDATE|TRUNCATE|ALTER TABLE "(?!PushSubscription")[A-Za-z]+")/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "PushSubscription"/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_key" ON "PushSubscription"\("endpoint"\);/);
  assert.match(sql, /REFERENCES "User"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /REFERENCES "Store"\("id"\) ON DELETE SET NULL/);
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /model PushSubscription \{[\s\S]*endpoint +String +@unique @db\.VarChar\(1024\)[\s\S]*failureCount +Int +@default\(0\)/);
});
