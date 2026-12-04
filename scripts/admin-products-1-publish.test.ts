/**
 * ADMIN-PRODUCTS-1 commit 3 (task e): "Hazır qaralamaları yayımla" on /admin/stores/<id>.
 * (a) route handler: admin only, CSRF, id format, rate limit, not found (in-memory deps, no database);
 * (b) publishing through publishEligibleDraftProducts: product limit, blockers, store eligibility, other stores
 *     untouched, one audit row per click with counts; no seller-terms check (owner decision);
 * (c) wiring (route, store page, label); (d) visible texts: the two approved + one label for approval, the rest reused;
 * (e) scope.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { handlePublishStoreDrafts, ADMIN_STORE_PUBLISH_DRAFTS_ACTION, ADMIN_STORE_PUBLISH_DRAFTS_RATE_LIMIT, type PublishDraftsRouteDeps } from "../lib/admin-store-publish-drafts";
import { AUDIT_ACTION_LABELS } from "../lib/audit-action-labels";
import { BASE, changedFiles, commitOf, showAt, visibleDiff } from "./admin-products-1-scan";

const SAFETY = commitOf("ADMIN-PRODUCTS-1 safety:");
const TASK = commitOf("ADMIN-PRODUCTS-1 publish:");
const at = (path: string) => showAt(TASK, path);
const FROM = SAFETY ?? BASE;

const LIB = "lib/admin-store-publish-drafts.ts";
const ROUTE = "app/api/admin/stores/[storeId]/publish-drafts/route.ts";
const BUTTON = "components/admin-store-publish-drafts.tsx";
const STORE_PAGE = "app/admin/_sections/store-detail.tsx";
const LIMITER = "lib/admin-request-limit.ts";
const LABELS = "lib/audit-action-labels.ts";

// ---- in-memory world: two stores, their drafts, audit rows ----
type Row = { id: string; storeId: string; status: string; ready: boolean };
function world(opts: { plan: "basic" | null; activeInStore1: number; drafts: Row[] }) {
  const products = new Map(opts.drafts.map((row) => [row.id, { ...row }]));
  const audits: Array<{ action: string; entityId: string; metadata: Record<string, unknown> }> = [];
  const candidate = (row: Row) => ({
    id: row.id, name: `Məhsul ${row.id}`, description: null, price: row.ready ? "10.00" : "0", discountPrice: null,
    categoryId: "c-1", category: { isActive: true }, images: ["/uploads/vendors/store-1/photo.jpg"], inventory: [{ variantId: null, quantity: 1, reserved: 0 }], variants: [],
  });
  const tx = {
    $queryRaw: async () => [],
    store: {
      findUnique: async ({ where }: { where: { id: string } }) => where.id === "store-404" ? null : ({
        id: where.id, status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false,
        vendor: { sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Test Sahibkar", voen: "1234567890", legalAddress: "Test ünvan", user: { isActive: true } },
        city: { isActive: true },
        subscription: opts.plan ? { status: "ACTIVE", currentPeriodStart: null, currentPeriodEnd: null, plan: { slug: opts.plan, isActive: true } } : null,
        complimentaryEntitlements: [],
      }),
    },
    product: {
      findMany: async ({ where }: { where: { storeId: string; status: string } }) =>
        [...products.values()].filter((row) => row.storeId === where.storeId && row.status === where.status).sort((a, b) => a.id.localeCompare(b.id)).map(candidate),
      count: async ({ where }: { where: { storeId: string; status: string } }) => (where.storeId === "store-1" ? opts.activeInStore1 : 0),
      updateMany: async ({ where }: { where: { id: string; storeId: string; status: string } }) => {
        const row = products.get(where.id);
        if (!row || row.storeId !== where.storeId || row.status !== where.status) return { count: 0 };
        row.status = "ACTIVE";
        return { count: 1 };
      },
    },
    auditLog: { create: async ({ data }: { data: { action: string; entityId: string; metadata: Record<string, unknown> } }) => { audits.push(data); return data; } },
  };
  return { tx, products, audits };
}

function deps(over: Partial<PublishDraftsRouteDeps> & { tx?: unknown } = {}) {
  const log = { transactions: 0, published: 0 };
  const d: PublishDraftsRouteDeps = {
    requireAdmin: async () => ({ id: "admin-1" }),
    csrf: () => null,
    allow: () => true,
    transaction: async (fn) => { log.transactions++; return fn(over.tx); },
    onPublished: () => { log.published++; },
    ...over,
  };
  return { d, log };
}

test("(a) not an admin -> 403, nothing runs", async () => {
  const { d, log } = deps({ requireAdmin: async () => null });
  const response = await handlePublishStoreDrafts("store-1", d);
  assert.equal(response.status, 403);
  assert.equal((await response.json() as { error: string }).error, "İcazə yoxdur");
  assert.equal(log.transactions, 0);
});

test("(a) CSRF rejection, invalid id and rate limit stop before the transaction", async () => {
  const rejected = new Response(null, { status: 403 });
  const csrf = deps({ csrf: () => rejected });
  assert.equal(await handlePublishStoreDrafts("store-1", csrf.d), rejected);
  const bad = deps();
  for (const id of ["", "a b", "../x", "x".repeat(65)]) assert.equal((await handlePublishStoreDrafts(id, bad.d)).status, 422);
  const limited = deps({ allow: () => false });
  const response = await handlePublishStoreDrafts("store-1", limited.d);
  assert.equal(response.status, 429);
  assert.equal((await response.json() as { code: string }).code, "RATE_LIMITED");
  assert.deepEqual([csrf.log.transactions, bad.log.transactions, limited.log.transactions], [0, 0, 0]);
  assert.deepEqual(ADMIN_STORE_PUBLISH_DRAFTS_RATE_LIMIT, { limit: 5, windowMs: 60_000 });
});

test("(a) unknown store -> 404 'Mağaza tapılmadı'; a failing transaction -> the existing error text", async () => {
  const w = world({ plan: "basic", activeInStore1: 0, drafts: [] });
  const missing = await handlePublishStoreDrafts("store-404", deps({ tx: w.tx }).d);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json() as { error: string }).error, "Mağaza tapılmadı");
  const failing = await handlePublishStoreDrafts("store-1", deps({ transaction: async () => { throw new Error("P2028"); } }).d);
  assert.equal(failing.status, 500);
  assert.equal((await failing.json() as { error: string }).error, "Qaralama məhsulları yoxlamaq mümkün olmadı.");
});

test("(b) BASIC store at 999 active: 1 ready draft published, the rest skipped with reasons; other store untouched; one click audit row", async () => {
  const w = world({
    plan: "basic", activeInStore1: 999,
    drafts: [
      { id: "a-1", storeId: "store-1", status: "DRAFT", ready: true },
      { id: "a-2", storeId: "store-1", status: "DRAFT", ready: false },
      { id: "a-3", storeId: "store-1", status: "DRAFT", ready: true },
      { id: "b-1", storeId: "store-2", status: "DRAFT", ready: true },
    ],
  });
  const { d, log } = deps({ tx: w.tx });
  const response = await handlePublishStoreDrafts("store-1", d);
  assert.equal(response.status, 200);
  const { products } = await response.json() as { products: { totalDrafts: number; published: Array<{ id: string }>; skipped: Array<{ id: string; reasons: string[] }> } };
  assert.equal(products.totalDrafts, 3);
  assert.deepEqual(products.published.map((row) => row.id), ["a-1"]);
  assert.deepEqual(products.skipped, [
    { id: "a-2", name: "Məhsul a-2", reasons: ["Məhsulun qiyməti etibarlı, müsbət məbləğ olmalıdır."] },
    { id: "a-3", name: "Məhsul a-3", reasons: ["Basic paketinin 1000 aktiv məhsul limiti dolub."] },
  ]);
  assert.equal(w.products.get("b-1")!.status, "DRAFT", "another store's draft is never touched");
  assert.equal(log.transactions, 1);
  assert.equal(log.published, 1, "public category cache refreshed once");
  assert.deepEqual(w.audits.map((row) => row.action), ["ADMIN_STORE_AUTO_PUBLISH_PRODUCT", ADMIN_STORE_PUBLISH_DRAFTS_ACTION]);
  assert.deepEqual(w.audits[1], {
    actorId: "admin-1", action: "ADMIN_STORE_PUBLISH_DRAFTS", entityType: "Store", entityId: "store-1",
    metadata: { totalDrafts: 3, published: 1, skipped: 2, plan: "BASIC", storeBlocked: false },
  });
});

test("(b) store without a selling plan: nothing published, the store blocker is the reason; still one audit row", async () => {
  const w = world({ plan: null, activeInStore1: 0, drafts: [{ id: "a-1", storeId: "store-1", status: "DRAFT", ready: true }] });
  const { d, log } = deps({ tx: w.tx });
  const { products } = await (await handlePublishStoreDrafts("store-1", d)).json() as { products: { published: unknown[]; skipped: Array<{ reasons: string[] }> } };
  assert.equal(products.published.length, 0);
  assert.deepEqual(products.skipped[0].reasons, ["Satış üçün aktiv, qüvvədə olan Basic və ya Pro abunəliyi tələb olunur."]);
  assert.equal(log.published, 0);
  assert.deepEqual(w.audits.map((row) => [row.action, row.metadata.storeBlocked]), [["ADMIN_STORE_PUBLISH_DRAFTS", true]]);
});

test("(b) no seller-terms check (owner decision); same function as store approval; visibility unchanged", () => {
  const lib = at(LIB);
  assert.doesNotMatch(lib, /legal-acceptance|sellerTermsGate|hasAcceptedCurrent|SELLER_TERMS/);
  assert.ok(lib.includes("const products = await publishEligibleDraftProducts(tx, {"));
  assert.doesNotMatch(lib, /tx\.store\.(update|updateMany|upsert)\(/, "the store row is only read (visibility unchanged)");
});

test("(c) route: admin role, CSRF, rate limit scope, the 60 s draft-publish timeout", () => {
  const route = at(ROUTE);
  assert.ok(route.includes('requireAdmin: () => requireRole("ADMIN"),'));
  assert.ok(route.includes("csrf: () => csrfRejection(request),"));
  assert.ok(route.includes('allowAdminRequest("admin-store-publish-drafts", adminId, request.headers, ADMIN_STORE_PUBLISH_DRAFTS_RATE_LIMIT)'));
  assert.ok(route.includes("{ timeout: DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS }"));
  assert.ok(at(LIMITER).includes('scope: "admin-search" | "admin-list-export" | "admin-store-publish-drafts",'));
});

test("(c) store page + button: approved texts, existing result component, new audit label", () => {
  assert.ok(at(STORE_PAGE).includes('<div className="mb-3"><AdminStorePublishDrafts storeId={store.id}/></div>'));
  const button = at(BUTTON);
  assert.ok(button.includes('confirm("Mağazanın yayımlanmağa hazır qaralamaları saytda görünəcək. Davam edək?")'));
  assert.ok(button.includes('{busy ? "Gözləyin…" : "Hazır qaralamaları yayımla"}'));
  assert.ok(button.includes("<AdminStoreProductPublishingResult result={result}/>"));
  assert.ok(button.includes('fetch(`/api/admin/stores/${encodeURIComponent(storeId)}/publish-drafts`, { method: "POST" })'));
  assert.equal(AUDIT_ACTION_LABELS.ADMIN_STORE_PUBLISH_DRAFTS, "Admin hazır qaralamaları yayımladı");
});

test("(d) visible texts: two approved, one label for approval; everything else already existed", () => {
  const { removed, added } = visibleDiff(FROM, TASK, [LIB, ROUTE, BUTTON, STORE_PAGE, LIMITER, LABELS]);
  assert.deepEqual(removed, []);
  const approved = ["Hazır qaralamaları yayımla", "Mağazanın yayımlanmağa hazır qaralamaları saytda görünəcək. Davam edək?"];
  const forApproval = ["Admin hazır qaralamaları yayımladı"];
  // Code, not shown to anyone: the store lock (same SQL as activation), a TypeScript type, the audit entity type.
  const sql = ['SELECT "id" FROM "Store" WHERE "id" = ${input.storeId} FOR UPDATE', "Promise", "Store"];
  assert.ok(showAt(BASE, "app/api/admin/stores/[storeId]/activation/route.ts").includes('entityType: "Store",'), "existing audit entity type");
  const reused = ["Gözləyin…", "Qaralama məhsulları yoxlamaq mümkün olmadı.", "İcazə yoxdur", "Mağaza identifikatoru yanlışdır", "Mağaza tapılmadı"];
  const baseText = ["app/api/admin/stores/[storeId]/activation/route.ts", "components/admin-store-activation-action.tsx"].map((path) => showAt(BASE, path)).join("\n");
  for (const text of reused) assert.ok(baseText.includes(text), `reused text exists before: ${text}`);
  for (const line of added) {
    const text = line.slice(line.indexOf(": ") + 2);
    assert.ok([...approved, ...forApproval, ...sql, ...reused].includes(text), `unexpected new text: ${line}`);
  }
  for (const text of [...approved, ...forApproval]) assert.ok(added.some((line) => line.endsWith(`: ${text}`)), text);
});

test("(e) scope: exact files after commit 2; no customer, seller, legal, prisma or package file", () => {
  // + the two registry pins that list every limiter call site / confirm-dialog user (one entry each).
  const expected = [LIB, ROUTE, BUTTON, STORE_PAGE, LIMITER, LABELS, "scripts/admin-products-1-publish.test.ts", "scripts/admin-ui-kit.test.ts", "scripts/multi-process.test.ts"].sort();
  const files = changedFiles(FROM, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(FROM, TASK, "app/(customer)", "app/vendor", "app/api/vendor", "lib/legal-versions.ts", "lib/admin-store-product-publishing.ts", "prisma", "package.json", "package-lock.json"), []);
});
