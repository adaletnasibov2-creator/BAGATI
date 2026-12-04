/**
 * ADMIN-PRODUCTS-2 (task c of release-output/admin-products-audit-1-report.md): admin image upload on the admin product
 * edit page. (a) uploader: seller endpoint unchanged; (b) admin form uses the admin endpoint with the product's store;
 * (c) PATCH still refuses foreign image URLs; (d) assets handlers with injected fakes and the LOCAL storage driver in a
 * temp folder (no R2, no database): admin only, CSRF, rate limit, store-scoped keys, audit rows, other stores' files;
 * (e) the moved validation is unchanged; (f) visible texts; (g) scope.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import {
  ADMIN_STORE_ASSETS_RATE_LIMIT,
  handleAdminStoreAssetDelete,
  handleAdminStoreAssetUpload,
  type AdminStoreAssetAudit,
  type AdminStoreAssetDeps,
} from "../lib/admin-store-assets";
import { AUDIT_ACTION_LABELS } from "../lib/audit-action-labels";
import { createLocalStoreAssetStorage, isOwnedStoreAssetUrl, type StoreAssetStorage } from "../lib/storage/store-assets";
import { BASE as _UNUSED_BASE, changedFiles, git, showAt, visibleStrings } from "./admin-products-1-scan";

void _UNUSED_BASE;
const BASE = "bb62175";
const TASK = git("log", "--format=%H", "--grep=^ADMIN-PRODUCTS-2", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const at = (path: string) => showAt(TASK, path);

const UPLOADER = "components/vendor-image-uploader.tsx";
const FORM = "components/admin-product-edit-form.tsx";
const DETAIL = "app/admin/_sections/product-detail.tsx";
const PATCH = "app/api/admin/products/[productId]/route.ts";
const ROUTE = "app/api/admin/stores/[storeId]/assets/route.ts";
const LIB = "lib/admin-store-assets.ts";
const LIMITER = "lib/admin-request-limit.ts";
const LABELS = "lib/audit-action-labels.ts";

delete process.env.S3_PUBLIC_BASE_URL; // local URLs only in this test

test("(a) uploader: without endpointUrl the seller URL is exactly the old one; only the admin form passes it", () => {
  const now = at(UPLOADER), base = showAt(BASE, UPLOADER);
  assert.ok(base.includes("fetch(`/api/vendor/${storeId}/assets`, { method: \"POST\", body: form })"));
  assert.ok(now.includes("fetch(endpointUrl ?? `/api/vendor/${storeId}/assets`, { method: \"POST\", body: form })"));
  const users = git("grep", "-l", "<VendorImageUploader", TASK ?? "HEAD", "--", "components", "app").split(/\r?\n/).filter(Boolean).map((line) => line.replace(/^[^:]+:/, "")).sort();
  for (const path of users.filter((path) => path !== FORM)) assert.doesNotMatch(at(path), /<VendorImageUploader[^>]*endpointUrl=/, `${path}: seller usage unchanged`);
  // Apart from the prop and the fallback, the component is unchanged.
  const reverted = now
    .replace("// ADMIN-PRODUCTS-2: endpointUrl (admin: /api/admin/stores/<id>/assets); without it the seller URL is used exactly as before.\n", "")
    .replace("; coverAction?: boolean; endpointUrl?: string };", "; coverAction?: boolean };")
    .replace("coverAction = false, endpointUrl }: Props)", "coverAction = false }: Props)")
    .replace("fetch(endpointUrl ?? `/api/vendor/${storeId}/assets`", "fetch(`/api/vendor/${storeId}/assets`");
  assert.equal(reverted, base);
});

test("(b) admin form: uploader on the admin endpoint of the product's own store; URL text box gone", () => {
  const form = at(FORM);
  assert.ok(form.includes("<VendorImageUploader storeId={storeId} endpointUrl={`/api/admin/stores/${encodeURIComponent(storeId)}/assets`} initialUrls={initial.images} name={null} coverAction onChange={(urls) => update(\"images\", urls)} />"));
  assert.doesNotMatch(form, /Şəkil URL-ləri|<textarea[^>]*values\.images/);
  assert.ok(form.includes("images: values.images,"), "the PATCH still sends the (ordered) image list");
  assert.ok(at(DETAIL).includes("<AdminProductEditForm productId={product.id} storeId={product.storeId} initial="));
});

test("(c) PATCH keeps refusing images that are neither this store's uploads nor already on the product", () => {
  assert.ok(at(PATCH).includes("if (values.images.some((url) => !isOwnedStoreAssetUrl(product.storeId, url) && !product.images.includes(url))) {"));
  assert.equal(showAt(BASE, PATCH).match(/isOwnedStoreAssetUrl\(product\.storeId, url\)/g)?.length, at(PATCH).match(/isOwnedStoreAssetUrl\(product\.storeId, url\)/g)?.length);
  const own = "/uploads/vendors/store-1/0f3c2a1b-1111-4222-8333-444455556666.jpg";
  assert.equal(isOwnedStoreAssetUrl("store-1", own), true);
  for (const foreign of [
    "/uploads/vendors/store-2/0f3c2a1b-1111-4222-8333-444455556666.jpg", // other store's upload
    "https://example.com/photo.jpg", // external
    "/uploads/vendors/store-1/../store-2/0f3c2a1b.jpg", // traversal
    "/uploads/vendors/store-1/photo.gif", // wrong type / name
    "/uploads/vendors/store-10/0f3c2a1b-1111-4222-8333-444455556666.jpg", // prefix of another id
  ]) assert.equal(isOwnedStoreAssetUrl("store-1", foreign), false, foreign);
});

// ---- fakes + the real local storage driver in a temp folder ----
function harness(over: Partial<AdminStoreAssetDeps> = {}) {
  const root = mkdtempSync(join(tmpdir(), "bagati-ap2-"));
  const local = createLocalStoreAssetStorage(root);
  const audits: AdminStoreAssetAudit[] = [];
  const log = { saves: 0, deletes: 0 };
  const storage: StoreAssetStorage = {
    save: async (...args) => { log.saves++; return local.save(...args); },
    delete: async (...args) => { log.deletes++; return local.delete(...args); },
  };
  const deps: AdminStoreAssetDeps = {
    requireAdmin: async () => ({ id: "admin-1" }),
    csrf: () => null,
    allow: () => true,
    storeExists: async (storeId) => storeId === "store-1" || storeId === "store-2",
    storage: () => storage,
    activeDriver: () => "local",
    isReferenced: async () => false,
    // Same semantics as the route: audit row + work in one transaction (work throws -> no audit row).
    audited: async (data, work) => { audits.push(data); try { if (work) await work(); } catch (error) { audits.pop(); throw error; } },
    withSlot: (work) => work(),
    ...over,
  };
  return { root, local, deps, audits, log, done: () => rmSync(root, { recursive: true, force: true }) };
}
async function pngRequest(storeId = "store-1") {
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 10, g: 120, b: 90 } } }).png().toBuffer();
  const form = new FormData();
  form.set("file", new File([new Uint8Array(png)], "photo.png", { type: "image/png" }));
  return new Request(`http://localhost/api/admin/stores/${storeId}/assets`, { method: "POST", body: form });
}
const jsonDelete = (url: string) => new Request("http://localhost/api/admin/stores/store-1/assets", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });

test("(d) upload: store-scoped key, file stored, ONE audit row (key, type, size; no content)", async () => {
  const h = harness();
  try {
    const response = await handleAdminStoreAssetUpload(await pngRequest(), "store-1", h.deps);
    assert.equal(response.status, 201);
    const { asset } = await response.json() as { asset: { key: string; url: string } };
    assert.match(asset.key, /^vendors\/store-1\/[a-f0-9-]+\.png$/);
    assert.equal(asset.url, `/uploads/${asset.key}`);
    assert.ok(existsSync(join(h.root, ...asset.key.split("/"))));
    assert.equal(h.audits.length, 1);
    const [row] = h.audits;
    assert.deepEqual({ ...row, metadata: { ...row.metadata, sizeBytes: typeof row.metadata.sizeBytes } }, {
      actorId: "admin-1", action: "ADMIN_STORE_ASSET_UPLOAD", entityType: "Store", entityId: "store-1",
      metadata: { key: asset.key, fileType: "png", sizeBytes: "number" },
    });
    assert.deepEqual(Object.keys(row.metadata).sort(), ["fileType", "key", "sizeBytes"], "no file content in the audit row");
  } finally { h.done(); }
});

test("(d) upload: no audit row possible -> the stored file is removed again; storage error keeps the old texts", async () => {
  const h = harness({ audited: async () => { throw new Error("db down"); } });
  try {
    const response = await handleAdminStoreAssetUpload(await pngRequest(), "store-1", h.deps);
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { error: string }).error, "Şəkil yadda saxlanıla bilmədi.");
    assert.deepEqual([h.log.saves, h.log.deletes], [1, 1]);
  } finally { h.done(); }
  const broken = harness({ storage: () => ({ save: async () => { throw new Error("STORE_ASSET_STORAGE_NOT_CONFIGURED"); }, delete: async () => undefined }) });
  try {
    const response = await handleAdminStoreAssetUpload(await pngRequest(), "store-1", broken.deps);
    // PRODUCT-ENTRY-P3 G4e (owner-approved) replaced the storage-configuration sentence.
    assert.equal((await response.json() as { error: string }).error, "Şəkil yadda saxlanmadı. Bir az sonra yenidən cəhd edin.");
    assert.equal(broken.audits.length, 0);
  } finally { broken.done(); }
});

test("(d) admin only, CSRF, id format, rate limit, unknown store: nothing stored, nothing audited", async () => {
  const cases: Array<[string, Partial<AdminStoreAssetDeps>, string, number]> = [
    ["not admin", { requireAdmin: async () => null }, "store-1", 403],
    ["csrf", { csrf: () => new Response(null, { status: 403 }) }, "store-1", 403],
    ["bad id", {}, "a b", 422],
    ["rate limited", { allow: () => false }, "store-1", 429],
    ["unknown store", {}, "store-404", 404],
  ];
  for (const [name, over, storeId, status] of cases) {
    const h = harness(over);
    try {
      assert.equal((await handleAdminStoreAssetUpload(await pngRequest(), storeId, h.deps)).status, status, `upload ${name}`);
      assert.equal((await handleAdminStoreAssetDelete(jsonDelete("/uploads/vendors/store-1/0f3c2a1b-1111-4222-8333-444455556666.png"), storeId, h.deps)).status, status, `delete ${name}`);
      assert.deepEqual([h.log.saves, h.log.deletes, h.audits.length], [0, 0, 0], name);
    } finally { h.done(); }
  }
  assert.deepEqual(ADMIN_STORE_ASSETS_RATE_LIMIT, { limit: 450, windowMs: 60_000 });
});

test("(d) delete: own file -> audit row + file gone; other store's file, used file, failed delete -> no audit row", async () => {
  const h = harness();
  try {
    const own = await h.local.save("store-1", new Uint8Array([1, 2, 3]), "image/png");
    const other = await h.local.save("store-2", new Uint8Array([1, 2, 3]), "image/png");
    // Another store's file, through store-1's endpoint: refused, still there.
    const foreign = await handleAdminStoreAssetDelete(jsonDelete(other.url), "store-1", h.deps);
    assert.equal(foreign.status, 404);
    assert.equal((await foreign.json() as { error: string }).error, "Bu mağazaya aid şəkil tapılmadı");
    assert.ok(existsSync(join(h.root, ...other.key.split("/"))));
    const ok = await handleAdminStoreAssetDelete(jsonDelete(own.url), "store-1", h.deps);
    assert.equal(ok.status, 200);
    assert.ok(!existsSync(join(h.root, ...own.key.split("/"))));
    assert.deepEqual(h.audits, [{ actorId: "admin-1", action: "ADMIN_STORE_ASSET_DELETE", entityType: "Store", entityId: "store-1", metadata: { key: own.key, fileType: "png" } }]);
  } finally { h.done(); }
  const used = harness({ isReferenced: async () => true });
  try {
    const kept = await used.local.save("store-1", new Uint8Array([1]), "image/png");
    const response = await handleAdminStoreAssetDelete(jsonDelete(kept.url), "store-1", used.deps);
    assert.equal(response.status, 409);
    assert.deepEqual([used.log.deletes, used.audits.length], [0, 0]);
  } finally { used.done(); }
  const failing = harness({ storage: () => ({ save: async () => ({ key: "", url: "" }), delete: async () => { throw new Error("R2 down"); } }) });
  try {
    const response = await handleAdminStoreAssetDelete(jsonDelete("/uploads/vendors/store-1/0f3c2a1b-1111-4222-8333-444455556666.png"), "store-1", failing.deps);
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { error: string }).error, "Şəkil silinə bilmədi");
    assert.equal(failing.audits.length, 0, "the audit row is rolled back with the failed delete");
  } finally { failing.done(); }
});

test("(d) route wiring: admin role, CSRF, new limiter scope, audit + work in one transaction, labels", () => {
  const route = at(ROUTE);
  assert.ok(route.includes('requireAdmin: () => requireRole("ADMIN"),'));
  assert.ok(route.includes("csrf: () => csrfRejection(request),"));
  assert.ok(route.includes('allowAdminRequest("admin-store-assets", adminId, request.headers, ADMIN_STORE_ASSETS_RATE_LIMIT)'));
  assert.ok(route.includes("await prisma.$transaction(async (tx) => {\n        await tx.auditLog.create({ data });\n        if (work) await work();\n      });"));
  assert.ok(at(LIMITER).includes('| "admin-store-assets",'));
  assert.equal(AUDIT_ACTION_LABELS.ADMIN_STORE_ASSET_UPLOAD, "Admin mağaza şəkli yüklədi");
  assert.equal(AUDIT_ACTION_LABELS.ADMIN_STORE_ASSET_DELETE, "Admin mağaza şəkli sildi");
});

test("(e) the upload/delete validation moved from the route unchanged", () => {
  const before = showAt(BASE, ROUTE).split("\n");
  const lib = at(LIB);
  // Upload body: reading, form parsing, file checks, normalisation and the storage error texts (BASE lines 36-52, 57-59).
  for (const line of [...before.slice(35, 52), ...before.slice(56, 59)]) assert.ok(lib.includes(line), `kept: ${line.trim()}`);
  // Delete: body, ownership, driver and the "in use" answer (BASE lines 72-78 and the 409 text).
  for (const line of before.slice(72, 77)) assert.ok(lib.includes(line), `kept: ${line.trim()}`);
  for (const text of ["Şəkil cari yaddaş provayderində deyil", "İstifadə olunan şəkli əvvəlcə mağaza və məhsul məlumatlarından çıxarın", "Şəkil silinə bilmədi", "const MAX_IMAGE_BYTES = 5 * 1024 * 1024;", "const MAX_FORM_BYTES = MAX_IMAGE_BYTES + 128 * 1024;", "const STORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;"]) assert.ok(lib.includes(text), text);
});

const SOURCES = [UPLOADER, FORM, DETAIL, ROUTE, LIB, LIMITER, LABELS];

test("(f) visible texts: only the two audit labels are new; the URL box label is gone; the rest moved", () => {
  // Across all changed files together (texts moved from the route to the lib count as unchanged).
  const count = new Map<string, number>();
  for (const path of SOURCES) {
    for (const text of visibleStrings(showAt(BASE, path))) count.set(text, (count.get(text) ?? 0) - 1);
    for (const text of visibleStrings(at(path))) count.set(text, (count.get(text) ?? 0) + 1);
  }
  const added = [...count].filter(([, n]) => n > 0).map(([text]) => text).sort();
  const removed = [...count].filter(([, n]) => n < 0).map(([text]) => text).sort();
  // Code, not shown: the audit entity type and the TypeScript Promise type of the new handlers.
  // Reused: the existing storage-failure text, now also used when the audit row cannot be written.
  const baseRoute = showAt(BASE, ROUTE);
  const reused = added.filter((text) => baseRoute.includes(`"${text}"`));
  assert.deepEqual(reused, ["Şəkil yadda saxlanıla bilmədi."]);
  assert.deepEqual(added.filter((text) => !["Store", "Promise"].includes(text) && !reused.includes(text)), ["Admin mağaza şəkli sildi", "Admin mağaza şəkli yüklədi"]);
  // Gone for good: only the URL box label. The guard texts were written twice in the old route (POST and DELETE) and
  // now once in the shared guard, so they show as one fewer copy but are still there.
  const lib = at(LIB);
  assert.deepEqual(removed.filter((text) => !lib.includes(`"${text}"`)), ["Şəkil URL-ləri (hər sətirdə biri)"]);
  assert.deepEqual(removed.filter((text) => lib.includes(`"${text}"`)), ["Mağaza identifikatoru yanlışdır", "Mağaza tapılmadı", "İcazə yoxdur"].sort());
});

test("(g) scope: exact files; no customer, seller page, legal, prisma or package file", () => {
  // + current-tree pins: limiter call sites (multi-process) and two security invariants that now read the lib file the
  // admin assets validation moved to (sec-fix-2 body caps, deps-update-1 allowed image types).
  const expected = [...SOURCES, "scripts/admin-products-2.test.ts", "scripts/multi-process.test.ts", "scripts/sec-fix-2.test.ts", "scripts/deps-update-1.test.ts"].sort();
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(BASE, TASK, "app/(customer)", "app/vendor", "app/api/vendor", "lib/storage", "lib/legal-versions.ts", "prisma", "package.json", "package-lock.json"), []);
});
