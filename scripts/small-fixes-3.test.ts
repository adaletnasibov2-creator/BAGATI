/**
 * SMALL-FIXES-3 (2026-12-26): (1) a new product cannot be created twice, (2) the seller header numbers follow the seller,
 * (3) the address book speaks Azerbaijani and saves an address with empty optional fields, (4) the phone buy bar says "Tükənib".
 * The real routes run here with an in-memory stand-in for the database; everything that reaches lib/prisma is loaded after it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { before } from "node:test";
import { CONNECTION_ERROR_TEXT, requestErrorText } from "../lib/request-error-text";
import { createCountsLoader } from "../lib/vendor-counts-event";

process.env.SESSION_SECRET ??= "small-fixes-3-unit-test-secret-0123456789abcdef";
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

// ---- the stand-in database -------------------------------------------------------------------------------------------
type Where = Record<string, unknown>;
const jar = new Map<string, string>(), sessions: Record<string, unknown>[] = [], asked: { model: string; where: Where }[] = [], created: Where[] = [];
let orderQueries = 0;
const counter = (model: string, value: number) => ({ count: async ({ where }: { where: Where }) => { asked.push({ model, where }); return value; } });
const people: Record<string, object> = {
  seller: { id: "seller", email: "s@example.test", role: "VENDOR", emailVerifiedAt: new Date(), customerProfile: null, vendorProfile: { displayName: "Satıcı" }, adminTwoFactor: null },
  buyer: { id: "buyer", email: "b@example.test", role: "CUSTOMER", emailVerifiedAt: new Date(), customerProfile: null, vendorProfile: null, adminTwoFactor: null },
};
const models: Record<string, unknown> = {
  authSession: { create: async ({ data }: { data: object }) => { sessions.push({ revokedAt: null, createdAt: new Date(), lastSeenAt: new Date(), deviceHash: "known", ...data }); }, findUnique: async ({ where }: { where: { id: string } }) => sessions.find((row) => row.id === where.id) ?? null, updateMany: async () => ({ count: 0 }) },
  user: { findUnique: async ({ where }: { where: { id: string } }) => people[where.id] ?? null },
  store: { findFirst: async ({ where }: { where: { id: string; vendor: { userId: string } } }) => where.id === "s1" && where.vendor.userId === "seller" ? { id: "s1" } : null },
  notification: counter("notification", 3), storeInquiry: counter("storeInquiry", 2), conversation: counter("conversation", 1),
  city: { findFirst: async ({ where }: { where: { id: string } }) => where.id === "baku" ? { id: "baku" } : null },
  address: { findMany: async () => [], findFirst: async () => null, deleteMany: async () => ({ count: 0 }), updateMany: async () => ({ count: 0 }), create: async ({ data }: { data: Where }) => { created.push(data); return { id: "a1", ...data }; } },
};
const fake: Record<string, unknown> = new Proxy(models, { get: (target, name: string) =>
  name === "$transaction" ? async (work: (tx: unknown) => Promise<unknown>) => work(fake)
    : name === "$queryRaw" ? async () => { orderQueries += 1; return [{ count: 0, newestId: null, newestAt: null }]; }
      : target[name] ?? { findUnique: async () => null, findMany: async () => [], findFirst: async () => null } });

let alerts: typeof import("../app/api/vendor/[storeId]/order-alerts/route"), list: typeof import("../app/api/account/addresses/route"), one: typeof import("../app/api/account/addresses/[addressId]/route");
let NextRequestClass: typeof import("next/server").NextRequest;
const cookies: Record<string, string> = {};
before(async () => {
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  const nextHeaders = createRequire(__filename)("next/headers") as { cookies: unknown; headers: unknown };
  nextHeaders.cookies = async () => ({ get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined, getAll: () => [] });
  nextHeaders.headers = async () => new Headers({ host: "localhost" });
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, fake, "no real database client");
  const { createSession } = await import("../lib/auth");
  for (const id of ["seller", "buyer"]) cookies[id] = (await createSession(id)).value;
  ({ NextRequest: NextRequestClass } = await import("next/server"));
  alerts = await import("../app/api/vendor/[storeId]/order-alerts/route");
  list = await import("../app/api/account/addresses/route");
  one = await import("../app/api/account/addresses/[addressId]/route");
});
const signIn = (id: string | null) => { jar.clear(); if (id) jar.set("bagati_session", cookies[id]); };
const request = (path: string, method = "GET", body?: unknown) => new NextRequestClass(`http://localhost${path}`, { method, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });

// ---- 1: new product --------------------------------------------------------------------------------------------------
test("1 new product: locked from the request until the form leaves the screen; only an error unlocks", () => {
  const form = read("components/vendor-product-create-form.tsx");
  const submit = form.slice(form.indexOf("async function submit("), form.indexOf("const inlineError"));
  assert.match(submit, /event\.preventDefault\(\);\n\s+if \(sending\.current\) return;/, "before anything else");
  assert.match(submit, /sending\.current = true;\n\s+try \{\n\s+const response = await fetch\(/);
  const answered = submit.slice(submit.indexOf("await response.json()"));
  assert.equal(answered.match(/setBusy\(false\)/g)?.length, 1);
  assert.match(answered, /catch \(reason\) \{[^\n]*sending\.current = false; setBusy\(false\); \}/);
  assert.doesNotMatch(submit, /finally/, "a good save never unlocks");
});

// ---- 2: seller header numbers ----------------------------------------------------------------------------------------
test("2 counts answer: three numbers of the seller's own store, no order query, never cached", async () => {
  signIn("seller"); asked.length = 0; orderQueries = 0;
  const response = await alerts.GET(request("/api/vendor/s1/order-alerts?counts=1&after=2026-12-26T00:00:00.000Z"), { params: Promise.resolve({ storeId: "s1" }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  // Messaging is OFF here (no stored setting): null hides the "Söhbətlər" tab, and its count is not even asked.
  assert.deepEqual(await response.json(), { unread: 3, newInquiries: 2, conversations: null });
  assert.deepEqual(asked, [
    { model: "notification", where: { userId: "seller", OR: [{ storeId: "s1" }, { storeId: null }], readAt: null } },
    { model: "storeInquiry", where: { storeId: "s1", status: "NEW" } },
  ]);
  assert.equal(orderQueries, 0);
});

test("2 counts answer: another store 404, signed out 401, a customer 404, and nothing is counted", async () => {
  asked.length = 0;
  for (const [who, storeId, status] of [["seller", "s2", 404], [null, "s1", 401], ["buyer", "s1", 404]] as const) {
    signIn(who);
    assert.equal((await alerts.GET(request(`/api/vendor/${storeId}/order-alerts?counts=1`), { params: Promise.resolve({ storeId }) })).status, status, String(who));
  }
  assert.deepEqual(asked, []);
});

test("2 the order alert itself is as before: only ?after= asks the orders, never the three counts", async () => {
  signIn("seller"); asked.length = 0; orderQueries = 0;
  const ask = async (query: string) => Object.keys(await (await alerts.GET(request(`/api/vendor/s1/order-alerts${query}`), { params: Promise.resolve({ storeId: "s1" }) })).json());
  assert.deepEqual(await ask(""), ["count", "newestId", "newestAt", "serverTime"]);
  assert.equal(orderQueries, 0);
  assert.deepEqual(await ask(`?after=${new Date().toISOString()}`), ["count", "newestId", "newestAt", "serverTime"]);
  assert.equal(orderQueries, 1);
  assert.deepEqual(asked, []);
  assert.doesNotMatch(read("components/vendor-order-alerts.tsx"), /counts=1/, "the 30-second check never asks for them");
});

test("2 loader: one request at a time; calls in between share one more; an error does not stop it", async () => {
  const waiting: (() => void)[] = [];
  let started = 0;
  const load = createCountsLoader(() => { started += 1; return new Promise<void>((resolve, reject) => waiting.push(started === 1 ? () => reject(new Error("lost")) : resolve)); });
  const first = load();
  void load(); void load(); void load();
  assert.equal(started, 1);
  waiting.shift()!(); await settle();
  assert.equal(started, 2, "three calls = one more request");
  waiting.shift()!(); await first;
  assert.equal(started, 2);
  void load();
  assert.equal(started, 3, "free again");
});

test("2 wiring: no timer; asked after a move and after a read chat; the layout and the route count in one place", () => {
  const live = read("components/vendor-live-counts.tsx");
  assert.doesNotMatch(live, /setInterval|setTimeout/);
  assert.match(live, /if \(shownPath\.current === pathname\) return;/);
  assert.match(live, /value=\{fetched\?\.from === counts \? fetched\.value : counts\}/, "newer server numbers win");
  assert.match(read("components/conversation-thread.tsx"), /\.then\(\(response\) => \{ if \(response\.ok && viewerRole === "STORE"\) notifyVendorCountsChanged\(\); \}\)/);
  const layout = read("app/vendor/[storeId]/layout.tsx");
  assert.match(layout, /<VendorLiveCounts storeId=\{storeId\} counts=\{counts\}>/);
  for (const source of [layout, read("app/api/vendor/[storeId]/order-alerts/route.ts")]) assert.match(source, /vendorHeaderCounts\(access\.user\.id, access\.storeId\)/);
});

// ---- 3: address book -------------------------------------------------------------------------------------------------
const ADDRESS = { cityId: "baku", recipientName: "Aysel M", phone: "0501234567", line1: "Nizami 5" };
test("3 address API: the approved Azerbaijani texts, the same status codes", async () => {
  const context = { params: Promise.resolve({ addressId: "x" }) };
  const post = async (body: unknown) => list.POST(request("/api/account/addresses", "POST", body)), patch = async (body: unknown) => one.PATCH(request("/api/account/addresses/x", "PATCH", body), context), remove = async () => one.DELETE(request("/api/account/addresses/x", "DELETE"), context);
  const cases: [Response, number, string][] = [];
  signIn(null);
  for (const response of [await list.GET(), await post(ADDRESS), await patch(ADDRESS), await remove()]) cases.push([response, 401, "Giriş tələb olunur"]);
  signIn("buyer");
  cases.push([await post("{"), 400, "Yanlış JSON"], [await patch("{"), 400, "Yanlış JSON"]);
  cases.push([await post({ ...ADDRESS, line1: "x" }), 400, "Ünvan məlumatlarını yoxlayın"], [await patch({ line1: "x" }), 422, "Ünvan məlumatlarını yoxlayın"]);
  cases.push([await post({ ...ADDRESS, cityId: "gone" }), 400, "Aktiv şəhər tapılmadı"]);
  cases.push([await patch(ADDRESS), 404, "Ünvan tapılmadı"], [await remove(), 404, "Ünvan tapılmadı"]);
  for (const [response, status, text] of cases) assert.deepEqual([response.status, (await response.json()).error], [status, text]);
});

test("3 a new address without Etiket, Əlavə məlumat and Poçt indeksi is saved; the API rules are unchanged", async () => {
  signIn("buyer"); created.length = 0;
  // What the form sends now for a new address: JSON leaves undefined fields out.
  const response = await list.POST(request("/api/account/addresses", "POST", { ...ADDRESS, line2: undefined, label: undefined, postalCode: undefined, isDefault: false }));
  assert.equal(response.status, 201);
  assert.equal(created.length, 1);
  assert.equal((await list.POST(request("/api/account/addresses", "POST", { ...ADDRESS, label: null }))).status, 400, "null is still refused here: the form must not send it");
  const book = read("components/address-book-client.tsx");
  assert.match(book, /const empty=editing\?null:undefined;/);
  assert.match(book, /line2:line2\|\|empty,label:label\|\|empty,postalCode:postalCode\|\|empty,/);
});

test("3 no English is left in the account forms; the browser's own English becomes the connection text", () => {
  assert.equal(CONNECTION_ERROR_TEXT, "Bağlantı xətası. Yenidən cəhd edin.");
  assert.equal(requestErrorText(new TypeError("Failed to fetch"), "X"), CONNECTION_ERROR_TEXT);
  assert.equal(requestErrorText(new SyntaxError("Unexpected token '<'"), "X"), CONNECTION_ERROR_TEXT);
  assert.equal(requestErrorText(new Error("Ünvan tapılmadı"), "X"), "Ünvan tapılmadı", "the server's own text stays");
  assert.equal(requestErrorText("?", "X"), "X");
  for (const name of ["address-book-client", "profile-form", "password-change-form"]) {
    const source = read(`components/${name}.tsx`);
    assert.match(source, /setError\(requestErrorText\(/, name);
    assert.doesNotMatch(source, /reason\.message|err\.message|cause\.message|Could not|could not be/, name);
  }
  const book = read("components/address-book-client.tsx");
  for (const text of ["Ünvan saxlanılmadı.", "Əsas ünvan dəyişdirilmədi.", "Ünvan silinmədi."]) assert.equal(book.split(`"${text}"`).length, 3, text);
});

// ---- 4: phone buy bar ------------------------------------------------------------------------------------------------
test("4 phone buy bar: 'Tükənib' on the button when nothing can be bought; the buy flow and the laptop button are unchanged", () => {
  const box = read("components/product-variant-purchase.tsx");
  assert.match(box, /const barLabel = allSoldOut \|\| \(!hasVariants && stock < 1\) \? "Tükənib" : addLabel;/);
  assert.equal(box.match(/\{barLabel\}/g)?.length, 1);
  assert.match(box, /disabled=\{allSoldOut \|\| \(missingAxis === null && !canAdd\)\}[^\n]*GREY_WHEN_OFF\)\}><ShoppingBag aria-hidden="true" size=\{17\}\/>\{barLabel\}<\/button>/);
  assert.match(box, /disabled=\{!canAdd\}[^\n]*<ShoppingBag aria-hidden="true" size=\{18\}\/>\{addLabel\}<\/button>/);
});
