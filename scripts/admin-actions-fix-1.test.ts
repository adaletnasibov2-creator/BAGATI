/**
 * ADMIN-ACTIONS-FIX-1 (release-output/admin-actions-audit-1-report.md). Unit part; the database effects are proven on
 * the 5433 verify cluster by scripts/admin-actions-fix-1.integration.test.ts and by the browser run in the report.
 * F1: the account status control on /admin/customers/<id> and /admin/vendors/<id> was an inverted checkbox (ticking
 *     "Hesabı deaktiv et" sent isActive:true). Now one button sends the opposite of the current state; the write and
 *     its audit happen only when the value changes; deactivating ends the user's sessions; never the admin himself.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { setUserActiveAudited, type AuditedWriteDb } from "../lib/admin-audited-writes";
import { USER_STATUS_TEXT, userStatusButtonLabel, userStatusConfirm, userStatusPayload } from "../lib/admin-user-status";

const root = process.cwd();
const BASE = "6031072";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
const atBase = (path: string) => { try { return git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; } };
const files = (dir: string): string[] => readdirSync(resolve(root, dir)).flatMap((name) => {
  const path = join(dir, name);
  return statSync(resolve(root, path)).isDirectory() ? files(path) : /\.(tsx?|mts)$/.test(name) ? [path.replace(/\\/g, "/")] : [];
});

// ---- F1 ----------------------------------------------------------------------------------------------------------
test("F1: the button does what its label says (active -> 'Hesabı deaktiv et' sends false; inactive -> 'Hesabı aktiv et' sends true)", () => {
  assert.equal(userStatusButtonLabel(true), "Hesabı deaktiv et");
  assert.deepEqual(userStatusPayload("u-1", true), { id: "u-1", isActive: false });
  assert.equal(userStatusButtonLabel(false), "Hesabı aktiv et");
  assert.deepEqual(userStatusPayload("u-1", false), { id: "u-1", isActive: true });
  for (const current of [true, false]) assert.equal(typeof userStatusPayload("u", current).isActive, "boolean");
  // Deactivating asks the page's existing question; activating does not ask.
  assert.equal(userStatusConfirm("customer", true), "Müştəri hesabının statusunu dəyişmək istəyirsiniz?");
  assert.equal(userStatusConfirm("vendor", true), "Satıcı hesabının statusunu dəyişmək istəyirsiniz?");
  assert.equal(userStatusConfirm("customer", false), null);
  assert.equal(userStatusConfirm("vendor", false), null);
});

test("F1: both detail pages use the button; the button asks before the request and refreshes after it", () => {
  assert.match(read("app/admin/_sections/customer-detail.tsx"), /<AdminUserStatusButton userId=\{user\.id\} isActive=\{user\.isActive\} kind="customer"\/>/);
  assert.match(read("app/admin/_sections/vendor-detail.tsx"), /<AdminUserStatusButton userId=\{vendor\.user\.id\} isActive=\{vendor\.user\.isActive\} kind="vendor"\/>/);
  const button = read("components/admin-user-status-button.tsx");
  const ask = button.indexOf("if (question && !(await confirm({ message: question, danger: true }))) return;");
  assert.ok(ask > 0 && ask < button.indexOf("await fetch("), "asks before the request");
  assert.match(button, /fetch\("\/api\/admin\/users", \{ method: "PATCH", headers: \{ "Content-Type": "application\/json" \}, body: JSON\.stringify\(userStatusPayload\(userId, isActive\)\) \}\)/);
  assert.ok(button.indexOf("await freshPage();") > button.indexOf("await fetch("), "refreshes after a successful save");
});

test("F1: no inverted checkbox is left anywhere in the admin (no checkbox field whose value is a negation)", () => {
  const sources = [...files("app/admin"), ...files("components").filter((path) => /\/admin[-/]/.test(path))];
  assert.ok(sources.length > 40);
  for (const path of sources) {
    const text = read(path);
    assert.doesNotMatch(text, /type:\s*"checkbox",\s*value:\s*!/, `${path}: checkbox with a negated value`);
    assert.doesNotMatch(text, /value:\s*![^,}]*,\s*type:\s*"checkbox"/, `${path}: checkbox with a negated value`);
    assert.doesNotMatch(text, /defaultChecked=\{!/, `${path}: checkbox ticked by a negation`);
  }
});

test("F1: no new visible text: the four texts are the existing words of the two pages at the base commit", () => {
  const base = atBase("app/admin/_sections/customer-detail.tsx") + atBase("app/admin/_sections/vendor-detail.tsx");
  for (const text of Object.values(USER_STATUS_TEXT)) assert.ok(base.includes(`"${text}"`), `existing: ${text}`);
  // The button's own messages are the generic admin form's words.
  const form = atBase("components/admin-mutation-form.tsx");
  for (const text of ["Gözləyin…", "Dəyişiklik yadda saxlanıldı.", "Əməliyyat tamamlanmadı"]) assert.ok(form.includes(text), text);
  // The route's two answers already existed in the same route file.
  const route = atBase("app/api/admin/[...resource]/route.ts");
  for (const text of ['"İcazə yoxdur"', '"Qeyd tapılmadı"']) assert.ok(route.includes(text), text);
});

type Op = { model: string; op: string; args: Record<string, unknown> };
function userDb(row: { isActive: boolean; role: string } | null) {
  const ops: Op[] = [];
  let transactions = 0;
  const tx = {
    user: {
      updateMany: async (args: { where: { isActive: boolean }; data: { isActive: boolean } }) => {
        ops.push({ model: "user", op: "updateMany", args });
        if (!row || !["CUSTOMER", "VENDOR"].includes(row.role) || row.isActive !== args.where.isActive) return { count: 0 };
        row.isActive = args.data.isActive;
        return { count: 1 };
      },
      findFirst: async (args: Record<string, unknown>) => { ops.push({ model: "user", op: "findFirst", args }); return row && ["CUSTOMER", "VENDOR"].includes(row.role) ? { id: "u-1", ...row } : null; },
    },
    authSession: { updateMany: async (args: Record<string, unknown>) => { ops.push({ model: "authSession", op: "updateMany", args }); return { count: 2 }; } },
    auditLog: { create: async (args: Record<string, unknown>) => { ops.push({ model: "auditLog", op: "create", args }); return {}; } },
  };
  const db = { $transaction: async (run: (client: unknown) => Promise<unknown>) => { transactions += 1; return run(tx); } } as unknown as AuditedWriteDb;
  return { db, ops, transactions: () => transactions };
}

test("F1: a click that changes nothing writes no audit and revokes nothing (stale page / double click)", async () => {
  for (const isActive of [true, false]) {
    const { db, ops } = userDb({ isActive, role: "CUSTOMER" });
    const outcome = await setUserActiveAudited(db, "admin-1", "u-1", isActive);
    assert.equal(outcome.kind, "UNCHANGED");
    assert.deepEqual(ops.map((o) => `${o.model}.${o.op}`), ["user.updateMany", "user.findFirst"]);
  }
});

test("F1: deactivating ends the user's open sessions and audits it; activating does not touch sessions", async () => {
  const off = userDb({ isActive: true, role: "VENDOR" });
  const result = await setUserActiveAudited(off.db, "admin-1", "u-1", false);
  assert.deepEqual(result, { kind: "UPDATED", item: { id: "u-1", isActive: false, role: "VENDOR" }, sessionsRevoked: 2 });
  const revoke = off.ops.find((o) => o.model === "authSession")!;
  assert.deepEqual((revoke.args as { where: unknown }).where, { userId: "u-1", revokedAt: null });
  assert.ok((revoke.args as { data: { revokedAt: unknown } }).data.revokedAt instanceof Date);
  assert.equal(off.transactions(), 1, "one transaction");
  const on = userDb({ isActive: false, role: "CUSTOMER" });
  assert.equal((await setUserActiveAudited(on.db, "admin-1", "u-1", true)).kind, "UPDATED");
  assert.ok(!on.ops.some((o) => o.model === "authSession"));
});

test("F1: the admin never changes his own account, and only CUSTOMER / VENDOR accounts are touched", async () => {
  const self = userDb({ isActive: true, role: "CUSTOMER" });
  assert.deepEqual(await setUserActiveAudited(self.db, "admin-1", "admin-1", false), { kind: "SELF" });
  assert.equal(self.transactions(), 0, "nothing is even read");
  const admin = userDb({ isActive: true, role: "ADMIN" });
  assert.deepEqual(await setUserActiveAudited(admin.db, "admin-1", "u-1", false), { kind: "NOT_FOUND" });
  assert.ok(!admin.ops.some((o) => o.model === "auditLog"));
  const missing = userDb(null);
  assert.deepEqual(await setUserActiveAudited(missing.db, "admin-1", "u-1", false), { kind: "NOT_FOUND" });
  const route = read("app/api/admin/[...resource]/route.ts");
  assert.match(route, /if \(outcome\.kind === "SELF"\) return NextResponse\.json\(\{ error: "İcazə yoxdur" \}, \{ status: 403 \}\);/);
  assert.match(route, /if \(outcome\.kind === "NOT_FOUND"\) return NextResponse\.json\(\{ error: "Qeyd tapılmadı" \}, \{ status: 404 \}\);/);
});

// ---- F2 ----------------------------------------------------------------------------------------------------------
test("F2: 'Təsdiqlə' is offered on an ACTIVE store only for the legal re-review; the server refuses it otherwise", () => {
  const ui = read("components/admin-store-review-actions.tsx");
  assert.match(ui, /props\.status === "ACTIVE" \? \(props\.legalInfoApproved \? \["suspend"\] as const : \["approve", "suspend"\] as const\)/);
  const tx = read("lib/store-review-transaction.ts");
  assert.match(tx, /if \(input\.action === "approve" && store\.status === "ACTIVE" && store\.legalInfoApproved\) return \{ kind: "INVALID_DECISION" as const, error: "INVALID_STATUS" as const, missing \};/);
  // The refusal reuses the route's existing answer for INVALID_STATUS.
  assert.ok(atBase("app/api/admin/stores/[storeId]/review/route.ts").includes('"Bu statusda seçilmiş qərar mümkün deyil."'));
});

test("F2: approving an already ACTIVE store keeps its visibility (a hidden store stays hidden); new approvals still open", () => {
  const tx = read("lib/store-review-transaction.ts");
  assert.match(tx, /const keepsVisibility = input\.action === "approve" && store\.status === "ACTIVE";/);
  assert.match(tx, /isActive: keepsVisibility \? store\.isActive : true,/);
  // A hidden store then gets the existing blocker text (no new words) and no drafts are published.
  assert.ok(atBase("lib/admin-store-product-publishing.ts").includes('"Mağazanın ictimai görünürlüyü aktiv deyil."'));
});

// ---- F3 ----------------------------------------------------------------------------------------------------------
test("F3: every Store relation that would block (Restrict) or silently lose history (Cascade) is a deletion blocker", () => {
  const schema = read("prisma/schema.prisma");
  const storeModel = /model Store \{([\s\S]*?)\n\}/.exec(schema)![1];
  const models = new Set([...schema.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]));
  // Rows that point AT the store (back-relations); fields the store itself points to (vendor, city, ...) carry `fields:`.
  const relations = [...storeModel.matchAll(/^\s+(\w+)\s+([A-Z]\w*)(\[\]|\?)?([^\n]*)$/gm)].filter((m) => models.has(m[2]) && !/@relation\([^)]*fields:/.test(m[4])).map((m) => m[1]);
  // Relations that may go with the store: its own sign-up tokens, push endpoints (SetNull), the homepage pick.
  // SELLER-API-1: the store's own API keys and their request journal (stock history keeps its rows, key link SetNull).
  const harmless = new Set(["notificationEmailTokens", "pushSubscriptions", "homepageFeatured", "sellerApiKeys", "sellerApiLogs"]);
  // STOCK-PRICE-EXCEL-1: past Excel/CSV updates. They name products, and a store with products is never deleted.
  harmless.add("stockPriceBatches");
  const counted = /_count: \{ select: \{ ([^}]*) \} \}/.exec(read("app/api/admin/stores/[storeId]/route.ts"))![1];
  for (const relation of relations) {
    if (harmless.has(relation)) continue;
    if (relation === "subscription") { assert.match(read("app/api/admin/stores/[storeId]/route.ts"), /hasSubscription: Boolean\(store\.subscription\)/); continue; }
    assert.ok(counted.includes(`${relation}: true`), `${relation} is counted before a permanent delete`);
  }
  assert.ok(relations.includes("complimentaryEntitlements") && relations.includes("conversations") && relations.includes("inquiries") && relations.includes("catalogImportJobs"));
});

test("F3: a grant, a conversation, a block, an inquiry or an import job keeps the store (archived instead of deleted)", async () => {
  const { getStoreDeletionBlockers } = await import("../lib/admin-store-deletion");
  const empty = { products: 0, storeOrders: 0, promotions: 0, commissions: 0, notifications: 0, returnRequests: 0, productImports: 0, hasSubscription: false, complimentaryEntitlements: 0, conversations: 0, conversationBlocks: 0, inquiries: 0, catalogImportJobs: 0 };
  assert.deepEqual(getStoreDeletionBlockers(empty), []);
  for (const key of ["complimentaryEntitlements", "conversations", "conversationBlocks", "inquiries", "catalogImportJobs"] as const) {
    assert.deepEqual(getStoreDeletionBlockers({ ...empty, [key]: 1 }), [key]);
  }
  // The detail page leaves only when the store is really gone; an archive keeps the page and its message.
  assert.match(read("components/admin-store-archive-action.tsx"), /if \(action === "delete" && redirectToList && result\.deleted\) router\.replace\("\/admin\/stores"\);/);
});

// ---- F8 ----------------------------------------------------------------------------------------------------------
test("F8: support status: the same status writes nothing and no audit; a new one writes and audits once", async () => {
  const { setTicketStatusAudited } = await import("../lib/admin-audited-writes");
  const ticketDb = (status: string | null) => {
    const ops: string[] = [];
    const tx = {
      supportTicket: {
        updateMany: async ({ where, data }: { where: { status: { not: string } }; data: { status: string } }) => { ops.push("updateMany"); if (status === null || status === data.status || where.status.not !== data.status) return { count: 0 }; status = data.status; return { count: 1 }; },
        findUnique: async () => { ops.push("findUnique"); return status === null ? null : { id: "t-1", status }; },
      },
      auditLog: { create: async () => { ops.push("audit"); return {}; } },
    };
    return { db: { $transaction: async (run: (client: unknown) => Promise<unknown>) => run(tx) } as unknown as AuditedWriteDb, ops };
  };
  const same = ticketDb("OPEN");
  assert.deepEqual(await setTicketStatusAudited(same.db, "admin-1", "t-1", "OPEN"), { kind: "UNCHANGED", item: { id: "t-1", status: "OPEN" } });
  assert.deepEqual(same.ops, ["updateMany", "findUnique"]);
  const next = ticketDb("OPEN");
  assert.deepEqual(await setTicketStatusAudited(next.db, "admin-1", "t-1", "RESOLVED"), { kind: "UPDATED", item: { id: "t-1", status: "RESOLVED" } });
  assert.deepEqual(next.ops, ["updateMany", "findUnique", "audit"]);
  assert.deepEqual(await setTicketStatusAudited(ticketDb(null).db, "admin-1", "t-1", "RESOLVED"), { kind: "NOT_FOUND" });
  assert.match(read("app/api/admin/[...resource]/route.ts"), /const outcome = await setTicketStatusAudited\(db, admin\.id, id, parsed\.data\.status\);\s*if \(outcome\.kind === "NOT_FOUND"\) return NextResponse\.json\(\{ error: "Qeyd tapılmadı" \}, \{ status: 404 \}\);/);
});

test("F8: product status: saving the current status returns before any write or audit row", () => {
  const route = read("app/api/admin/[...resource]/route.ts");
  const unchanged = route.indexOf('if (current.status === parsed.data.status) return { kind: "UNCHANGED" as const, item: { id: current.id, status: current.status } };');
  assert.ok(unchanged > 0, "unchanged guard");
  assert.ok(unchanged < route.indexOf("const changed = await tx.product.updateMany({ where: { id, storeId: current.storeId, status: current.status }"), "before the write");
  assert.ok(unchanged < route.indexOf("action: `PRODUCT_${parsed.data.status}`"), "before the audit row");
  assert.match(route, /if \(outcome\.kind === "UNCHANGED"\) return NextResponse\.json\(\{ item: outcome\.item, changed: false \}\);/);
});

test("F8: the product edit audit lists only the fields whose stored value changed", async () => {
  const { changedProductEditFields } = await import("../lib/admin-product-update");
  const before = { name: "Köynək", description: null, sku: "k-1", price: "19.90", discountPrice: null, categoryId: "c1", brandId: null, images: ["/a.jpg"], inventory: [{ variantId: null, quantity: 5, lowStockThreshold: 5 }], variants: [] };
  const all = ["name", "description", "sku", "price", "discountPrice", "categoryId", "brandId", "images", "quantity", "lowStockThreshold", "variantsEnabled", "variants"];
  assert.deepEqual(changedProductEditFields(before, { ...before }, all), [], "nothing changed -> no field listed");
  assert.deepEqual(changedProductEditFields(before, { ...before, price: 19.9 }, all), [], "19.90 and 19.9 are the same price");
  assert.deepEqual(changedProductEditFields(before, { ...before, price: "21.00", inventory: [{ variantId: null, quantity: 7, lowStockThreshold: 5 }] }, all), ["price", "quantity"]);
  const withVariant = { ...before, variants: [{ id: "v1", name: "S", sku: "k-1-s", price: null, discountPrice: null, isActive: true, options: { Ölçü: "S" }, images: [], inventory: [{ variantId: "v1", quantity: 2, lowStockThreshold: 5 }] }] };
  assert.deepEqual(changedProductEditFields(before, withVariant, all), ["variantsEnabled", "variants"]);
  assert.deepEqual(changedProductEditFields(withVariant, { ...withVariant, variants: [{ ...withVariant.variants[0], inventory: [{ variantId: "v1", quantity: 3, lowStockThreshold: 5 }] }] }, all), ["variantsEnabled", "variants"], "variant stock change");
  assert.match(read("lib/admin-product-update.ts"), /changedFields: changedProductEditFields\(product, afterSnapshot, Object\.keys\(values\)\),/);
});

// ---- F9 ----------------------------------------------------------------------------------------------------------
async function homepagePngRequest() {
  const { default: sharp } = await import("sharp");
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 10, g: 120, b: 90 } } }).png().toBuffer();
  const form = new FormData();
  form.set("file", new File([new Uint8Array(png)], "banner.png", { type: "image/png" }));
  return new Request("http://localhost/api/admin/homepage/assets", { method: "POST", body: form });
}
function homepageHarness(options: { allow?: boolean; failAudit?: boolean; admin?: boolean } = {}) {
  const saved: string[] = [], deleted: string[] = [], audits: unknown[] = [];
  const deps = {
    requireAdmin: async () => (options.admin === false ? null : { id: "admin-1" }),
    csrf: () => null,
    allow: () => options.allow !== false,
    namespace: "homepage",
    storage: () => ({
      save: async (namespace: string) => { const key = `${namespace}/0f3c2a1b-1111-4222-8333-444455556666.png`; saved.push(key); return { key, url: `/uploads/${key}` }; },
      delete: async (_namespace: string, key: string) => { deleted.push(key); },
    }) as never,
    audit: async (data: unknown) => { if (options.failAudit) throw new Error("audit failed"); audits.push(data); },
    withSlot: <T>(work: () => Promise<T>) => work(),
  };
  return { deps, saved, deleted, audits };
}

test("F9: a homepage / logo / category upload writes ONE audit row (key, type, size; no content)", async () => {
  const { handleAdminHomepageAssetUpload } = await import("../lib/admin-homepage-assets");
  const h = homepageHarness();
  const response = await handleAdminHomepageAssetUpload(await homepagePngRequest(), h.deps);
  assert.equal(response.status, 201);
  assert.equal(h.saved.length, 1);
  assert.equal(h.audits.length, 1);
  const audit = h.audits[0] as { metadata: { sizeBytes: number } };
  assert.deepEqual({ ...audit, metadata: { ...audit.metadata, sizeBytes: typeof audit.metadata.sizeBytes } }, {
    actorId: "admin-1", action: "ADMIN_HOMEPAGE_ASSET_UPLOAD", entityType: "SiteAsset", entityId: "homepage",
    metadata: { key: "homepage/0f3c2a1b-1111-4222-8333-444455556666.png", fileType: "png", sizeBytes: "number" },
  });
});

test("F9: no stored file without its audit row; the rate limit answers before reading the file; admins only", async () => {
  const { handleAdminHomepageAssetUpload } = await import("../lib/admin-homepage-assets");
  const broken = homepageHarness({ failAudit: true });
  const failed = await handleAdminHomepageAssetUpload(await homepagePngRequest(), broken.deps);
  assert.equal(failed.status, 503);
  assert.deepEqual(broken.deleted, broken.saved, "the stored file is removed again");
  const limited = homepageHarness({ allow: false });
  assert.equal((await handleAdminHomepageAssetUpload(await homepagePngRequest(), limited.deps)).status, 429);
  assert.deepEqual(limited.saved, []);
  const guest = homepageHarness({ admin: false });
  assert.equal((await handleAdminHomepageAssetUpload(await homepagePngRequest(), guest.deps)).status, 403);
  assert.deepEqual(guest.saved, []);
  const route = read("app/api/admin/homepage/assets/route.ts");
  assert.match(route, /allow: \(adminId\) => allowAdminRequest\("admin-homepage-assets", adminId, request\.headers, ADMIN_HOMEPAGE_ASSETS_RATE_LIMIT\),/);
  assert.match(route, /audit: async \(data\) => \{ await prisma\.auditLog\.create\(\{ data \}\); \},/);
});

test("F9: the upload code moved unchanged (same checks and the route's existing texts)", () => {
  const before = atBase("app/api/admin/homepage/assets/route.ts");
  const lib = read("lib/admin-homepage-assets.ts");
  for (const line of [
    'if (error instanceof Error && error.message === "BODY_TOO_LARGE") return NextResponse.json({ error: "Şəkil 5 MB-dan kiçik olmalıdır" }, { status: 413 });',
    'if (!(file instanceof File)) return NextResponse.json({ error: "Yükləmək üçün şəkil seçin" }, { status: 400 });',
    'if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return NextResponse.json({ error: "Yalnız JPEG, PNG və WebP şəkilləri qəbul edilir" }, { status: 415 });',
    'if (!validated) return NextResponse.json({ error: "Fayl etibarlı JPEG, PNG və ya WebP şəkli deyil" }, { status: 415 });',
    '? "Şəkil yaddaşı sazlanmayıb. Davamlı S3 yaddaşı və server tərəfində etimadnamələr konfiqurasiya edilməlidir."',
    ': "Şəkil yadda saxlanıla bilmədi";',
  ]) {
    assert.ok(before.includes(line), `base: ${line}`);
    assert.ok(lib.includes(line), `lib: ${line}`);
  }
});

// ---- F10 / F12 ---------------------------------------------------------------------------------------------------
test("F10: both draft-publish buttons record the run with ONE store-level action (ADMIN_STORE_PUBLISH_DRAFTS)", async () => {
  const { publishDraftsAuditData } = await import("../lib/admin-store-publish-drafts");
  const products = { totalDrafts: 3, published: [{ id: "p1", name: "A" }], skipped: [{ id: "p2", name: "B", reasons: ["x"] }, { id: "p3", name: "C", reasons: ["y"] }] };
  assert.deepEqual(publishDraftsAuditData({ adminId: "admin-1", storeId: "s-1", products, plan: "PRO", storeBlocked: false }), {
    actorId: "admin-1", action: "ADMIN_STORE_PUBLISH_DRAFTS", entityType: "Store", entityId: "s-1",
    metadata: { totalDrafts: 3, published: 1, skipped: 2, plan: "PRO", storeBlocked: false },
  });
  assert.deepEqual(publishDraftsAuditData({ adminId: "a", storeId: "s", products, plan: null, storeBlocked: true, reason: "yoxlama" }).metadata, { totalDrafts: 3, published: 1, skipped: 2, plan: null, storeBlocked: true, reason: "yoxlama" });
  // "Hazır qaralamaları yayımla" and the re-check button on a visible store both use it.
  assert.match(read("lib/admin-store-publish-drafts.ts"), /await tx\.auditLog\.create\(\{ data: publishDraftsAuditData\(\{ adminId: input\.adminId, storeId: store\.id, products,/);
  const activation = read("app/api/admin/stores/[storeId]/activation/route.ts");
  assert.match(activation, /if \(products && !changedVisibility\) \{\s*await tx\.auditLog\.create\(\{ data: publishDraftsAuditData\(\{ adminId: admin\.id, storeId: store\.id, products,/);
  // Per-product rows are unchanged (shared publisher).
  assert.match(read("lib/admin-store-product-publishing.ts"), /action: "ADMIN_STORE_AUTO_PUBLISH_PRODUCT",/);
});

test("F12: the unreachable second 'subscriptions' PATCH branch is gone; the store status form passes no ignored props", () => {
  const route = read("app/api/admin/[...resource]/route.ts");
  assert.equal(route.split('if (section === "subscriptions") {').length, 2, "exactly one subscriptions branch");
  assert.doesNotMatch(route, /SUBSCRIPTION_ADMIN_\$\{/);
  // The remaining branch returns on every path (the reason the removed one never ran).
  const branch = route.slice(route.indexOf('if (section === "subscriptions") {'), route.indexOf("const idSchema = z.object({ id: z.string().min(1) });"));
  assert.match(branch, /if \(!parsed\.success\) return /);
  assert.match(branch, /try \{[\s\S]*return NextResponse\.json\(\{ item: result\.item,[\s\S]*\} catch \(error\) \{\s*return createFailure\(/);
  // StatusForm renders AdminStoreActivationAction for stores and never used button / confirm there.
  assert.match(read("app/admin/_sections/shared.tsx"), /if\(resource==="stores"\)return <AdminStoreActivationAction storeId=\{id\} status=\{status\} isActive=\{isActive\} legalInfoApproved=\{legalInfoApproved\}\/>;/);
  assert.match(read("app/admin/_sections/store-detail.tsx"), /<StatusForm resource="stores" id=\{store\.id\} status=\{store\.status\} options=\{storeStatuses\} isActive=\{store\.isActive\} legalInfoApproved=\{store\.legalInfoApproved\}\/>/);
});

// ---- F6 ----------------------------------------------------------------------------------------------------------
test("F6: about / privacy / terms (code texts) cannot be saved or restored at a direct URL; help still can", async () => {
  const { CODE_LEGAL_PAGE_SLUGS, CONTENT_PAGE_SLUGS, isEditableContentPageSlug } = await import("../lib/content-pages");
  assert.deepEqual([...CODE_LEGAL_PAGE_SLUGS].sort(), ["about", "privacy", "terms"]);
  assert.deepEqual(CONTENT_PAGE_SLUGS.filter((slug) => isEditableContentPageSlug(slug)), ["help"]);
  assert.equal(isEditableContentPageSlug("seller-terms"), false);
  // The same three the admin list already hides.
  assert.match(read("app/admin/_sections/pages.tsx"), /STATIC_LEGAL_PAGE_SLUGS: readonly string\[\] = \["about", "privacy", "terms"\];/);
  for (const file of ["app/api/admin/pages/[slug]/route.ts", "app/api/admin/pages/[slug]/restore/route.ts"]) {
    assert.match(read(file), /if \(!isEditableContentPageSlug\(slug\)\) return NextResponse\.json\(\{ error: "Səhifə tapılmadı" \}, \{ status: 404, headers \}\);/, file);
    assert.doesNotMatch(read(file), /isContentPageSlug\(/, `${file}: no other slug gate`);
    assert.ok(atBase(file).includes('"Səhifə tapılmadı"'), `${file}: existing text`);
  }
  assert.match(read("app/admin/_sections/page-editor.tsx"), /if \(!isEditableContentPageSlug\(slug\)\) notFound\(\);/);
});

// ---- F14 ---------------------------------------------------------------------------------------------------------
test("F14: every admin session revoke and its audit row are written in ONE transaction", () => {
  const sessions = read("lib/admin-sessions.ts");
  const single = sessions.slice(sessions.indexOf("export async function revokeOwnSession"), sessions.indexOf("export async function revokeOtherOwnSessions"));
  const others = sessions.slice(sessions.indexOf("export async function revokeOtherOwnSessions"));
  for (const [name, body, action] of [["single", single, "ADMIN_SESSION_REVOKED"], ["others", others, "ADMIN_SESSIONS_REVOKED"]] as const) {
    const opens = body.indexOf("prisma.$transaction(async (tx) => {");
    assert.ok(opens > 0, `${name}: transaction`);
    assert.ok(body.indexOf("tx.authSession.updateMany(") > opens, `${name}: revoke on the transaction client`);
    assert.ok(body.indexOf(`tx.auditLog.create({ data: { actorId: userId, action: "${action}"`) > body.indexOf("tx.authSession.updateMany("), `${name}: audit after the revoke, same transaction`);
    assert.doesNotMatch(body, /prisma\.(authSession|auditLog)\./, `${name}: nothing outside the transaction`);
  }
  // The 2FA activation keeps using the audited helper (now transactional).
  assert.match(read("app/api/admin/2fa/activate/route.ts"), /revokeOtherOwnSessions\(actor\.userId, null, "2fa-enrolled"\)/);
});
