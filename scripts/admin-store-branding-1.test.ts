/**
 * ADMIN-STORE-BRANDING-1: the admin saves a store's logo and cover image (banner) on /admin/stores/<id>.
 * (a) body parsing; (b) guard order; (c) only pictures uploaded for this store; (d) the transaction (stale refusal,
 * only logo/banner written, one audit row, nothing changed = nothing written, rollback, replaced files);
 * (e) wiring of the route, limiter scope, audit label; (f) the approved texts.
 * No database: an in-memory transaction fake (state snapshot restored when the transaction throws).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  ADMIN_STORE_BRANDING_CODE,
  ADMIN_STORE_BRANDING_ERRORS,
  ADMIN_STORE_BRANDING_RATE_LIMIT,
  handleStoreBranding,
  parseStoreBrandingBody,
  type StoreBrandingRouteDeps,
} from "../lib/admin-store-branding";
import { ADMIN_STORE_BRANDING_TEXT } from "../lib/admin-store-branding-text";
import { AUDIT_ACTION_LABELS } from "../lib/audit-action-labels";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const ROUTE = "app/api/admin/stores/[storeId]/branding/route.ts";
const LIB = "lib/admin-store-branding.ts";

const STORE = "store_asb1";
const own = (n: number, ext = "png") => `/uploads/vendors/${STORE}/123e4567-e89b-12d3-a456-42661417400${n}.${ext}`;
const other = `/uploads/vendors/store_other/123e4567-e89b-12d3-a456-426614174009.png`;

// ---------------------------------------------------------------- in-memory transaction fake

type StoreRow = { id: string; logoUrl: string | null; bannerUrl: string | null; status: string; isActive: boolean; legalInfoApproved: boolean };
function fakeDb(rows: StoreRow[], options: { available?: boolean; failAudit?: boolean } = {}) {
  const state = { stores: rows.map((row) => ({ ...row })), audits: [] as Array<Record<string, unknown>>, updates: [] as Array<{ where: { id: string }; data: Record<string, unknown> }>, queries: [] as string[], transactions: 0 };
  const available = options.available ?? true;
  const tx = {
    $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = strings.join("?");
      state.queries.push(sql);
      const row = state.stores.find((store) => store.id === values[0]);
      return Promise.resolve(row ? [{ available, logoUrl: row.logoUrl, bannerUrl: available ? row.bannerUrl : null }] : []);
    },
    store: {
      update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
        state.updates.push({ where, data });
        const row = state.stores.find((store) => store.id === where.id);
        if (!row) throw new Error("P2025");
        Object.assign(row, data);
        return Promise.resolve({ id: row.id });
      },
    },
    auditLog: {
      create({ data }: { data: Record<string, unknown> }) {
        if (options.failAudit) throw new Error("audit down");
        state.audits.push(data);
        return Promise.resolve({ id: `audit-${state.audits.length}` });
      },
    },
  };
  const transaction: StoreBrandingRouteDeps["transaction"] = async (fn) => {
    state.transactions += 1;
    const snapshot = JSON.stringify({ stores: state.stores, audits: state.audits });
    try { return await fn(tx); } catch (error) {
      const restored = JSON.parse(snapshot);
      state.stores = restored.stores; state.audits = restored.audits;
      throw error;
    }
  };
  return { state, transaction };
}

const baseStore = (overrides: Partial<StoreRow> = {}): StoreRow => ({ id: STORE, logoUrl: null, bannerUrl: null, status: "DRAFT", isActive: false, legalInfoApproved: false, ...overrides });

function deps(body: unknown, db = fakeDb([baseStore()]), overrides: Partial<StoreBrandingRouteDeps> = {}) {
  const calls = { body: 0, allow: [] as string[] };
  const value: StoreBrandingRouteDeps = {
    requireAdmin: async () => ({ id: "admin-1" }),
    csrf: () => null,
    allow: (adminId) => { calls.allow.push(adminId); return true; },
    body: async () => { calls.body += 1; return { ok: true, value: body }; },
    transaction: db.transaction,
    ...overrides,
  };
  return { deps: value, calls, db };
}
const json = async (response: Response) => ({ status: response.status, body: await response.json() as Record<string, unknown>, cache: response.headers.get("cache-control") });

// ---------------------------------------------------------------- (a) body

test("(a) body: expected values required (string or null); new values optional; empty string = null", () => {
  assert.deepEqual(parseStoreBrandingBody({ expectedLogoUrl: null, expectedBannerUrl: null }), { ok: true, value: { expectedLogoUrl: null, expectedBannerUrl: null } });
  assert.deepEqual(parseStoreBrandingBody({ logoUrl: own(1), bannerUrl: null, expectedLogoUrl: "", expectedBannerUrl: own(2) }), { ok: true, value: { logoUrl: own(1), bannerUrl: null, expectedLogoUrl: null, expectedBannerUrl: own(2) } });
  assert.deepEqual(parseStoreBrandingBody({ logoUrl: "", expectedLogoUrl: own(1), expectedBannerUrl: null }), { ok: true, value: { logoUrl: null, expectedLogoUrl: own(1), expectedBannerUrl: null } });
  for (const bad of [null, undefined, "x", 5, [], {}, { expectedLogoUrl: null }, { expectedBannerUrl: null }, { logoUrl: 5, expectedLogoUrl: null, expectedBannerUrl: null },
    { logoUrl: ` ${own(1)}`, expectedLogoUrl: null, expectedBannerUrl: null }, { logoUrl: "x".repeat(1001), expectedLogoUrl: null, expectedBannerUrl: null },
    { expectedLogoUrl: {}, expectedBannerUrl: null }, { bannerUrl: ["a"], expectedLogoUrl: null, expectedBannerUrl: null }]) {
    assert.deepEqual(parseStoreBrandingBody(bad), { ok: false }, JSON.stringify(bad));
  }
});

// ---------------------------------------------------------------- (b) guard order

test("(b) not an admin: 403 before CSRF, limit or body", async () => {
  const { deps: d, calls } = deps({});
  let csrf = 0;
  const result = await json(await handleStoreBranding(STORE, { ...d, requireAdmin: async () => null, csrf: () => { csrf += 1; return null; } }));
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "İcazə yoxdur");
  assert.equal(result.cache, "no-store");
  assert.equal(csrf, 0); assert.equal(calls.body, 0); assert.deepEqual(calls.allow, []);
});

test("(b) CSRF rejection is returned as is; bad store id 422; limit 429; body errors passed through; bad body 422", async () => {
  const crossSite = new Response("csrf", { status: 403 });
  assert.equal(await handleStoreBranding(STORE, { ...deps({}).deps, csrf: () => crossSite }), crossSite);
  for (const id of ["", "a/b", "x".repeat(65), "a.b", "%2e"]) {
    const { deps: d, calls } = deps({});
    const result = await json(await handleStoreBranding(id, d));
    assert.equal(result.status, 422, id); assert.equal(result.body.error, "Mağaza identifikatoru yanlışdır"); assert.equal(calls.body, 0);
  }
  const limited = deps({});
  const response = await handleStoreBranding(STORE, { ...limited.deps, allow: () => false });
  assert.equal(response.status, 429);
  assert.equal(limited.calls.body, 0);
  const tooLarge = new Response("too large", { status: 413 });
  assert.equal(await handleStoreBranding(STORE, { ...deps({}).deps, body: async () => ({ ok: false, response: tooLarge }) }), tooLarge);
  const bad = deps({ logoUrl: own(1) });
  const result = await json(await handleStoreBranding(STORE, bad.deps));
  assert.equal(result.status, 422); assert.equal(result.body.error, "Şəkil məlumatı yanlışdır"); assert.equal(bad.db.state.transactions, 0);
  assert.deepEqual(ADMIN_STORE_BRANDING_RATE_LIMIT, { limit: 30, windowMs: 60_000 });
});

// ---------------------------------------------------------------- (c) only this store's uploads

test("(c) a logo or banner not uploaded for this store is refused with the seller texts, before any transaction", async () => {
  const previous = process.env.S3_PUBLIC_BASE_URL;
  process.env.S3_PUBLIC_BASE_URL = "https://cdn.asb1.invalid/media";
  try {
    const refused = [other, "https://example.invalid/logo.png", "javascript:alert(1)", `${own(1)}?x=1`, `${own(1)}#x`, `https://cdn.other.invalid/media/vendors/${STORE}/123e4567-e89b-12d3-a456-426614174001.png`,
      `/uploads/vendors/${STORE}/../store_other/123e4567-e89b-12d3-a456-426614174001.png`, `/uploads/vendors/${STORE}/logo.gif`, `https://cdn.asb1.invalid/media/vendors/store_other/123e4567-e89b-12d3-a456-426614174001.png`];
    for (const url of refused) {
      for (const field of ["logoUrl", "bannerUrl"] as const) {
        const { deps: d, db } = deps({ [field]: url, expectedLogoUrl: null, expectedBannerUrl: null });
        const result = await json(await handleStoreBranding(STORE, d));
        assert.equal(result.status, 422, `${field} ${url}`);
        assert.equal(result.body.error, field === "logoUrl" ? ADMIN_STORE_BRANDING_ERRORS.logoNotOwned : ADMIN_STORE_BRANDING_ERRORS.bannerNotOwned);
        assert.equal(result.body.field, field);
        assert.equal(db.state.transactions, 0);
      }
    }
    // The store's own S3 upload is accepted.
    const s3 = `https://cdn.asb1.invalid/media/vendors/${STORE}/123e4567-e89b-12d3-a456-426614174001.webp`;
    const { deps: d, db } = deps({ logoUrl: s3, expectedLogoUrl: null, expectedBannerUrl: null });
    assert.equal((await handleStoreBranding(STORE, d)).status, 200);
    assert.equal(db.state.stores[0].logoUrl, s3);
  } finally {
    if (previous === undefined) delete process.env.S3_PUBLIC_BASE_URL; else process.env.S3_PUBLIC_BASE_URL = previous;
  }
  assert.equal(ADMIN_STORE_BRANDING_ERRORS.logoNotOwned, "Yalnız bu mağaza üçün yüklənmiş loqodan istifadə edin");
  assert.equal(ADMIN_STORE_BRANDING_ERRORS.bannerNotOwned, "Yalnız bu mağaza üçün yüklənmiş örtük şəklindən istifadə edin");
  // The same texts as the seller profile save.
  const seller = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.ok(seller.includes(ADMIN_STORE_BRANDING_ERRORS.logoNotOwned) && seller.includes(ADMIN_STORE_BRANDING_ERRORS.bannerNotOwned) && seller.includes(ADMIN_STORE_BRANDING_ERRORS.migrationRequired));
});

// ---------------------------------------------------------------- (d) transaction

test("(d) first logo + banner: only those two fields written, one audit row with changedFields, store status untouched", async () => {
  const { deps: d, db } = deps({ logoUrl: own(1), bannerUrl: own(2, "jpg"), expectedLogoUrl: null, expectedBannerUrl: null });
  const result = await json(await handleStoreBranding(STORE, d));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, logoUrl: own(1), bannerUrl: own(2, "jpg"), changedFields: ["logoUrl", "bannerUrl"], replaced: [], message: ADMIN_STORE_BRANDING_TEXT.saved });
  assert.equal(result.cache, "no-store");
  assert.deepEqual(db.state.updates, [{ where: { id: STORE }, data: { logoUrl: own(1), bannerUrl: own(2, "jpg") } }]);
  assert.deepEqual(db.state.audits, [{ actorId: "admin-1", action: ADMIN_STORE_BRANDING_CODE, entityType: "Store", entityId: STORE, metadata: { changedFields: ["logoUrl", "bannerUrl"] } }]);
  assert.deepEqual({ status: db.state.stores[0].status, isActive: db.state.stores[0].isActive, legalInfoApproved: db.state.stores[0].legalInfoApproved }, { status: "DRAFT", isActive: false, legalInfoApproved: false });
  assert.match(db.state.queries[0], /FOR UPDATE/);
  assert.match(db.state.queries[0], /to_jsonb\(store_record\) \? 'bannerUrl'/);
});

test("(d) replace the logo, remove the banner: replaced lists both old files of this store", async () => {
  const db = fakeDb([baseStore({ logoUrl: own(1), bannerUrl: own(2), status: "ACTIVE", isActive: true, legalInfoApproved: true })]);
  const { deps: d } = deps({ logoUrl: own(3), bannerUrl: null, expectedLogoUrl: own(1), expectedBannerUrl: own(2) }, db);
  const result = await json(await handleStoreBranding(STORE, d));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.changedFields, ["logoUrl", "bannerUrl"]);
  assert.deepEqual(result.body.replaced, [own(1), own(2)]);
  assert.deepEqual(db.state.updates[0].data, { logoUrl: own(3), bannerUrl: null });
  assert.equal(db.state.stores[0].status, "ACTIVE"); assert.equal(db.state.stores[0].isActive, true); assert.equal(db.state.stores[0].legalInfoApproved, true);
});

test("(d) only the logo sent: the banner is kept and not written", async () => {
  const db = fakeDb([baseStore({ logoUrl: null, bannerUrl: own(2) })]);
  const { deps: d } = deps({ logoUrl: own(1), expectedLogoUrl: null, expectedBannerUrl: own(2) }, db);
  const result = await json(await handleStoreBranding(STORE, d));
  assert.deepEqual(result.body.changedFields, ["logoUrl"]);
  assert.deepEqual(db.state.updates[0].data, { logoUrl: own(1) });
  assert.equal(db.state.stores[0].bannerUrl, own(2));
});

test("(d) an old external logo link is replaced but never offered for deletion; a picture moved to the other field is kept", async () => {
  const db = fakeDb([baseStore({ logoUrl: "https://example.invalid/old.png", bannerUrl: own(2) })]);
  const { deps: d } = deps({ logoUrl: own(2), bannerUrl: own(4), expectedLogoUrl: "https://example.invalid/old.png", expectedBannerUrl: own(2) }, db);
  const result = await json(await handleStoreBranding(STORE, d));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.replaced, [], "the external link has no file; own(2) is now the logo");
});

test("(d) nothing changed: no write, no audit row, still the saved answer", async () => {
  const db = fakeDb([baseStore({ logoUrl: own(1), bannerUrl: null })]);
  const { deps: d } = deps({ logoUrl: own(1), bannerUrl: null, expectedLogoUrl: own(1), expectedBannerUrl: null }, db);
  const result = await json(await handleStoreBranding(STORE, d));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.changedFields, []);
  assert.equal(result.body.message, ADMIN_STORE_BRANDING_TEXT.saved);
  assert.deepEqual(db.state.updates, []); assert.deepEqual(db.state.audits, []);
});

test("(d) stale: the stored logo or banner differs from what the card showed -> 409 (N6), nothing written", async () => {
  for (const [expectedLogoUrl, expectedBannerUrl] of [[null, null], [own(1), own(9)], [own(9), null]] as const) {
    const db = fakeDb([baseStore({ logoUrl: own(1), bannerUrl: null })]);
    const { deps: d } = deps({ logoUrl: own(3), expectedLogoUrl, expectedBannerUrl }, db);
    const result = await json(await handleStoreBranding(STORE, d));
    assert.equal(result.status, 409);
    assert.equal(result.body.error, ADMIN_STORE_BRANDING_TEXT.stale);
    assert.equal(result.body.code, "STALE");
    assert.deepEqual(db.state.updates, []); assert.deepEqual(db.state.audits, []);
    assert.equal(db.state.stores[0].logoUrl, own(1));
  }
});

test("(d) without the branding columns: a banner change is refused (seller 409 text); a logo-only save still works", async () => {
  const db = fakeDb([baseStore()], { available: false });
  const banner = await json(await handleStoreBranding(STORE, deps({ bannerUrl: own(2), expectedLogoUrl: null, expectedBannerUrl: null }, db).deps));
  assert.equal(banner.status, 409);
  assert.equal(banner.body.error, ADMIN_STORE_BRANDING_ERRORS.migrationRequired);
  assert.equal(banner.body.code, "STOREFRONT_BRANDING_MIGRATION_REQUIRED");
  assert.equal(db.state.updates.length, 0);
  const logo = await json(await handleStoreBranding(STORE, deps({ logoUrl: own(1), bannerUrl: null, expectedLogoUrl: null, expectedBannerUrl: null }, db).deps));
  assert.equal(logo.status, 200);
  assert.deepEqual(db.state.updates[0].data, { logoUrl: own(1) });
});

test("(d) unknown store 404; a failing audit row rolls the update back (500, the old values stay)", async () => {
  const missing = await json(await handleStoreBranding("store_none", deps({ logoUrl: null, expectedLogoUrl: null, expectedBannerUrl: null }).deps));
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, "Mağaza tapılmadı");
  const db = fakeDb([baseStore({ logoUrl: own(1) })], { failAudit: true });
  const result = await json(await handleStoreBranding(STORE, deps({ logoUrl: own(3), expectedLogoUrl: own(1), expectedBannerUrl: null }, db).deps));
  assert.equal(result.status, 500);
  assert.equal(result.body.error, "Yadda saxlamaq alınmadı.");
  assert.equal(db.state.stores[0].logoUrl, own(1));
  assert.deepEqual(db.state.audits, []);
});

test("(d) the update data can only ever hold logoUrl and bannerUrl", () => {
  const source = read(LIB);
  const update = source.slice(source.indexOf("await tx.store.update({"), source.indexOf("await tx.auditLog.create("));
  assert.doesNotMatch(update, /status|isActive|legalInfoApproved|vendorId|cityId|theme/);
  assert.match(update, /select: \{ id: true \}/);
});

// ---------------------------------------------------------------- (e) wiring

test("(e) route: ADMIN only, CSRF, own limiter scope, capped small JSON body, one transaction", () => {
  const route = read(ROUTE);
  assert.match(route, /requireAdmin: \(\) => requireRole\("ADMIN"\)/);
  assert.match(route, /csrf: \(\) => csrfRejection\(request\)/);
  assert.match(route, /allowAdminRequest\("admin-store-branding", adminId, request\.headers, ADMIN_STORE_BRANDING_RATE_LIMIT\)/);
  assert.match(route, /readJsonCapped\(request, JSON_BODY_LIMITS\.small\)/);
  assert.match(route, /transaction: \(fn\) => prisma\.\$transaction\(\(tx\) => fn\(tx\)\)/);
  assert.match(route, /export async function POST\(/);
  assert.doesNotMatch(route, /export async function (GET|PATCH|PUT|DELETE)\(/);
  assert.match(read("lib/admin-request-limit.ts"), /"admin-store-branding"/);
});

test("(e) audit label A1 (owner-approved)", () => {
  assert.equal(AUDIT_ACTION_LABELS[ADMIN_STORE_BRANDING_CODE], "Admin mağaza loqosunu və ya örtüyünü dəyişdi");
});

// ---------------------------------------------------------------- (f) texts

test("(f) texts N1-N8 exactly as approved", () => {
  assert.deepEqual(ADMIN_STORE_BRANDING_TEXT, {
    heading: "Loqo və örtük şəkli",
    intro: "Şəkillər mağaza səhifəsində və mağaza kartlarında görünür. Dəyişikliklər audit jurnalına yazılır.",
    save: "Şəkilləri yadda saxla",
    logoUploaded: "Loqo yükləndi. Saxlamaq üçün «Şəkilləri yadda saxla» düyməsini basın.",
    bannerUploaded: "Örtük şəkli yükləndi. Saxlamaq üçün «Şəkilləri yadda saxla» düyməsini basın.",
    saved: "Mağaza şəkilləri yadda saxlanıldı.",
    stale: "Mağaza şəkilləri başqa istifadəçi tərəfindən dəyişdirilib. Səhifəni yeniləyin.",
    notPublic: "Mağaza hazırda alıcılara görünmür; şəkillər mağaza aktiv olduqda görünəcək.",
    externalLogo: "Hazırkı loqo xarici linkdir və mağaza səhifəsində göstərilmir. Yeni loqo yükləyin.",
  });
  // Every error text of the new lib already existed before this task (seller route, assets route, EPOINT-A).
  const existing = ["app/api/vendor/[storeId]/[section]/route.ts", "lib/admin-store-assets.ts", "lib/admin-store-epoint-id.ts"].map(read).join("\n");
  for (const text of Object.values(ADMIN_STORE_BRANDING_ERRORS)) assert.ok(existing.includes(`"${text}"`), text);
});
