/**
 * ADMIN-STORE-BRANDING-1 against the isolated verification PostgreSQL cluster (real rows, real row locks, real files).
 *
 * Safety: uses ONLY BAGATI_CATALOG_IMPORT_VERIFY_DATABASE_URL and refuses unless the host is loopback, the port is
 * exactly 5433 and the database name contains "verify". The schema parameter is REPLACED with the scratch schema
 * ADMIN_STORE_BRANDING_TEST_SCHEMA (default "asb1"), which must already hold the migrated tables (prisma migrate deploy
 * into the scratch schema); the test never applies migrations, never reads DATABASE_URL from a file and never connects
 * to 5432. Pictures are written by the real local storage driver into a temporary folder (never public/uploads).
 * Rows are tagged with a random id and left in the scratch schema, which is dropped after the run. It skips
 * (NOT VERIFIED) when the variable, the cluster or the scratch schema is missing.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const schema = process.env.ADMIN_STORE_BRANDING_TEST_SCHEMA || "asb1";
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(schema) || schema === "public" || schema === "scale_audit") return { refuse: "scratch schema name not allowed" };
  parsed.searchParams.set("schema", schema);
  if (parsed.searchParams.getAll("schema").join() !== schema) return { refuse: "schema parameter not replaced" };
  return { url: parsed.toString(), schema };
}

test("ADMIN-STORE-BRANDING-1: admin logo / cover upload, save, replace, stale and clean-up (real database)", { timeout: 180_000 }, async (t) => {
  const guard = guardedScratchUrl();
  if ("skip" in guard) return t.skip(`NOT VERIFIED: ${guard.skip}`);
  if ("refuse" in guard) throw new Error(`Refusing to run: ${guard.refuse}.`);
  // Every client in this process (including lib/prisma's, imported below) lands on the scratch schema.
  process.env.DATABASE_URL = guard.url;
  const prisma = new PrismaClient({ datasources: { db: { url: guard.url } } });
  const uploadRoot = mkdtempSync(join(tmpdir(), "asb1-uploads-"));
  try {
    let where: Array<{ db: string; port: number; schema: string }>;
    try { where = await prisma.$queryRaw`SELECT current_database() AS db, inet_server_port() AS port, current_schema() AS schema`; }
    catch { return t.skip("NOT VERIFIED: verify database on 127.0.0.1:5433 is unreachable"); }
    assert.ok(where[0]?.db.includes("verify"));
    assert.equal(Number(where[0]?.port), 5433);
    assert.equal(where[0]?.schema, guard.schema);
    const tables = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM information_schema.columns WHERE table_schema = ${guard.schema} AND table_name = 'Store' AND column_name IN ('logoUrl', 'bannerUrl')`;
    if (Number(tables[0]?.n) !== 2) return t.skip(`NOT VERIFIED: scratch schema ${guard.schema} is not migrated`);

    const { handleStoreBranding, ADMIN_STORE_BRANDING_CODE } = await import("../lib/admin-store-branding");
    const { handleAdminStoreAssetUpload, handleAdminStoreAssetDelete } = await import("../lib/admin-store-assets");
    const { createLocalStoreAssetStorage, getOwnedStoreAssetKey, isOwnedStoreAssetUrl } = await import("../lib/storage/store-assets");
    const { isStorefrontAssetReferenced } = await import("../lib/storefront-branding-compat");
    const { ADMIN_STORE_BRANDING_TEXT } = await import("../lib/admin-store-branding-text");
    const sharp = (await import("sharp")).default;

    const tag = randomUUID().replace(/-/g, "").slice(0, 10);
    const city = await prisma.city.create({ data: { name: `ASB City ${tag}`, slug: `asb-city-${tag}` } });
    const admin = await prisma.user.create({ data: { email: `admin-${tag}@asb1.invalid`, passwordHash: "x", role: "ADMIN", emailVerifiedAt: new Date() } });
    const seller = await prisma.user.create({ data: { email: `seller-${tag}@asb1.invalid`, passwordHash: "x", role: "VENDOR", emailVerifiedAt: new Date(), vendorProfile: { create: { displayName: "ASB Satıcı" } } }, include: { vendorProfile: true } });
    const store = await prisma.store.create({ data: { name: `ASB Mağaza ${tag}`, slug: `asb-${tag}`, vendorId: seller.vendorProfile!.id, cityId: city.id, status: "DRAFT", isActive: false, legalInfoApproved: false } });
    const otherStore = await prisma.store.create({ data: { name: `ASB Digər ${tag}`, slug: `asb-other-${tag}`, vendorId: seller.vendorProfile!.id, cityId: city.id } });

    const storage = createLocalStoreAssetStorage(uploadRoot);
    const fileOf = (url: string, storeId = store.id) => join(uploadRoot, ...getOwnedStoreAssetKey(storeId, url)!.split("/"));
    const assetDeps = {
      requireAdmin: async () => ({ id: admin.id }),
      csrf: () => null,
      allow: () => true,
      storeExists: async (storeId: string) => Boolean(await prisma.store.findUnique({ where: { id: storeId }, select: { id: true } })),
      storage: () => storage,
      activeDriver: () => "local",
      isReferenced: async (storeId: string, url: string) => {
        const [storeReference, productReference, variantReference] = await Promise.all([
          isStorefrontAssetReferenced(storeId, url),
          prisma.product.findFirst({ where: { storeId, images: { has: url } }, select: { id: true } }),
          prisma.productVariant.findFirst({ where: { product: { storeId }, images: { has: url } }, select: { id: true } }),
        ]);
        return Boolean(storeReference || productReference || variantReference);
      },
      audited: async (data: { actorId: string; action: string; entityType: "Store"; entityId: string; metadata: object }, work?: () => Promise<void>) => {
        await prisma.$transaction(async (tx) => { await tx.auditLog.create({ data }); if (work) await work(); });
      },
      withSlot: <T>(work: () => Promise<T>) => work(),
    };
    const brandingDeps = (body: unknown) => ({
      requireAdmin: async () => ({ id: admin.id }),
      csrf: () => null,
      allow: () => true,
      body: async () => ({ ok: true as const, value: body }),
      transaction: <T>(fn: (tx: unknown) => Promise<T>) => prisma.$transaction((tx) => fn(tx)),
    });
    async function upload(storeId: string, color: string, type: "png" | "jpeg" = "png") {
      const image = sharp({ create: { width: 60, height: 20, channels: 3, background: color } });
      const bytes = await (type === "png" ? image.png() : image.jpeg()).toBuffer();
      const form = new FormData();
      form.set("file", new File([new Uint8Array(bytes)], `asb.${type === "png" ? "png" : "jpg"}`, { type: `image/${type}` }));
      const response = await handleAdminStoreAssetUpload(new Request(`http://127.0.0.1/api/admin/stores/${storeId}/assets`, { method: "POST", body: form }), storeId, assetDeps);
      const body = await response.json() as { asset?: { url: string }; error?: string };
      assert.equal(response.status, 201, body.error);
      return body.asset!.url;
    }
    const save = async (body: unknown) => {
      const response = await handleStoreBranding(store.id, brandingDeps(body));
      return { status: response.status, body: await response.json() as Record<string, unknown> };
    };
    const remove = async (url: string) => (await handleAdminStoreAssetDelete(new Request("http://127.0.0.1/x", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) }), store.id, assetDeps)).status;
    const row = () => prisma.store.findUniqueOrThrow({ where: { id: store.id }, select: { logoUrl: true, bannerUrl: true, status: true, isActive: true, legalInfoApproved: true } });
    const brandingAudits = () => prisma.auditLog.findMany({ where: { entityId: store.id, action: ADMIN_STORE_BRANDING_CODE }, orderBy: { createdAt: "asc" }, select: { actorId: true, entityType: true, metadata: true } });

    let logo1 = "", banner1 = "", logo2 = "";

    await t.test("upload logo + banner through the audited admin assets route: real files, one audit row each", async () => {
      logo1 = await upload(store.id, "#1f6f5c");
      banner1 = await upload(store.id, "#d9a441", "jpeg");
      assert.match(logo1, new RegExp(`^/uploads/vendors/${store.id}/[a-f0-9-]+\\.png$`));
      assert.match(banner1, new RegExp(`^/uploads/vendors/${store.id}/[a-f0-9-]+\\.jpg$`));
      assert.ok(existsSync(fileOf(logo1)) && existsSync(fileOf(banner1)));
      assert.equal(await prisma.auditLog.count({ where: { entityId: store.id, action: "ADMIN_STORE_ASSET_UPLOAD", actorId: admin.id } }), 2);
      // Uploading alone does not change the store.
      assert.deepEqual(await row(), { logoUrl: null, bannerUrl: null, status: "DRAFT", isActive: false, legalInfoApproved: false });
    });

    await t.test("save on a hidden (DRAFT) store: both stored, status untouched, one audit row with changedFields", async () => {
      const result = await save({ logoUrl: logo1, bannerUrl: banner1, expectedLogoUrl: null, expectedBannerUrl: null });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, { ok: true, logoUrl: logo1, bannerUrl: banner1, changedFields: ["logoUrl", "bannerUrl"], replaced: [], message: ADMIN_STORE_BRANDING_TEXT.saved });
      assert.deepEqual(await row(), { logoUrl: logo1, bannerUrl: banner1, status: "DRAFT", isActive: false, legalInfoApproved: false });
      assert.deepEqual(await brandingAudits(), [{ actorId: admin.id, entityType: "Store", metadata: { changedFields: ["logoUrl", "bannerUrl"] } }]);
      // The seller profile save checks exactly this rule, so the seller can keep saving with the admin's pictures.
      assert.ok(isOwnedStoreAssetUrl(store.id, logo1) && isOwnedStoreAssetUrl(store.id, banner1));
    });

    await t.test("a picture in use cannot be deleted; nothing changed = no new audit row", async () => {
      assert.equal(await remove(logo1), 409);
      assert.ok(existsSync(fileOf(logo1)));
      const same = await save({ logoUrl: logo1, bannerUrl: banner1, expectedLogoUrl: logo1, expectedBannerUrl: banner1 });
      assert.equal(same.status, 200);
      assert.deepEqual(same.body.changedFields, []);
      assert.equal((await brandingAudits()).length, 1);
    });

    await t.test("another store's upload is refused (422) and nothing is written", async () => {
      const foreign = await upload(otherStore.id, "#000000");
      const result = await save({ logoUrl: foreign, expectedLogoUrl: logo1, expectedBannerUrl: banner1 });
      assert.equal(result.status, 422);
      assert.equal((await row()).logoUrl, logo1);
      assert.equal((await brandingAudits()).length, 1);
    });

    await t.test("replace the logo: replaced lists the old file; the audited delete then removes it", async () => {
      logo2 = await upload(store.id, "#123456");
      const result = await save({ logoUrl: logo2, bannerUrl: banner1, expectedLogoUrl: logo1, expectedBannerUrl: banner1 });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body.changedFields, ["logoUrl"]);
      assert.deepEqual(result.body.replaced, [logo1]);
      assert.equal(await remove(logo1), 200);
      assert.ok(!existsSync(fileOf(logo1)), "old logo file removed");
      assert.ok(existsSync(fileOf(logo2)) && existsSync(fileOf(banner1)));
      assert.equal(await prisma.auditLog.count({ where: { entityId: store.id, action: "ADMIN_STORE_ASSET_DELETE" } }), 1);
    });

    await t.test("stale save (a value changed meanwhile) -> 409 N6, row and audit unchanged", async () => {
      const before = await row();
      const result = await save({ logoUrl: null, expectedLogoUrl: logo1, expectedBannerUrl: banner1 });
      assert.equal(result.status, 409);
      assert.equal(result.body.error, ADMIN_STORE_BRANDING_TEXT.stale);
      assert.deepEqual(await row(), before);
      assert.equal((await brandingAudits()).length, 2);
    });

    await t.test("two admins save at the same moment from the same page: the row lock lets exactly one win", async () => {
      const a = await upload(store.id, "#aa0000"), b = await upload(store.id, "#00aa00");
      const results = await Promise.all([
        save({ logoUrl: a, expectedLogoUrl: logo2, expectedBannerUrl: banner1 }),
        save({ logoUrl: b, expectedLogoUrl: logo2, expectedBannerUrl: banner1 }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      const winner = results.find((r) => r.status === 200)!.body.logoUrl as string;
      assert.equal((await row()).logoUrl, winner);
      assert.equal((await brandingAudits()).length, 3);
      logo2 = winner;
    });

    await t.test("remove the banner: stored null, replaced lists it, file deleted; status still untouched", async () => {
      const result = await save({ bannerUrl: null, expectedLogoUrl: logo2, expectedBannerUrl: banner1 });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body.changedFields, ["bannerUrl"]);
      assert.deepEqual(result.body.replaced, [banner1]);
      assert.equal(await remove(banner1), 200);
      assert.ok(!existsSync(fileOf(banner1)));
      assert.deepEqual(await row(), { logoUrl: logo2, bannerUrl: null, status: "DRAFT", isActive: false, legalInfoApproved: false });
      const metadata = (await brandingAudits()).map((audit) => (audit.metadata as { changedFields: string[] }).changedFields);
      assert.deepEqual(metadata, [["logoUrl", "bannerUrl"], ["logoUrl"], ["logoUrl"], ["bannerUrl"]]);
    });
  } finally {
    await prisma.$disconnect();
    rmSync(uploadRoot, { recursive: true, force: true });
  }
});
