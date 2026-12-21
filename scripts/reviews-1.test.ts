/**
 * REVIEWS-1: real reviews. Only the buyer of a received order line writes one, once; sellers can only read; only the
 * admin deletes. No database and no network: in-memory fakes and source checks (every module imported here is free of
 * lib/prisma). Public stars: scripts/reviews-1-stars.test.ts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createOrderItemReview, parseReviewInput, reviewAllowed, ReviewError } from "../lib/reviews";
import { REVIEW_TEXT } from "../lib/review-text";
import { OrderItemReview } from "../components/order-item-review";

(globalThis as { React?: typeof React }).React = React;
const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const render = (node: React.ReactElement) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: { refresh() {}, push() {}, replace() {}, prefetch() {}, back() {}, forward() {} } as never }, node));

// ------------------------------------------------------------------------------------------------ texts

test("texts: exactly the owner-approved wording", () => {
  assert.deepEqual(Object.entries(REVIEW_TEXT).map(([key, value]) => [key, typeof value === "function" ? (value as (...args: unknown[]) => string)(...(key === "star" ? [4] : ["4.6", 12])) : value]), [
    ["open", "Rəy yaz"], ["ratingLabel", "Qiymətiniz"], ["star", "4 ulduz"], ["commentLabel", "Rəyiniz (istəyə bağlı)"],
    ["note", "Rəyiniz hamıya görünəcək, adınız yazılmayacaq. Mağaza yalnız adınızı və soyadınızın ilk hərfini görür. Göndərdikdən sonra rəyi dəyişmək və ya silmək olmur."],
    ["submit", "Rəyi göndər"], ["sending", "Göndərilir…"], ["close", "Bağla"], ["sent", "Rəyiniz göndərildi. Təşəkkür edirik!"], ["own", "Sizin rəyiniz"], ["noComment", "Mətnsiz rəy"],
    ["ratingRequired", "Ulduz sayını seçin (1–5)."], ["commentTooLong", "Rəy ən çox 1000 simvol ola bilər."], ["commentInvalid", "Rəydə icazə verilməyən simvollar var."],
    ["notAllowed", "Rəyi yalnız çatdırılmış və ya “Təhvil aldım” ilə təsdiqlənmiş sifariş üçün yaza bilərsiniz."],
    ["alreadyReviewed", "Bu məhsula artıq rəy yazmısınız."], ["ownStore", "Öz mağazanızın məhsuluna rəy yaza bilməzsiniz."], ["failed", "Əməliyyat uğursuz oldu."],
    ["summary", "4.6 / 5 · 12 rəy"], ["summaryLabel", "5 ulduzdan 4.6, 12 rəy"], ["newestOnly", "Son 5 rəy göstərilir."],
    ["sellerNoReviewsYet", "Alıcılar məhsulu təhvil aldıqdan sonra rəy yaza bilər."],
  ]);
});

// ------------------------------------------------------------------------------------------------ input

test("input: whole stars 1-5 as a real number; optional plain text up to 1000 characters", () => {
  for (const rating of [1, 2, 3, 4, 5]) assert.deepEqual(parseReviewInput({ rating }), { ok: true, value: { rating, comment: null } });
  for (const rating of [0, 6, -1, 4.5, NaN, Infinity, "5", "", null, undefined, true, [5], { value: 5 }]) assert.deepEqual(parseReviewInput({ rating }), { ok: false, message: REVIEW_TEXT.ratingRequired }, String(rating));
  for (const body of [null, undefined, "x", 5, []]) assert.equal(parseReviewInput(body).ok, false);
  const comment = (value: unknown) => parseReviewInput({ rating: 5, comment: value });
  assert.deepEqual(comment("  Çox yaxşı \r\n\r\n\r\n\r\nməhsul  "), { ok: true, value: { rating: 5, comment: "Çox yaxşı\n\nməhsul" } });
  for (const empty of [null, undefined, "", "   \n\t "]) assert.deepEqual(comment(empty), { ok: true, value: { rating: 5, comment: null } });
  assert.equal(comment("ə".repeat(1000)).ok, true);
  assert.deepEqual(comment("ə".repeat(1001)), { ok: false, message: REVIEW_TEXT.commentTooLong });
  for (const bad of ["a\u0000b", "a\u001Bb", "a‮b", "a⁦b", 5, {}, ["x"]]) assert.deepEqual(comment(bad), { ok: false, message: REVIEW_TEXT.commentInvalid }, JSON.stringify(bad));
  // Extra fields of a body never reach the row (productId, userId, createdAt...).
  assert.deepEqual(parseReviewInput({ rating: 4, comment: "ok", userId: "x", productId: "y", createdAt: "z" }), { ok: true, value: { rating: 4, comment: "ok" } });
});

// ------------------------------------------------------------------------------------------------ who may review

const ORDER_STATUSES = [...read("prisma/schema.prisma").match(/enum OrderStatus \{([^}]*)\}/)![1].matchAll(/^\s*([A-Z_]+)/gm)].map((match) => match[1]);

test("allowed: DELIVERED or confirmed by the buyer; with Epoint on also this store order's own payment PAID", () => {
  assert.ok(ORDER_STATUSES.length >= 11);
  const confirmed = new Date();
  for (const status of ORDER_STATUSES) {
    assert.equal(reviewAllowed({ id: "so1", status, customerConfirmedAt: null }, [], false), status === "DELIVERED", status);
    assert.equal(reviewAllowed({ id: "so1", status, customerConfirmedAt: confirmed }, [], false), true, `${status} confirmed`);
  }
  const delivered = { id: "so1", status: "DELIVERED", customerConfirmedAt: confirmed };
  for (const status of ["PENDING", "AUTHORIZED", "FAILED", "REFUNDED", "PAID"]) {
    assert.equal(reviewAllowed(delivered, [{ status, storeOrderId: "so1" }], true), status === "PAID", `Epoint on, ${status}`);
    assert.equal(reviewAllowed(delivered, [{ status, storeOrderId: "so1" }], false), true, `Epoint off, ${status}`);
  }
  assert.equal(reviewAllowed(delivered, [{ status: "PAID", storeOrderId: "so2" }, { status: "PENDING", storeOrderId: "so1" }], true), false, "another store's payment never counts");
  assert.equal(reviewAllowed(delivered, [], true), false);
  assert.equal(reviewAllowed(delivered, [{ status: "PAID", storeOrderId: null }], true), true, "older whole-order payment");
  assert.equal(reviewAllowed({ id: "so1", status: "SHIPPED", customerConfirmedAt: null }, [{ status: "PAID", storeOrderId: "so1" }], true), false, "paid but not received");
});

// ------------------------------------------------------------------------------------------------ the write

type State = { status: string; confirmedAt: Date | null; ownerId: string; payments: { status: string; storeOrderId: string | null; providerReference: null }[]; reviewed: boolean; createError?: Error };
function fakeDb(state: State) {
  const calls: string[] = [], created: Record<string, unknown>[] = [];
  const tx = {
    order: { findFirst: async ({ where }: { where: { id: string; userId: string } }) => { calls.push("order"); return where.id === "o1" && where.userId === "buyer" ? { id: "o1" } : null; } },
    $queryRaw: async (parts: TemplateStringsArray) => { calls.push(parts.join("?")); return []; },
    orderItem: { findFirst: async ({ where }: { where: { id: string; storeOrder: { orderId: string } } }) => {
      calls.push("item");
      return where.id === "i1" && where.storeOrder.orderId === "o1"
        ? { id: "i1", productId: "p1", review: state.reviewed ? { id: "r0" } : null, storeOrder: { id: "so1", status: state.status, customerConfirmedAt: state.confirmedAt, store: { vendor: { userId: state.ownerId } }, order: { payments: state.payments } } }
        : null;
    } },
    review: { create: async ({ data }: { data: Record<string, unknown> }) => { calls.push("create"); if (state.createError) throw state.createError; created.push(data); state.reviewed = true; return { id: "r1", rating: data.rating, comment: data.comment }; } },
  };
  return { db: { $transaction: async (run: (value: typeof tx) => unknown) => run(tx) } as never, calls, created };
}
const base: State = { status: "DELIVERED", confirmedAt: null, ownerId: "seller", payments: [], reviewed: false };
const input = { customerId: "buyer", orderId: "o1", orderItemId: "i1", rating: 4, comment: "Yaxşı", epointEnabled: false };
const code = async (state: Partial<State>, change: Partial<typeof input> = {}) => {
  const { db, created } = fakeDb({ ...base, ...state });
  try { await createOrderItemReview(db, { ...input, ...change }); assert.equal(created.length, 1); return "OK"; }
  catch (error) { if (!(error instanceof ReviewError)) throw error; assert.equal(created.length, 0, "a refusal writes nothing"); return error.code; }
};

test("write: order of the buyer -> parent row lock -> item -> create with the item's own product; a second one is refused", async () => {
  const { db, calls, created } = fakeDb({ ...base });
  assert.deepEqual(await createOrderItemReview(db, input), { id: "r1", rating: 4, comment: "Yaxşı" });
  assert.deepEqual(created, [{ userId: "buyer", productId: "p1", orderItemId: "i1", rating: 4, comment: "Yaxşı" }]);
  assert.deepEqual(calls, ["order", 'SELECT "id" FROM "Order" WHERE "id" = ? FOR UPDATE', "item", "create"]);
  await assert.rejects(createOrderItemReview(db, input), (error: unknown) => error instanceof ReviewError && error.code === "ALREADY_REVIEWED");
  assert.equal(created.length, 1);
});

test("write: every refusal", async () => {
  assert.equal(await code({}, { customerId: "other" }), "NOT_FOUND");
  assert.equal(await code({}, { orderId: "o2" }), "NOT_FOUND");
  assert.equal(await code({}, { orderItemId: "i2" }), "NOT_FOUND", "a line of another order");
  assert.equal(await code({ ownerId: "buyer" }), "OWN_STORE");
  assert.equal(await code({ reviewed: true }), "ALREADY_REVIEWED");
  assert.equal(await code({ status: "SHIPPED" }), "NOT_ALLOWED");
  assert.equal(await code({ status: "SHIPPED", confirmedAt: new Date() }), "OK");
  assert.equal(await code({ payments: [{ status: "PENDING", storeOrderId: "so1", providerReference: null }] }, { epointEnabled: true }), "NOT_ALLOWED");
  assert.equal(await code({ payments: [{ status: "PAID", storeOrderId: "so1", providerReference: null }] }, { epointEnabled: true }), "OK");
  assert.equal(await code({ createError: Object.assign(new Error("unique"), { code: "P2002" }) }), "ALREADY_REVIEWED", "two requests at once: the database rule");
  await assert.rejects(code({ createError: new Error("db down") }), /db down/);
});

test("route: CSRF -> buyer login -> rate limit -> body -> write; only POST; no e-mail, push or notification", () => {
  const route = read("app/api/orders/[orderId]/items/[orderItemId]/review/route.ts");
  const order = ["csrfRejection(request)", 'requireRole("CUSTOMER")', "withinFormRateLimits(", "readJsonCapped(", "parseReviewInput(body)", "createOrderItemReview(prisma"].map((needle) => route.indexOf(needle));
  assert.ok(order.every((index, i) => index > 0 && (i === 0 || index > order[i - 1])), String(order));
  assert.match(route, /scope: "review-create", identity: `user:\$\{customer\.id\}`, \.\.\.REVIEW_CREATE_RATE_LIMIT/);
  assert.match(route, /customerId: customer\.id, orderId, orderItemId, epointEnabled: Boolean\(readEpointConfig\(\)\)/);
  assert.deepEqual(route.match(/export async function [A-Z]+/g), ["export async function POST"]);
  assert.match(read("lib/form-rate-limit.ts"), /export const REVIEW_CREATE_RATE_LIMIT = \{ limit: 20, windowMs: 60 \* 60 \* 1000 \}/);
  for (const path of ["lib/reviews.ts", "app/api/orders/[orderId]/items/[orderItemId]/review/route.ts"]) assert.doesNotMatch(read(path), /enqueueEmail|email-outbox|notification\.create|seller-push|auditLog/, path);
});

// ------------------------------------------------------------------------------------------------ sellers: read only

const REVIEW_WRITE = [
  /\.\s*review\s*\.\s*(create|update|upsert|delete)\w*\s*\(/,
  /\breviews?\s*:\s*\{\s*(create|connect|set|disconnect|update|upsert|delete)\w*\s*:/,
  /(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE|TRUNCATE\s+TABLE|MERGE\s+INTO)\s+(ONLY\s+)?"Review"/i,
  /\[\s*["'`]review["'`]\s*\]/,
];
const writesReview = (source: string) => REVIEW_WRITE.some((pattern) => pattern.test(source));

function filesUnder(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(join(root, path)).isDirectory() ? filesUnder(path) : /\.(ts|tsx|mjs|js)$/.test(name) ? [path] : [];
  });
}
const sourceFiles = [...["app", "lib", "components"].flatMap(filesUnder), ...["middleware.ts", "instrumentation.ts"].filter((path) => existsSync(join(root, path)))];
const sources = new Map(sourceFiles.map((path) => [path, read(path)]));

function resolveImport(from: string, specifier: string): string | null {
  const target = specifier.startsWith("@/") ? specifier.slice(2) : specifier.startsWith(".") ? join(dirname(from), specifier).replace(/\\/g, "/") : null;
  if (!target) return null;
  return [target, ...[".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"].map((end) => target + end)].find((path) => sources.has(path)) ?? null;
}
/** The file and everything it imports at run time (static, re-export and dynamic import), without `import type`. */
function reachable(entry: string): Set<string> {
  const seen = new Set([entry]), queue = [entry];
  while (queue.length) {
    const path = queue.pop()!;
    for (const match of sources.get(path)!.matchAll(/(?:(?:import|export)\s+(?!type\b)[^;"'`]*?from\s*|import\s*\(\s*|import\s*)["']([^"']+)["']/g)) {
      const next = resolveImport(path, match[1]);
      if (next && !seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return seen;
}

const ADMIN_ROUTE = "app/api/admin/[...resource]/route.ts";
const BUYER_ROUTE = "app/api/orders/[orderId]/items/[orderItemId]/review/route.ts";
/** Every route only a seller uses. A new one fails this test until it is added here (and proven below). */
const SELLER_ROUTES = [
  "app/api/auth/vendor-login/route.ts",
  "app/api/auth/vendor-register/route.ts",
  "app/api/catalog-import/categories/route.ts",
  "app/api/seller/v1/catalog/route.ts",
  "app/api/seller/v1/orders/route.ts",
  "app/api/seller/v1/ping/route.ts",
  "app/api/seller/v1/stock-price/route.ts",
  "app/api/vendor/[storeId]/[section]/route.ts",
  "app/api/vendor/[storeId]/api-keys/[keyId]/revoke/route.ts",
  "app/api/vendor/[storeId]/api-keys/route.ts",
  "app/api/vendor/[storeId]/assets/route.ts",
  "app/api/vendor/[storeId]/campaigns/route.ts",
  "app/api/vendor/[storeId]/cancellation-requests/[requestId]/route.ts",
  "app/api/vendor/[storeId]/imports/jobs/[jobId]/drafts/route.ts",
  "app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts",
  "app/api/vendor/[storeId]/imports/jobs/[jobId]/route.ts",
  "app/api/vendor/[storeId]/imports/jobs/[jobId]/rows/route.ts",
  "app/api/vendor/[storeId]/imports/jobs/route.ts",
  "app/api/vendor/[storeId]/inquiries/route.ts",
  "app/api/vendor/[storeId]/messages/[conversationId]/block/route.ts",
  "app/api/vendor/[storeId]/messages/[conversationId]/read/route.ts",
  "app/api/vendor/[storeId]/messages/[conversationId]/report/route.ts",
  "app/api/vendor/[storeId]/messages/[conversationId]/route.ts",
  "app/api/vendor/[storeId]/messages/route.ts",
  "app/api/vendor/[storeId]/notification-email/route.ts",
  "app/api/vendor/[storeId]/order-alerts/route.ts",
  "app/api/vendor/[storeId]/orders-export/route.ts",
  "app/api/vendor/[storeId]/photos/attach/route.ts",
  "app/api/vendor/[storeId]/photos/match/route.ts",
  "app/api/vendor/[storeId]/photos/upload/route.ts",
  "app/api/vendor/[storeId]/products/[productId]/route.ts",
  "app/api/vendor/[storeId]/products/actions/route.ts",
  "app/api/vendor/[storeId]/products/route.ts",
  "app/api/vendor/[storeId]/push/route.ts",
  "app/api/vendor/[storeId]/returns/route.ts",
  "app/api/vendor/[storeId]/stock-price/batches/[batchId]/route.ts",
  "app/api/vendor/[storeId]/stock-price/batches/[batchId]/rows/route.ts",
  "app/api/vendor/[storeId]/stock-price/batches/route.ts",
  "app/api/vendor/[storeId]/stock-price/export/route.ts",
  "app/api/vendor/apply/route.ts",
  "app/api/vendor/apply/withdraw/route.ts",
  "app/api/vendor/devices/route.ts",
  "app/api/vendor/legal-acceptance/route.ts",
  "app/api/vendor/stores/route.ts",
];

test("the write finder itself: finds every way to write a Review, not the reads", () => {
  for (const source of ['db.review.create({', "tx.review.deleteMany({", "prisma\n  .review\n  .updateMany(", "reviews: { create: [", "review: { delete: true", 'sql`DELETE FROM "Review" WHERE', 'UPDATE "Review" SET', 'db["review"].create(']) assert.equal(writesReview(source), true, source);
  for (const source of ["db.review.findMany({", "db.review.groupBy({", "review:{select:{rating:true}}", 'SELECT * FROM "Review"', "storeReviewUpdate()"]) assert.equal(writesReview(source), false, source);
});

test("only two files of the whole site write to Review: the buyer's create and the admin's delete", () => {
  assert.deepEqual([...sources].filter(([, source]) => writesReview(source)).map(([path]) => path).sort(), [ADMIN_ROUTE, "lib/reviews.ts"]);
  assert.deepEqual(sources.get("lib/reviews.ts")!.match(/\.review\.\w+\(/g), [".review.create("]);
  assert.deepEqual(sources.get(ADMIN_ROUTE)!.match(/\.review\.\w+\(/g), [".review.deleteMany("]);
  // The admin's delete: admin only, with its audit row in the same transaction (unchanged).
  const remove = sources.get(ADMIN_ROUTE)!.split("export async function DELETE")[1];
  assert.ok(remove.indexOf('requireRole("ADMIN")') > 0 && remove.indexOf('requireRole("ADMIN")') < remove.indexOf("tx.review.deleteMany"));
  assert.match(remove, /tx\.review\.deleteMany[\s\S]*tx\.auditLog\.create\(\{ data: \{ actorId: admin\.id, action: "REVIEW_REMOVE"/);
  // No client code hides a write behind a computed model name.
  for (const [path, source] of sources) assert.doesNotMatch(source, /\b(prisma|db|tx)\s*(as any\))?\[\s*[a-z]/i, path);
});

test("sellers: no route a seller can reach writes to Review, directly or through anything it imports", () => {
  const routes = sourceFiles.filter((path) => path.startsWith("app/") && path.endsWith("/route.ts"));
  const sellerOnly = routes.filter((path) => /^app\/api\/(vendor|seller|catalog-import)\//.test(path) || /^app\/api\/auth\/vendor-/.test(path)).sort();
  assert.deepEqual(sellerOnly, [...SELLER_ROUTES].sort(), "a new seller route must be added to the list");
  // All routes of the site, not only the seller's: shared ones (login, uploads, public API) are reachable for a seller too.
  const writing = routes.filter((path) => [...reachable(path)].some((file) => writesReview(sources.get(file)!))).sort();
  assert.deepEqual(writing, [ADMIN_ROUTE, BUYER_ROUTE], "the admin route (ADMIN only) and the buyer's route (CUSTOMER only)");
  for (const path of sellerOnly) assert.ok(!writing.includes(path), path);
  // The seller pages themselves, and no server action anywhere.
  for (const path of sourceFiles.filter((file) => file.startsWith("app/vendor/"))) assert.ok(![...reachable(path)].some((file) => writesReview(sources.get(file)!)), path);
  for (const [path, source] of sources) assert.doesNotMatch(source, /^\s*["']use server["']/m, path);
  assert.ok(reachable("app/api/vendor/[storeId]/[section]/route.ts").size > 30, "the import walk really walks");
});

test("sellers: the reviews section is one read, in GET only; the panel offers no reply, edit, hide or delete", () => {
  const route = sources.get("app/api/vendor/[storeId]/[section]/route.ts")!;
  assert.equal(route.match(/section==="reviews"/g)?.length, 1);
  assert.ok(route.indexOf('section==="reviews"') < route.search(/export async function (POST|PATCH|PUT|DELETE)/));
  const panel = sources.get("components/vendor-reviews.tsx")!;
  assert.doesNotMatch(panel, /method:|<form|<textarea|<input/);
  assert.equal(panel.match(/fetch\(/g)?.length, 1);
});

test("sellers: no indirect way either; a product with an order line is never deleted, orders are never deleted", () => {
  // ADMIN-ORDER-DELETE-1: the one exception is the admin's delete of a cancelled, never-paid order (owner rule 2026-12-21),
  // which refuses an order with a review on any of its lines (the review would go with the line).
  for (const [path, source] of sources) if (path !== "lib/admin-order-delete.ts") assert.doesNotMatch(source, /\.(order|orderItem|storeOrder|user)\.delete(Many)?\(/, path);
  const orderDelete = sources.get("lib/admin-order-delete.ts")!;
  assert.doesNotMatch(orderDelete, /\.user\.delete(Many)?\(/);
  assert.ok(orderDelete.includes("if (facts.returnRequests > 0 || facts.reviews > 0) return \"KEPT_RECORD\";"));
  assert.ok(orderDelete.indexOf("const refusal = orderDeleteRefusal(facts);") < orderDelete.indexOf("tx.orderItem.deleteMany("), "the rule before any delete");
  assert.deepEqual([...sources].filter(([, source]) => /\.product\.delete(Many)?\(/.test(source)).map(([path]) => path), ["lib/product-removal.ts"]);
  const removal = sources.get("lib/product-removal.ts")!;
  assert.ok(removal.indexOf("if (orderLines > 0) {") > 0 && removal.indexOf("if (orderLines > 0) {") < removal.indexOf("tx.product.delete("));
  assert.deepEqual([...sources].filter(([, source]) => /\.store\.delete(Many)?\(/.test(source)).map(([path]) => path), ["app/api/admin/stores/[storeId]/route.ts"], "only the admin");
});

// ------------------------------------------------------------------------------------------------ order page

test("order page: own review as plain text (no HTML, no link); else the button only when allowed", () => {
  const props = { orderId: "o1", orderItemId: "i1", productName: "Köynək", allowed: true, review: null };
  const own = render(h(OrderItemReview, { ...props, allowed: false, review: { rating: 2, comment: '<script>x</script> https://evil.example <a href="https://evil.example">bax</a>' } }));
  assert.doesNotMatch(own, /<script|<a |href="https/);
  assert.match(own, /&lt;script&gt;x&lt;\/script&gt; https:\/\/evil\.example/);
  assert.match(own, /Sizin rəyiniz<span role="img" aria-label="2 ulduz"/);
  assert.match(render(h(OrderItemReview, { ...props, review: { rating: 5, comment: null } })), /Mətnsiz rəy/);
  assert.equal(render(h(OrderItemReview, { ...props, allowed: false })), "", "nothing before delivery");
  assert.match(render(h(OrderItemReview, props)), /^<button type="button" data-order-review="open" aria-label="Rəy yaz: Köynək"[\s\S]*Rəy yaz<\/button>$/);
  const page = read("app/(customer)/orders/[orderId]/page.tsx");
  assert.match(page, /<OrderItemReview orderId=\{order\.id\} orderItemId=\{item\.id\} productName=\{item\.productName\} allowed=\{reviewAllowed\(group,order\.payments,epointEnabled\)\}/);
  for (const path of ["components/order-item-review.tsx", "components/vendor-reviews.tsx", "components/review-stars.tsx", "app/(customer)/products/[productId]/page.tsx"]) assert.doesNotMatch(read(path).replace(/dangerouslySetInnerHTML=\{\{ __html: (structuredData|serializeJsonLd\(breadcrumbData\)) \}\}/g, ""), /dangerouslySetInnerHTML/, path);
});

// ------------------------------------------------------------------------------------------------ migration

test("migration: one nullable column, unique per order line, the old rule dropped; no row is changed; schema matches", () => {
  const path = "prisma/migrations/20261214120000_review_order_item/migration.sql";
  assert.doesNotMatch(readFileSync(join(root, path), "utf8"), /\r/, "LF (the checksum in the owner's SQL file)");
  assert.deepEqual(read(path).split("\n").filter((line) => line.trim() && !line.startsWith("--")), [
    'ALTER TABLE "Review" ADD COLUMN IF NOT EXISTS "orderItemId" TEXT;',
    'CREATE UNIQUE INDEX IF NOT EXISTS "Review_orderItemId_key" ON "Review"("orderItemId");',
    'DROP INDEX IF EXISTS "Review_userId_productId_key";',
    'ALTER TABLE "Review" DROP CONSTRAINT IF EXISTS "Review_orderItemId_fkey";',
    'ALTER TABLE "Review" ADD CONSTRAINT "Review_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;',
  ]);
  const model = read("prisma/schema.prisma").match(/model Review \{[^}]*\}/)![0];
  assert.match(model, /orderItemId String\?\s+@unique/);
  assert.doesNotMatch(model, /@@unique/);
});
