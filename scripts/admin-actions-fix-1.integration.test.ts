/**
 * ADMIN-ACTIONS-FIX-1 against the isolated verification PostgreSQL cluster (real rows, real constraints).
 *
 * Safety: uses ONLY BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL and refuses unless the host is loopback, the port is
 * exactly 5433 and the database name contains "verify". The schema parameter is REPLACED with the scratch schema
 * ADMIN_ACTIONS_TEST_SCHEMA (default "aa1"), which must already hold the migrated tables (prisma migrate deploy into the
 * scratch schema); the test never applies migrations, never reads DATABASE_URL from a file and never connects to 5432.
 * Rows are tagged with a random id and left in the scratch schema, which is dropped after the run. It skips
 * (NOT VERIFIED) when the variable, the cluster or the scratch schema is missing.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";

const VERIFY_URL_ENV = "BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL";

function guardedScratchUrl(): { url: string; schema: string } | { refuse: string } | { skip: string } {
  const raw = process.env[VERIFY_URL_ENV];
  if (!raw) return { skip: `${VERIFY_URL_ENV} is not set` };
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return { refuse: `${VERIFY_URL_ENV} is not a valid URL` }; }
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) return { refuse: "verify database host must be loopback" };
  if (parsed.port !== "5433") return { refuse: "verify database port must be exactly 5433" };
  if (!database.includes("verify")) return { refuse: "verify database name must contain \"verify\"" };
  const schema = process.env.ADMIN_ACTIONS_TEST_SCHEMA || "aa1";
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(schema) || schema === "public" || schema === "scale_audit") return { refuse: "scratch schema name not allowed" };
  parsed.searchParams.set("schema", schema);
  if (parsed.searchParams.getAll("schema").join() !== schema) return { refuse: "schema parameter not replaced" };
  return { url: parsed.toString(), schema };
}

test("ADMIN-ACTIONS-FIX-1: admin writes change exactly what their labels say (real database)", { timeout: 180_000 }, async (t) => {
  const guard = guardedScratchUrl();
  if ("skip" in guard) return t.skip(`NOT VERIFIED: ${guard.skip}`);
  if ("refuse" in guard) throw new Error(`Refusing to run: ${guard.refuse}.`);
  // Every client in this process (including lib/prisma's) lands on the scratch schema of the verify database.
  process.env.DATABASE_URL = guard.url;
  process.env.SESSION_SECRET ??= "bagati-isolated-admin-actions-test-secret-32";
  const prisma = new PrismaClient({ datasources: { db: { url: guard.url } } });
  try {
    let where: Array<{ db: string; port: number; schema: string }>;
    try { where = await prisma.$queryRaw`SELECT current_database() AS db, inet_server_port() AS port, current_schema() AS schema`; }
    catch { return t.skip("NOT VERIFIED: verify database on 127.0.0.1:5433 is unreachable"); }
    assert.ok(where[0]?.db.includes("verify"));
    assert.equal(Number(where[0]?.port), 5433);
    assert.equal(where[0]?.schema, guard.schema);
    const tables = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = ${guard.schema} AND table_name IN ('User', 'Store', 'AuthSession', 'StoreComplimentaryEntitlement')`;
    if (Number(tables[0]?.n) !== 4) return t.skip(`NOT VERIFIED: scratch schema ${guard.schema} is not migrated`);

    const tag = randomUUID().replace(/-/g, "").slice(0, 10);
    const audits = (entityId: string, action?: string) => prisma.auditLog.count({ where: { entityId, ...(action ? { action } : {}) } });
    const city = await prisma.city.create({ data: { name: `AA City ${tag}`, slug: `aa-city-${tag}` } });
    const category = await prisma.category.create({ data: { name: `AA Cat ${tag}`, slug: `aa-cat-${tag}` } });
    const admin = await prisma.user.create({ data: { email: `admin-${tag}@aa.invalid`, passwordHash: "x", role: "ADMIN", emailVerifiedAt: new Date() } });
    const vendorUser = async (label: string) => prisma.user.create({ data: { email: `${label}-${tag}@aa.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: label, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: `${label} Sahibkar`, voen: "1234567891" } } }, include: { vendorProfile: true } });
    const session = (userId: string) => prisma.authSession.create({ data: { id: randomUUID(), userId, expiresAt: new Date(Date.now() + 3_600_000) } });

    await t.test("F1: customer deactivate / repeat / activate / self / admin target", async () => {
      const { setUserActiveAudited } = await import("../lib/admin-audited-writes");
      const customer = await prisma.user.create({ data: { email: `customer-${tag}@aa.invalid`, passwordHash: "x", role: "CUSTOMER", emailVerifiedAt: new Date() } });
      await session(customer.id); await session(customer.id);
      const off = await setUserActiveAudited(prisma as never, admin.id, customer.id, false);
      assert.equal(off.kind, "UPDATED");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: customer.id } })).isActive, false);
      assert.equal(await prisma.authSession.count({ where: { userId: customer.id, revokedAt: null } }), 0, "every open session ended");
      const row = await prisma.auditLog.findFirstOrThrow({ where: { entityId: customer.id, action: "USER_DEACTIVATE" } });
      assert.deepEqual(row.metadata, { previousIsActive: true, nextIsActive: false, sessionsRevoked: 2 });
      assert.equal((await setUserActiveAudited(prisma as never, admin.id, customer.id, false)).kind, "UNCHANGED");
      assert.equal(await audits(customer.id), 1, "a repeated click writes no audit row");
      assert.equal((await setUserActiveAudited(prisma as never, admin.id, customer.id, true)).kind, "UPDATED");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: customer.id } })).isActive, true);
      assert.equal(await audits(customer.id, "USER_ACTIVATE"), 1);
      assert.deepEqual(await setUserActiveAudited(prisma as never, admin.id, admin.id, false), { kind: "SELF" });
      assert.deepEqual(await setUserActiveAudited(prisma as never, customer.id, admin.id, false), { kind: "NOT_FOUND" }, "an ADMIN account is never changed here");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).isActive, true);
    });

    await t.test("F8: support status writes and audits only on a real change", async () => {
      const { setTicketStatusAudited } = await import("../lib/admin-audited-writes");
      const ticket = await prisma.supportTicket.create({ data: { userId: admin.id, subject: "AA", message: "AA test", status: "OPEN" } });
      assert.equal((await setTicketStatusAudited(prisma as never, admin.id, ticket.id, "OPEN")).kind, "UNCHANGED");
      assert.equal(await audits(ticket.id), 0);
      assert.equal((await setTicketStatusAudited(prisma as never, admin.id, ticket.id, "RESOLVED")).kind, "UPDATED");
      assert.equal((await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "RESOLVED");
      assert.equal(await audits(ticket.id, "TICKET_RESOLVED"), 1);
      assert.deepEqual(await setTicketStatusAudited(prisma as never, admin.id, `missing-${tag}`, "OPEN"), { kind: "NOT_FOUND" });
    });

    await t.test("F2: approve on an ACTIVE store keeps a hidden store hidden; refused when legal info is approved", async () => {
      const { runStoreReviewTransaction } = await import("../lib/store-review-transaction");
      const seller = await vendorUser("f2");
      const store = await prisma.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `F2 ${tag}`, slug: `f2-${tag}`, status: "ACTIVE", isActive: false, legalInfoApproved: false } });
      await prisma.storeComplimentaryEntitlement.create({ data: { storeId: store.id, grantedByAdminId: admin.id, grantReason: "AA scratch grant", tier: "BASIC" } });
      const draft = await prisma.product.create({ data: { storeId: store.id, name: "F2 draft", slug: `f2-draft-${tag}`, price: "10.00", categoryId: category.id, status: "DRAFT", images: ["/uploads/x.png"] } });
      await prisma.inventory.create({ data: { productId: draft.id, quantity: 3 } });
      const review = (action: "approve") => prisma.$transaction((tx) => runStoreReviewTransaction(tx, { storeId: store.id, adminId: admin.id, action, freeGrant: null }), { isolationLevel: "Serializable", timeout: 60_000 });
      const legal = await review("approve");
      assert.equal(legal.kind, "UPDATED");
      const after = await prisma.store.findUniqueOrThrow({ where: { id: store.id } });
      assert.equal(after.legalInfoApproved, true, "legal re-review done");
      assert.equal(after.isActive, false, "the admin's hidden state is kept");
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: draft.id } })).status, "DRAFT", "nothing published while hidden");
      if (legal.kind === "UPDATED") assert.ok(legal.activationBlockers.includes("Mağazanın ictimai görünürlüyü aktiv deyil."));
      const again = await review("approve");
      assert.deepEqual(again.kind === "INVALID_DECISION" ? again.error : again.kind, "INVALID_STATUS", "nothing to approve any more");
      assert.equal(await audits(store.id, "STORE_APPROVE"), 1);
    });

    await t.test("F3: a revoked grant alone makes the permanent delete fail in the database: it is a blocker", async () => {
      const { getStoreDeletionBlockers } = await import("../lib/admin-store-deletion");
      const seller = await vendorUser("f3");
      const store = await prisma.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `F3 ${tag}`, slug: `f3-${tag}`, status: "DRAFT" } });
      await prisma.storeComplimentaryEntitlement.create({ data: { storeId: store.id, grantedByAdminId: admin.id, grantReason: "AA scratch grant", tier: "BASIC", revokedAt: new Date(), revokedByAdminId: admin.id, revokeReason: "AA scratch revoke" } });
      // The same _count select as app/api/admin/stores/[storeId]/route.ts.
      const counted = await prisma.store.findUniqueOrThrow({ where: { id: store.id }, select: { _count: { select: { products: true, storeOrders: true, promotions: true, commissions: true, notifications: true, returnRequests: true, complimentaryEntitlements: true, conversations: true, conversationBlocks: true, inquiries: true, catalogImportJobs: true } }, subscription: { select: { id: true } } } });
      assert.deepEqual(getStoreDeletionBlockers({ ...counted._count, productImports: 0, hasSubscription: Boolean(counted.subscription) }), ["complimentaryEntitlements"]);
      // Why it must be a blocker: the database refuses the delete (Restrict), which used to surface as a 500.
      await assert.rejects(prisma.store.delete({ where: { id: store.id } }));
      assert.ok(await prisma.store.findUnique({ where: { id: store.id } }), "store still there");
    });

    await t.test("F10: 'Hazır qaralamaları yayımla' publishes eligible drafts and writes the store-level row", async () => {
      const { publishStoreReadyDrafts } = await import("../lib/admin-store-publish-drafts");
      const seller = await vendorUser("f10");
      const store = await prisma.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `F10 ${tag}`, slug: `f10-${tag}`, status: "ACTIVE", isActive: true, legalInfoApproved: true } });
      await prisma.storeComplimentaryEntitlement.create({ data: { storeId: store.id, grantedByAdminId: admin.id, grantReason: "AA scratch grant", tier: "PRO" } });
      const draft = await prisma.product.create({ data: { storeId: store.id, name: "F10 draft", slug: `f10-draft-${tag}`, price: "12.00", categoryId: category.id, status: "DRAFT", images: ["/uploads/x.png"] } });
      await prisma.inventory.create({ data: { productId: draft.id, quantity: 2 } });
      const outcome = await prisma.$transaction((tx) => publishStoreReadyDrafts(tx, { storeId: store.id, adminId: admin.id }), { timeout: 60_000 });
      assert.equal(outcome.kind, "DONE");
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: draft.id } })).status, "ACTIVE");
      const row = await prisma.auditLog.findFirstOrThrow({ where: { entityId: store.id, action: "ADMIN_STORE_PUBLISH_DRAFTS" } });
      assert.deepEqual(row.metadata, { totalDrafts: 1, published: 1, skipped: 0, plan: "PRO", storeBlocked: false });
      assert.equal(await audits(draft.id, "ADMIN_STORE_AUTO_PUBLISH_PRODUCT"), 1);
    });

    await t.test("F14: session revoke and its audit row are written together", async () => {
      const { revokeOtherOwnSessions, revokeOwnSession } = await import("../lib/admin-sessions");
      const current = await session(admin.id), other = await session(admin.id), third = await session(admin.id);
      assert.deepEqual(await revokeOwnSession(admin.id, other.id, current.id), { revoked: 1, reason: null });
      assert.equal(await prisma.auditLog.count({ where: { actorId: admin.id, action: "ADMIN_SESSION_REVOKED", entityId: other.id.slice(0, 8) } }), 1);
      assert.equal(await revokeOtherOwnSessions(admin.id, current.id, "manual"), 1);
      assert.ok((await prisma.authSession.findUniqueOrThrow({ where: { id: third.id } })).revokedAt);
      assert.equal((await prisma.authSession.findUniqueOrThrow({ where: { id: current.id } })).revokedAt, null, "the current session stays");
      assert.equal(await prisma.auditLog.count({ where: { actorId: admin.id, action: "ADMIN_SESSIONS_REVOKED" } }), 1);
    });

    await t.test("F8: the product edit audit lists only the really changed fields", async () => {
      const { handleAdminProductUpdate } = await import("../lib/admin-product-update");
      const seller = await vendorUser("f8p");
      const store = await prisma.store.create({ data: { vendorId: seller.vendorProfile!.id, cityId: city.id, name: `F8P ${tag}`, slug: `f8p-${tag}`, status: "DRAFT" } });
      const product = await prisma.product.create({ data: { storeId: store.id, name: "F8 köynək", slug: `f8-${tag}`, sku: `f8-${tag}`, price: "19.90", categoryId: category.id, status: "DRAFT" } });
      await prisma.inventory.create({ data: { productId: product.id, quantity: 5, lowStockThreshold: 5 } });
      const body = { name: "F8 köynək", description: null, sku: `f8-${tag}`, price: 21, discountPrice: null, categoryId: category.id, brandId: null, images: [], quantity: 5, lowStockThreshold: 5 };
      const response = await handleAdminProductUpdate(product.id, { requireAdmin: async () => ({ id: admin.id }), csrf: () => null, readBody: async () => ({ body }), db: prisma, isOwnedImage: () => true, onSaved: () => undefined });
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(String((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).price), "21");
      const row = await prisma.auditLog.findFirstOrThrow({ where: { entityId: product.id, action: "ADMIN_PRODUCT_UPDATE" } });
      assert.deepEqual((row.metadata as { changedFields: string[] }).changedFields, ["price"]);
    });

    await t.test("F9: a homepage upload writes its audit row", async () => {
      const { handleAdminHomepageAssetUpload } = await import("../lib/admin-homepage-assets");
      const { default: sharp } = await import("sharp");
      const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
      const form = new FormData();
      form.set("file", new File([new Uint8Array(png)], "b.png", { type: "image/png" }));
      const namespace = `aa-${tag}`;
      const response = await handleAdminHomepageAssetUpload(new Request("http://localhost/api/admin/homepage/assets", { method: "POST", body: form }), {
        requireAdmin: async () => ({ id: admin.id }), csrf: () => null, allow: () => true, namespace,
        storage: () => ({ save: async (ns: string) => ({ key: `${ns}/0f3c2a1b-1111-4222-8333-444455556666.png`, url: "/uploads/x.png" }), delete: async () => undefined }) as never,
        audit: async (data) => { await prisma.auditLog.create({ data }); },
        withSlot: (work) => work(),
      });
      assert.equal(response.status, 201);
      const row = await prisma.auditLog.findFirstOrThrow({ where: { entityId: namespace, action: "ADMIN_HOMEPAGE_ASSET_UPLOAD" } });
      assert.equal(row.actorId, admin.id);
      assert.equal(row.entityType, "SiteAsset");
    });
  } finally {
    await prisma.$disconnect();
  }
});
