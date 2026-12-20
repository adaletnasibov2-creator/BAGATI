/**
 * SMALL-FIXES-1 part B (2026-12-20): the cart and the checkout summary show the products in the order they were added, and a change of
 * quantity never moves a line. The real cart API and the real checkout page run here with an in-memory stand-in for the database, which
 * does what PostgreSQL does without an ORDER BY: a changed row comes back last. Everything that reaches lib/prisma is loaded after it is set.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { before } from "node:test";
import { Prisma } from "@prisma/client";
import * as React from "react";
import { oldestFirst } from "../lib/cart-order";

(globalThis as { React?: typeof React }).React = React;
process.env.SESSION_SECRET ??= "cart-order-1-unit-test-secret-0123456789abcdef";
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

/** Ids like the real ones, in the order they were made. Only the 6th sign differs: i, k, m, q, x. Azerbaijani sorts them x, i, k, q, m. */
const IDS = ["i", "k", "m", "q", "x"].map((sign) => `cmxw5${sign}ag60004b7vwzps0sbzf`);
const NAMES = ["Birinci", "İkinci", "Üçüncü", "Dördüncü", "Beşinci"];
/** Products of two stores, mixed: the checkout shows them per store, the store of the oldest item first. */
const STORES = ["nar", "lale", "nar", "lale", "nar"];

const jar = new Map<string, string>();
const D = (value: number) => new Prisma.Decimal(value);
type Row = { id: string; cartId: string; productId: string; variantId: null; quantity: number; variant: null; product: Record<string, unknown> & { id: string; store: { id: string } } };
let rows: Row[] = [];
const product = (index: number) => ({
  id: `p${index}`, storeId: STORES[index], status: "ACTIVE", name: NAMES[index], sku: `S${index}`, price: D(10 + index), discountPrice: null, images: [], variants: [], promotionProducts: [],
  inventory: [{ id: `inv${index}`, productId: `p${index}`, variantId: null, quantity: 40, reserved: 0 }],
  store: { id: STORES[index], name: STORES[index], cityId: "baku", freeDeliveryThreshold: D(50), deliveryNote: null, city: { id: "baku", name: "Bakı" } },
});
const fresh = () => { rows = IDS.map((id, index) => ({ id, cartId: "cart", productId: `p${index}`, variantId: null, quantity: 1, variant: null, product: product(index) })); };
const storeRow = (id: string) => ({ id, status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: true, city: { isActive: true }, vendor: { voen: "1234567890", sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Ad", legalAddress: "Ünvan", user: { isActive: true } }, subscription: null, complimentaryEntitlements: [] });
const sessions: Record<string, unknown>[] = [];
const writes: string[] = [];
const models: Record<string, unknown> = {
  authSession: { create: async ({ data }: { data: object }) => { sessions.push({ revokedAt: null, createdAt: new Date(), lastSeenAt: new Date(), deviceHash: "known", ...data }); }, findUnique: async ({ where }: { where: { id: string } }) => sessions.find((row) => row.id === where.id) ?? null, updateMany: async () => ({ count: 0 }) },
  user: { findUnique: async () => ({ id: "buyer", email: "buyer@example.test", role: "CUSTOMER", isActive: true, emailVerifiedAt: new Date(), customerProfile: null, vendorProfile: null, adminTwoFactor: null }) },
  cart: { findUnique: async () => ({ id: "cart", userId: "buyer", updatedAt: new Date(0), items: rows }) },
  cartItem: {
    findFirst: async ({ where }: { where: { id: string } }) => rows.find((row) => row.id === where.id) ?? null,
    updateMany: async ({ where, data }: { where: { id: string }; data: { quantity: number } }) => {
      const row = rows.find((item) => item.id === where.id)!;
      rows = [...rows.filter((item) => item !== row), { ...row, ...data }]; // PostgreSQL writes a new version of the row at the end
      writes.push(`${where.id} ${JSON.stringify(data)}`);
      return { count: 1 };
    },
  },
  inventory: { findUnique: async () => ({ quantity: 40, reserved: 0 }) },
  store: { findMany: async () => ["nar", "lale"].map(storeRow) },
  address: { findMany: async () => [] },
  city: { findMany: async () => [{ id: "baku", name: "Bakı", slug: "baki" }] },
  customerProfile: { findUnique: async () => null },
  legalAcceptance: { findUnique: async () => ({ id: "yes" }) },
};
const fake: Record<string, unknown> = new Proxy(models, { get: (target, name: string) => name === "$transaction" ? async (work: (tx: unknown) => Promise<unknown>) => work(fake) : name === "$queryRawUnsafe" || name === "$queryRaw" ? async () => [] : target[name] });

let cart: typeof import("../app/api/cart/route"), line: typeof import("../app/api/cart/items/[itemId]/route"), NextRequestClass: typeof import("next/server").NextRequest;
let CheckoutPage: () => Promise<React.ReactElement>, CheckoutForm: unknown;
before(async () => {
  (globalThis as unknown as { prisma: unknown }).prisma = fake;
  const nextHeaders = createRequire(__filename)("next/headers") as { cookies: unknown; headers: unknown };
  nextHeaders.cookies = async () => ({ get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined, getAll: () => [] });
  nextHeaders.headers = async () => new Headers({ host: "localhost" });
  const { prisma } = await import("../lib/prisma");
  assert.equal(prisma as unknown, fake, "no real database client");
  const { createSession } = await import("../lib/auth");
  jar.set("bagati_session", (await createSession("buyer")).value);
  ({ NextRequest: NextRequestClass } = await import("next/server"));
  cart = await import("../app/api/cart/route");
  line = await import("../app/api/cart/items/[itemId]/route");
  CheckoutPage = (await import("../app/(customer)/checkout/page")).default as typeof CheckoutPage;
  ({ CheckoutForm } = await import("../components/checkout-form"));
});

type ApiItem = { id: string; quantity: number; effectivePrice: string };
const shown = async () => ((await (await cart.GET()).json()) as { cart: { items: ApiItem[] } }).cart.items;
const ids = (items: { id: string }[]) => items.map((item) => item.id);
async function setQuantity(id: string, quantity: number) {
  const request = new NextRequestClass(`http://localhost/api/cart/items/${id}`, { method: "PATCH", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ quantity }) });
  assert.equal((await line.PATCH(request, { params: Promise.resolve({ itemId: id }) })).status, 200);
}
/** The stores and items the checkout page hands to its form. */
async function checkout() {
  const find = (node: unknown): { props: { stores: { id: string; items: { id: string; quantity: number }[] }[]; total: number } } | null => {
    if (Array.isArray(node)) { for (const child of node) { const hit = find(child); if (hit) return hit; } return null; }
    if (!React.isValidElement<{ children?: unknown }>(node)) return null;
    return node.type === CheckoutForm ? node as never : find(node.props.children);
  };
  const form = find(await CheckoutPage());
  assert.ok(form, "the checkout form");
  return form.props;
}

test("the comparison is plain: signs as they are, never an alphabet", () => {
  const azerbaijani = [...IDS].sort(new Intl.Collator("az").compare);
  assert.notDeepEqual(azerbaijani, IDS, "these ids are only worth something if a language would sort them in another way");
  assert.deepEqual(azerbaijani.map((id) => id[5]), ["x", "i", "k", "q", "m"]);
  for (const mixed of [[4, 0, 3, 1, 2], [2, 1, 4, 3, 0], [0, 1, 2, 3, 4], [4, 3, 2, 1, 0]]) assert.deepEqual(ids(oldestFirst(mixed.map((index) => ({ id: IDS[index] })))), IDS);
  // Digits, then small letters (the signs of a cuid); the same time: the rest of the id decides.
  assert.deepEqual(ids(oldestFirst(["cz", "ca", "c9", "c0", "cx", "ci"].map((id) => ({ id })))), ["c0", "c9", "ca", "ci", "cx", "cz"]);
  const source = read("lib/cart-order.ts");
  assert.match(source, /\(a\.id < b\.id \? -1 : a\.id > b\.id \? 1 : 0\)/);
  assert.doesNotMatch(source.replace(/\/\*\*[\s\S]*?\*\//g, ""), /locale|Intl|Collator/i);
});

test("it returns a copy: the list and the items stay as they are", () => {
  const items = Object.freeze([{ id: "b", quantity: 2 }, { id: "a", quantity: 1 }].map((item) => Object.freeze(item)));
  const sorted = oldestFirst(items);
  assert.deepEqual(ids([...items]), ["b", "a"]);
  assert.equal(sorted[0], items[1]); assert.equal(sorted[1], items[0]);
  assert.deepEqual(oldestFirst([]), []);
});

test("cart API: added in a known order, twenty changes of quantity, the order stays and only the quantities change", async () => {
  fresh();
  assert.deepEqual(ids(await shown()), IDS);
  const wanted = IDS.map(() => 1);
  for (let step = 0; step < 20; step += 1) {
    const index = (step * 7 + 3) % 5; wanted[index] = 1 + (step * 3) % 9;
    await setQuantity(IDS[index], wanted[index]);
    assert.notDeepEqual(ids(rows), IDS, "the database itself hands them out in another order");
    const items = await shown();
    assert.deepEqual(ids(items), IDS, `after change ${step + 1}`);
    assert.deepEqual(items.map((item) => item.quantity), wanted);
  }
  assert.equal(writes.length, 20);
  assert.deepEqual((await shown()).map((item) => item.effectivePrice), ["10.00", "11.00", "12.00", "13.00", "14.00"]);
});

test("cart API: apart from the order, the answer is the same as before", async () => {
  fresh(); rows = [rows[3], rows[0], rows[4], rows[2], rows[1]];
  const answer = JSON.parse(JSON.stringify(await (await cart.GET()).json())) as { cart: { items: Record<string, unknown>[] } };
  assert.deepEqual(Object.keys(answer), ["cart"]);
  assert.deepEqual(Object.keys(answer.cart), ["id", "userId", "updatedAt", "items"]);
  for (const item of answer.cart.items) assert.deepEqual(Object.keys(item), ["id", "cartId", "productId", "variantId", "quantity", "variant", "product", "available", "effectivePrice", "effectiveBasePrice", "effectiveDiscount", "activePromotionName", "purchasable", "unavailableReason"]);
});

test("checkout summary: the same order per store, the store of the oldest item first, the same total", async () => {
  fresh();
  const first = await checkout();
  for (const [index, quantity] of [[0, 3], [3, 2], [1, 4], [0, 1], [2, 2]]) await setQuantity(IDS[index], quantity);
  rows = [...rows].reverse();
  const page = await checkout();
  for (const { stores } of [first, page]) assert.deepEqual(stores.map((store) => [store.id, ids(store.items)]), [["nar", [IDS[0], IDS[2], IDS[4]]], ["lale", [IDS[1], IDS[3]]]]);
  assert.deepEqual(page.stores.flatMap((store) => store.items.map((item) => item.quantity)), [1, 2, 1, 4, 2]);
  assert.equal(page.total, 10 + 2 * 12 + 14 + 4 * 11 + 2 * 13);
});

test("sorted where the customer sees the items, and nowhere else: the order code keeps its own order", () => {
  assert.equal(read("app/api/cart/route.ts").match(/oldestFirst\(/g)?.length, 1);
  assert.equal(read("app/(customer)/checkout/page.tsx").match(/oldestFirst\(/g)?.length, 1);
  const order = read("app/api/orders/route.ts");
  assert.doesNotMatch(order, /oldestFirst|cart-order/);
  assert.match(order, /normalized\.sort\(\(a:any,b:any\)=>a\.inventoryId\.localeCompare\(b\.inventoryId\)\);/);
  // Every place that reads the items of a cart. A new one must decide: shown to a customer (oldestFirst) or not.
  const found = execFileSync("git", ["grep", "-lE", "cart\\.findUnique\\(|cartItem\\.find(Many|First|Unique)\\("], { encoding: "utf8" }).split("\n").filter((path) => /^(app|lib|components)\//.test(path)).sort();
  assert.deepEqual(found, ["app/(customer)/checkout/page.tsx", "app/api/cart/items/[itemId]/route.ts", "app/api/cart/items/route.ts", "app/api/cart/route.ts", "app/api/orders/route.ts"]);
});
