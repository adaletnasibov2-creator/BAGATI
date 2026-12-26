/**
 * ADDRESS-FIX-1 (2026-12-26): a customer with at least one address has exactly one main address.
 * The real routes run on an in-memory stand-in for the database. Its row lock works like the real one for this purpose: the
 * second transaction that asks for the same User row waits until the first one has ended. Every call gives way to the others,
 * so two requests really mix. Everything that reaches lib/prisma is loaded after the stand-in is in place.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { before } from "node:test";

process.env.SESSION_SECRET ??= "address-fix-1-unit-test-secret-0123456789abcdef";
const read = (path: string) => readFileSync(path, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

// ---- the stand-in database -------------------------------------------------------------------------------------------
type Row = { id: string; userId: string; isDefault: boolean } & Record<string, unknown>;
type Where = { id?: string; userId?: string; isDefault?: boolean; NOT?: { id: string } };
let rows: Row[] = [], nextId = 0, locks: string[] = [], writesWithoutLock = 0;
const fits = (where: Where) => (row: Row) => (where.id === undefined || row.id === where.id) && (where.userId === undefined || row.userId === where.userId) && (where.isDefault === undefined || row.isDefault === where.isDefault) && row.id !== where.NOT?.id;
const addressModel = (mayWrite: () => boolean) => {
  const write = async () => { await turn(); if (!mayWrite()) writesWithoutLock += 1; };
  return {
    count: async ({ where }: { where: Where }) => { await turn(); return rows.filter(fits(where)).length; },
    findFirst: async ({ where }: { where: Where }) => { await turn(); return rows.find(fits(where)) ?? null; },
    findMany: async ({ where }: { where: Where }) => { await turn(); return rows.filter(fits(where)).map((row) => ({ ...row })); },
    create: async ({ data }: { data: Omit<Row, "id"> }) => { await write(); const row = { id: `c${String(++nextId).padStart(3, "0")}`, ...data } as Row; rows.push(row); return { ...row }; },
    update: async ({ where, data }: { where: Where; data: Partial<Row> }) => { await write(); const row = rows.find(fits(where)); if (!row) throw new Error("P2025"); Object.assign(row, data); return { ...row, city: { id: "baku", name: "Bakı" } }; },
    updateMany: async ({ where, data }: { where: Where; data: Partial<Row> }) => { await write(); const found = rows.filter(fits(where)); for (const row of found) Object.assign(row, data); return { count: found.length }; },
    deleteMany: async ({ where }: { where: Where }) => { await write(); const found = rows.filter(fits(where)); rows = rows.filter((row) => !found.includes(row)); return { count: found.length }; },
  };
};
const held = new Map<string, Promise<void>>();
async function transaction<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
  let release: (() => void) | null = null, lockedUser: string | null = null;
  const tx = {
    address: addressModel(() => lockedUser !== null),
    $queryRaw: async (sql: TemplateStringsArray, userId: string) => {
      assert.equal(sql.join("?"), 'SELECT "id" FROM "User" WHERE "id" = ? FOR UPDATE');
      while (held.has(userId)) await held.get(userId);
      held.set(userId, new Promise<void>((resolve) => { release = () => { held.delete(userId); resolve(); }; }));
      lockedUser = userId; locks.push(userId);
      return [{ id: userId }];
    },
  };
  try { return await work(tx); } finally { (release as (() => void) | null)?.(); }
}
const sessions: Record<string, unknown>[] = [];
const person = (id: string) => ({ id, email: `${id}@example.test`, role: "CUSTOMER", emailVerifiedAt: new Date(), customerProfile: null, vendorProfile: null, adminTwoFactor: null });
const models: Record<string, unknown> = {
  authSession: { create: async ({ data }: { data: object }) => { sessions.push({ revokedAt: null, createdAt: new Date(), lastSeenAt: new Date(), deviceHash: "known", ...data }); }, findUnique: async ({ where }: { where: { id: string } }) => sessions.find((row) => row.id === where.id) ?? null, updateMany: async () => ({ count: 0 }) },
  user: { findUnique: async ({ where }: { where: { id: string } }) => person(where.id) },
  city: { findFirst: async ({ where }: { where: { id: string } }) => where.id === "baku" ? { id: "baku" } : null },
  address: addressModel(() => false),
  $transaction: transaction,
};
const fake: Record<string, unknown> = new Proxy(models, { get: (target, name: string) => target[name] ?? { findUnique: async () => null, findMany: async () => [], findFirst: async () => null } });

let list: typeof import("../app/api/account/addresses/route"), one: typeof import("../app/api/account/addresses/[addressId]/route");
let NextRequestClass: typeof import("next/server").NextRequest;
let cookie = "";
before(async () => {
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  const nextHeaders = createRequire(__filename)("next/headers") as { cookies: unknown; headers: unknown };
  nextHeaders.cookies = async () => ({ get: (name: string) => name === "bagati_session" ? { name, value: cookie } : undefined, getAll: () => [] });
  nextHeaders.headers = async () => new Headers({ host: "localhost" });
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, fake, "no real database client");
  cookie = (await (await import("../lib/auth")).createSession("buyer")).value;
  ({ NextRequest: NextRequestClass } = await import("next/server"));
  list = await import("../app/api/account/addresses/route");
  one = await import("../app/api/account/addresses/[addressId]/route");
});

// ---- helpers ---------------------------------------------------------------------------------------------------------
type Answer = { status: number; body: { item?: Row; mainAddressId?: string | null; deleted?: boolean; error?: string } };
const ADDRESS = { cityId: "baku", recipientName: "Test Alıcı", phone: "0501234567", line1: "Nizami 5" };
const answer = async (response: Response): Promise<Answer> => ({ status: response.status, body: await response.json() });
const request = (path: string, method: string, body?: unknown) => new NextRequestClass(`http://localhost/api/account/addresses${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const context = (addressId: string) => ({ params: Promise.resolve({ addressId }) });
const add = async (more: object = {}) => answer(await list.POST(request("", "POST", { ...ADDRESS, ...more })));
const change = async (id: string, body: object) => answer(await one.PATCH(request(`/${id}`, "PATCH", body), context(id)));
const remove = async (id: string) => answer(await one.DELETE(request(`/${id}`, "DELETE"), context(id)));
const mains = (userId = "buyer") => rows.filter((row) => row.userId === userId && row.isDefault).map((row) => row.id);
/** Saved rows: a capital first letter marks a main address. The stand-in keeps this order, "newest" goes by id. */
const saved = (...ids: string[]) => {
  rows = ids.map((id) => ({ id: id.toLowerCase(), userId: "buyer", isDefault: id !== id.toLowerCase(), ...ADDRESS }));
  // Another customer: nothing here may ever change.
  rows.push({ id: "z9", userId: "other", isDefault: true, ...ADDRESS }, { id: "z8", userId: "other", isDefault: false, ...ADDRESS });
  nextId = 0; locks = []; writesWithoutLock = 0;
};
const after = (expected: string[]) => {
  assert.deepEqual(mains(), expected);
  assert.deepEqual(mains("other"), ["z9"], "another customer is untouched");
  assert.equal(writesWithoutLock, 0, "every write is inside a transaction that holds the lock");
  assert.ok(locks.every((id) => id === "buyer"));
};

// ---- the rule --------------------------------------------------------------------------------------------------------
test("create: the first address is the main one, whatever was sent", async () => {
  for (const more of [{}, { isDefault: false }, { isDefault: true }]) {
    saved();
    const { status, body } = await add(more);
    assert.deepEqual([status, body.item?.isDefault, body.mainAddressId], [201, true, "c001"]);
    after(["c001"]);
  }
});

test("create: a next address leaves the main one alone, unless it is sent as the main one", async () => {
  saved("A1", "a2");
  const plain = await add();
  assert.deepEqual([plain.status, plain.body.item?.isDefault, plain.body.mainAddressId], [201, false, "a1"]);
  after(["a1"]);
  const chosen = await add({ isDefault: true });
  assert.deepEqual([chosen.body.item?.isDefault, chosen.body.mainAddressId], [true, "c002"]);
  after(["c002"]);
});

test("set as main: exactly the chosen one", async () => {
  saved("A1", "a2", "a3");
  const { status, body } = await change("a2", { isDefault: true });
  assert.deepEqual([status, body.item?.isDefault, body.mainAddressId], [200, true, "a2"]);
  after(["a2"]);
});

test("edit: the other fields are saved; the tick removed from the main address leaves it the main one", async () => {
  saved("A1", "a2");
  const main = await change("a1", { line1: "Yeni ünvan 7", isDefault: false });
  assert.deepEqual([main.status, main.body.item?.isDefault, main.body.item?.line1, main.body.mainAddressId], [200, true, "Yeni ünvan 7", "a1"]);
  const other = await change("a2", { line1: "Nizami 9", isDefault: false });
  assert.deepEqual([other.body.item?.isDefault, other.body.item?.line1, other.body.mainAddressId], [false, "Nizami 9", "a1"]);
  after(["a1"]);
});

test("delete a non-main address: the main one stays, wherever it stands in the table (the reported bug)", async () => {
  for (const order of [["A1", "a2", "a3"], ["a2", "a3", "A1"], ["a3", "A1", "a2"]]) for (const id of ["a2", "a3"]) {
    saved(...order);
    const { status, body } = await remove(id);
    assert.deepEqual([status, body], [200, { deleted: true, mainAddressId: "a1" }]);
    after(["a1"]);
  }
});

test("delete the main address: the newest remaining one becomes the main one", async () => {
  for (const order of [["A2", "a1", "a3"], ["a3", "a1", "A2"], ["a1", "A2", "a3"]]) {
    saved(...order);
    assert.equal((await remove("a2")).body.mainAddressId, "a3");
    after(["a3"]);
  }
  // Ids are compared as plain signs, like in lib/cart-order.ts: an Azerbaijani alphabet would put x before i.
  saved("ax", "ai", "A1");
  assert.equal((await remove("a1")).body.mainAddressId, "ax");
});

test("delete the last address: none is left, and the next new one is the main one again", async () => {
  saved("A1");
  assert.deepEqual((await remove("a1")).body, { deleted: true, mainAddressId: null });
  after([]);
  assert.equal((await add()).body.mainAddressId, "c001");
  after(["c001"]);
});

test("another customer's address, or one that is gone: 404 and nothing changes", async () => {
  for (const id of ["z8", "z9", "gone"]) {
    saved("A1", "a2");
    for (const { status, body } of [await remove(id), await change(id, { isDefault: true })]) assert.deepEqual([status, body.error], [404, "Ünvan tapılmadı"]);
    assert.equal(rows.length, 4);
    after(["a1"]);
  }
});

// ---- old rows --------------------------------------------------------------------------------------------------------
test("old rows with two main addresses, or none, are put right by the next change", async () => {
  const cases: [string[], () => Promise<Answer>, string][] = [
    [["A1", "A2", "a3"], () => remove("a3"), "a2"], [["A1", "A2", "a3"], () => remove("a2"), "a1"], [["A1", "A2"], () => add(), "a2"],
    [["A1", "A2"], () => change("a1", { line1: "Nizami 6" }), "a2"], [["A1", "A2"], () => change("a1", { isDefault: true }), "a1"],
    [["a1", "a2", "a3"], () => remove("a3"), "a2"], [["a1", "a2"], () => add(), "a2"], [["a1", "a2"], () => change("a1", { line1: "Nizami 6" }), "a2"],
  ];
  for (const [ids, act, main] of cases) {
    saved(...ids);
    assert.equal((await act()).body.mainAddressId, main, ids.join());
    after([main]);
  }
});

// ---- two requests at the same time -----------------------------------------------------------------------------------
test("two requests at the same time still leave exactly one main address", async () => {
  const pairs: [string, string[], (() => Promise<Answer>)[]][] = [
    ["two first addresses", [], [() => add(), () => add()]],
    ["two new main addresses", ["A1"], [() => add({ isDefault: true }), () => add({ isDefault: true })]],
    ["two set as main", ["A1", "a2", "a3"], [() => change("a2", { isDefault: true }), () => change("a3", { isDefault: true })]],
    ["delete the main one + set another", ["A1", "a2", "a3"], [() => remove("a1"), () => change("a2", { isDefault: true })]],
    ["delete an address + set the same one", ["A1", "a2", "a3"], [() => remove("a2"), () => change("a2", { isDefault: true })]],
    ["delete the main one + a new main one", ["A1", "a2"], [() => remove("a1"), () => add({ isDefault: true })]],
    ["delete two", ["A1", "a2", "a3"], [() => remove("a1"), () => remove("a3")]],
  ];
  for (const [name, ids, acts] of pairs) for (const order of [acts, [...acts].reverse()]) {
    saved(...ids);
    const answers = await Promise.all(order.map((act) => act()));
    for (const { status } of answers) assert.ok([200, 201, 404].includes(status), `${name}: ${status}`);
    assert.equal(mains().length, 1, `${name}: ${mains().join()}`);
    after(mains());
  }
});

// ---- wiring ----------------------------------------------------------------------------------------------------------
test("the lock comes first in every transaction, and the page shows the server's choice", () => {
  const routes = [read("app/api/account/addresses/route.ts"), read("app/api/account/addresses/[addressId]/route.ts")].join("\n");
  assert.equal(routes.match(/\$transaction\(/g)?.length, 3);
  assert.equal(routes.match(/\$transaction\(async tx => \{\n\s+await lockAddressBook\(tx, user\.id\);/g)?.length, 3);
  assert.doesNotMatch(routes, /prisma\.address\.(create|update|delete|upsert)/, "no write outside a transaction");
  const book = read("components/address-book-client.tsx");
  assert.equal(book.match(/isDefault:row\.id===data\.mainAddressId/g)?.length, 2, "after a save and after a delete");
});
