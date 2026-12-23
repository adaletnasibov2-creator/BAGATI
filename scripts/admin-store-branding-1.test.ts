/**
 * ADMIN-STORE-BRANDING-1: the admin saves a store's logo and cover image (banner) on /admin/stores/<id>.
 * (a) body parsing; (b) guard order; (c) only pictures uploaded for this store; (d) the transaction (stale refusal,
 * only logo/banner written, one audit row, nothing changed = nothing written, rollback, replaced files);
 * (e) wiring of the route, limiter scope, audit label; (f) the approved texts.
 * No database: an in-memory transaction fake (state snapshot restored when the transaction throws).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
/** DELIVERY-OUT-OF-PAYMENT-1 removed the delivery fee from these files on purpose: compare the version right before it. */
const beforeDeliveryOut = (path: string) => execFileSync("git", ["show", `e5f9bd9:${path}`], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).replace(/\r\n/g, "\n");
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
  assert.match(route, /requireAdmin: \(\) => requireStaff\("stores", "change"\)/);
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

// ---------------------------------------------------------------- (g) the card on /admin/stores/<id>

const BASE = "9a85edc";
const CARD = "components/admin-store-branding.tsx";
const STORE_PAGE = "app/admin/_sections/store-detail.tsx";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
const atBase = (path: string) => { try { return git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; } };

/** The ADMIN-3-TEXTS-1 scanner: quoted, template and JSX text with a space, an Azerbaijani letter or a Capitalised word. */
function visibleStrings(source: string): string[] {
  const out: string[] = [];
  for (const raw of source.split("\n")) {
    if (/^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(raw)) continue;
    const line = raw.replace(/\s\/\/\s.*$/, "");
    for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|`([^`]*)`|>([^<>{}]+)</g)) {
      const text = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (!text || !/[A-Za-zƏəĞğİıÖöÜüŞşÇç]/.test(text)) continue;
      if (/\s/.test(text) || /[əğıöüşçƏĞİÖÜŞÇ]|\\u0/.test(text) || /^[A-ZƏĞİÖÜŞÇ][a-zəğıöüşç]/.test(text)) out.push(text);
    }
  }
  return out;
}
const multisetDiff = (a: string[], b: string[]) => {
  const count = new Map<string, number>();
  for (const x of a) count.set(x, (count.get(x) ?? 0) - 1);
  for (const x of b) count.set(x, (count.get(x) ?? 0) + 1);
  return { removed: [...count].filter(([, n]) => n < 0).map(([x]) => x).sort(), added: [...count].filter(([, n]) => n > 0).map(([x]) => x).sort() };
};
/** Tailwind class lists and sizes attributes are not text a person reads. */
const isClassList = (text: string) => text.split(/\s+/).every((token) => /^[a-z0-9:\-[\]/.%()!_]+$/.test(token) || /^\(max-width:/.test(token) || /^\d+(px|vw)\)?,?$/.test(token));

test("(g) store page: the card comes right after the profile form, with the stored values, the public rule and the link check", () => {
  const page = read(STORE_PAGE);
  assert.match(page, /<AdminStoreProfileForm store=\{toAdminStoreProfileView\(store\)\} vendorOptions=\{vendorOptions\} cityOptions=\{cityOptions\}\/><AdminStoreBranding storeId=\{store\.id\} storeName=\{store\.name\} logoUrl=\{store\.logoUrl\} bannerUrl=\{store\.bannerUrl\} isPublic=\{storeIsPublic\} logoIsExternal=\{logoIsExternal\}\/>/);
  assert.match(page, /const storeIsPublic=\(await resolvePublicStoreEligibility\(\[store\.id\]\)\)\.has\(store\.id\);/);
  assert.match(page, /const logoIsExternal=Boolean\(store\.logoUrl&&!isOwnedStoreAssetUrl\(store\.id,store\.logoUrl\)\);/);
  assert.equal(page.match(/<AdminStoreBranding /g)?.length, 1);
  // The store query already selected both fields; it is unchanged.
  const query = (source: string) => source.slice(source.indexOf("prisma.store.findUnique"), source.indexOf("if(!store)notFound()"));
  // VARIANTS-SIMPLE-2: the product list also reads which options are on sale (its stock column counts only those).
  assert.equal(query(beforeDeliveryOut(STORE_PAGE)).replace("include:{inventory:true,variants:{select:{id:true,isActive:true}}}", "include:{inventory:true}"), query(atBase(STORE_PAGE)));
  assert.match(query(page), /logoUrl:true,bannerUrl:true/);
  // No new visible text on the page itself.
  // Compared at this branch's own store-page commit (c8b7669), so a later approved text (PRODUCT-LIFECYCLE-1 T10) does
  // not change the answer.
  assert.deepEqual(multisetDiff(visibleStrings(atBase(STORE_PAGE)), visibleStrings(git("show", `c8b7669:${STORE_PAGE}`).replace(/\r\n/g, "\n"))), { removed: [], added: [] });
});

test("(g) card: uploads through the audited admin assets route, saves through the branding route with the shown values", () => {
  const card = read(CARD);
  assert.match(card, /^"use client";/);
  assert.match(card, /const base = `\/api\/admin\/stores\/\$\{encodeURIComponent\(storeId\)\}`;/);
  assert.match(card, /fetch\(`\$\{base\}\/assets`, \{ method: "POST", body: form \}\)/);
  assert.match(card, /fetch\(`\$\{base\}\/branding`, \{\n\s+method: "POST",/);
  assert.match(card, /JSON\.stringify\(\{ logoUrl: logo \|\| null, bannerUrl: banner \|\| null, expectedLogoUrl: saved\.logo, expectedBannerUrl: saved\.banner \}\)/);
  assert.match(card, /accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(card, /const MAX_IMAGE_BYTES = 5 \* 1024 \* 1024;/);
  // Never the seller route, never a pasted link field.
  assert.doesNotMatch(card, /\/api\/vendor\//);
  assert.doesNotMatch(card, /type="url"|type: "url"/);
});

test("(g) card clean-up: replaced files after a save; an unsaved first upload when a second one replaces it (E2)", () => {
  const card = read(CARD);
  // DELETE only through the admin assets route (audited, refuses a picture in use).
  assert.match(card, /fetch\(`\$\{base\}\/assets`, \{ method: "DELETE", headers: \{ "Content-Type": "application\/json" \}, body: JSON\.stringify\(\{ url \}\) \}\)/);
  assert.match(card, /for \(const url of Array\.isArray\(data\.replaced\) \? data\.replaced : \[\]\) if \(typeof url === "string"\) await removeFile\(url\);/);
  // E2: the earlier unsaved upload of the same kind, never the saved picture.
  assert.match(card, /const previous = unsaved\.current\[kind\];\n\s+unsaved\.current\[kind\] = data\.asset\.url;/);
  assert.match(card, /if \(previous && previous !== saved\[kind\]\) await removeFile\(previous\);/);
  assert.match(card, /unsaved\.current = \{ logo: null, banner: null \};/);
  assert.equal(card.match(/removeFile\(/g)?.length, 3, "definition + two callers only");
});

test("(g) card: an old pasted logo link is never loaded in the admin page; N7 / N8 conditions", () => {
  const card = read(CARD);
  assert.match(card, /const showExternal = logoIsExternal && logo !== "" && logo === saved\.logo;/);
  assert.match(card, /\{logo && !showExternal\n\s+\? <Image src=\{logo\}/);
  assert.match(card, /\{showExternal && <p className="text-sm text-amber-950">\{TEXT\.externalLogo\}<\/p>\}/);
  assert.match(card, /\{!isPublic && <p className="mb-4 rounded-control bg-amber-50 p-3 text-sm text-amber-950">\{TEXT\.notPublic\}<\/p>\}/);
});

test("(g) texts: every visible string of the card is N1-N8 or already existed on main (seller panel / admin kit)", () => {
  const corpus = [
    "components/vendor-store-profile-editor.tsx", "components/admin-store-epoint-id.tsx", "components/admin-store-profile-form.tsx",
    "lib/admin-store-assets.ts", "lib/admin-store-epoint-id.ts", "components/vendor-form.tsx", "app/api/vendor/[storeId]/[section]/route.ts",
  ].map(atBase).join("\n");
  assert.ok(corpus.length > 10_000, "base files read");
  const approved = new Set<string>(Object.values(ADMIN_STORE_BRANDING_TEXT));
  const technical = new Set(["Content-Type"]);
  const unexpected: string[] = [];
  for (const path of [CARD, LIB, ROUTE, "lib/admin-store-branding-text.ts"]) {
    for (const text of visibleStrings(read(path))) {
      if (approved.has(text) || technical.has(text) || isClassList(text) || corpus.includes(text)) continue;
      unexpected.push(`${path}: ${text}`);
    }
  }
  assert.deepEqual(unexpected, []);
  // The texts that are shown come from the approved object or are the seller's own words.
  const card = read(CARD);
  for (const reused of ["Mağaza loqosu", "Loqo yüklə", "Yüklənir…", "Loqonu sil", "Loqo yüklənməyib; mağaza adının baş hərfi görünəcək.", "JPEG, PNG və ya WebP · maksimum 5 MB",
    "Mağaza örtük şəkli", "Örtük şəkli yüklə", "Örtüyü sil", "Örtük şəkli seçilməyib; seçilmiş rəng mövzusu istifadə olunacaq.", "Şəkil faylı 5 MB-dan böyük olmamalıdır.", "Şəkil yüklənmədi.", "Saxlanılır…"]) {
    assert.ok(card.includes(reused), reused);
    assert.ok(atBase("components/vendor-store-profile-editor.tsx").includes(reused), `seller panel has ${reused}`);
  }
  assert.ok(card.includes('"Yadda saxlamaq alınmadı."') && atBase("components/admin-store-epoint-id.tsx").includes('"Yadda saxlamaq alınmadı."'));
});

// ---------------------------------------------------------------- (h) no pasted logo link any more

const PROFILE_FORM = "components/admin-store-profile-form.tsx";
const RESOURCE_ROUTE = "app/api/admin/[...resource]/route.ts";

test("(h) profile form: the 'Logo HTTPS linki' field is gone, nothing else changed", () => {
  assert.doesNotMatch(read(PROFILE_FORM), /logoUrl|Logo HTTPS/);
  const form = beforeDeliveryOut(PROFILE_FORM);
  assert.doesNotMatch(form, /logoUrl|Logo HTTPS/);
  assert.match(atBase(PROFILE_FORM), /\{ name: "logoUrl", label: "Logo HTTPS linki", type: "url", value: store\.logoUrl \},\n/);
  assert.equal(form, atBase(PROFILE_FORM).replace(/ {8}\{ name: "logoUrl", label: "Logo HTTPS linki", type: "url", value: store\.logoUrl \},\n/, ""));
  assert.deepEqual(multisetDiff(visibleStrings(atBase(PROFILE_FORM)), visibleStrings(form)), { removed: ["Logo HTTPS linki"], added: [] });
});

test("(h) generic store PATCH: logoUrl is no longer in the schema (zod drops it), nothing else in the store block changed", () => {
  // The PATCH store block: from its status refusal to the commissions block.
  const block = (source: string) => { const start = source.indexOf('"status" in body) return NextResponse.json({ error: "Mağaza statusu yalnız'); return source.slice(start, source.indexOf('if (section === "commissions") {', start)); };
  assert.doesNotMatch(block(read(RESOURCE_ROUTE)), /logoUrl: z/);
  const now = block(beforeDeliveryOut(RESOURCE_ROUTE)), before = block(atBase(RESOURCE_ROUTE));
  assert.ok(now.length > 1000 && before.length > 1000, "store PATCH block found");
  assert.match(before, /logoUrl: z\.string\(\)\.url\(\)\.max\(1000\)\.nullable\(\)\.optional\(\)\.refine\(\(value\) => !value \|\| value\.startsWith\("https:\/\/"\)\), /);
  const schema = now.slice(now.indexOf("const parsed = z.object("), now.indexOf(".safeParse(body);"));
  assert.ok(schema.startsWith("const parsed = z.object("));
  assert.doesNotMatch(schema, /logoUrl|bannerUrl/);
  // A default zod object (not .strict() / .passthrough()): an old tab that still sends logoUrl has the key dropped.
  assert.doesNotMatch(schema, /\.strict\(\)|\.passthrough\(\)/);
  const strip = (source: string) => source.replace(/logoUrl: z\.string\(\)\.url\(\)\.max\(1000\)\.nullable\(\)\.optional\(\)\.refine\(\(value\) => !value \|\| value\.startsWith\("https:\/\/"\)\), /, "")
    .replace(/ {6}\/\/ ADMIN-STORE-BRANDING-1: no logoUrl here any more[^\n]*\n[^\n]*\n/, "")
    // STORE-FRONT-1 (owner-approved map allow-list): its comment and one check line, nothing else.
    .replace(/ {6}\/\/ STORE-FRONT-1: map links only from the allowed map services[^\n]*\n {6}if \(values\.mapUrl && !normalizeStoreMapUrl\(values\.mapUrl\)\.ok\) return NextResponse\.json\(\{ error: STOREFRONT_TEXT\.mapWrongHost \}, \{ status: 422 \}\);\n/, "")
    // ADMIN-STAFF-2: the seller of a store is changed by the owner only.
    .replace(/ {6}\/\/ ADMIN-STAFF-2: giving a store to another seller[^\n]*\n {6}if \(vendorId && admin\.access\.level !== "OWNER"\) return NextResponse\.json\(\{ error: "İcazə yoxdur" \}, \{ status: 403 \}\);\n/, "");
  assert.equal(strip(now), strip(before));
  // ADMIN-STAFF-2: only the existing refusal once more (staff may not give a store to another seller).
  assert.deepEqual(multisetDiff(visibleStrings(atBase(RESOURCE_ROUTE)), visibleStrings(read(RESOURCE_ROUTE))), { removed: [], added: ["İcazə yoxdur"] });
});

// ---------------------------------------------------------------- (i) readiness hint names the cover image

const READINESS = "lib/admin-store-readiness.ts";

test("(i) readiness 'Mağaza profili' hint: the approved sentence (the check already needed the banner); nothing else changed", () => {
  const literal = (source: string) => JSON.parse(/: "(Ad, t\\u0259svir, loqo, [^"]*)",/.exec(source)?.[0].slice(2, -1) ?? '""') as string;
  assert.equal(literal(atBase(READINESS)), "Ad, təsvir, loqo, telefon, e-poçt, şəhər və ünvanı tamamlayın.");
  assert.equal(literal(read(READINESS)), "Ad, təsvir, loqo, örtük şəkli, telefon, e-poçt, şəhər və ünvanı tamamlayın.");
  // Still written with \u escapes like the rest of the file, and the rule itself is unchanged (logo AND banner).
  assert.match(read(READINESS), /loqo, \\u00f6rt\\u00fck \\u015f\\u0259kli, telefon/);
  assert.match(read(READINESS), /input\.description\?\.trim\(\) && input\.logoUrl\n\s+&& input\.bannerUrl && input\.contactPhone/);
  // "Nothing else changed" is checked at this task's own commit (bd2aa1d): later tasks (SMALL-FIXES-2 A: status word
  // instead of the code) may change other lines of the file.
  const before = atBase(READINESS), now = git("show", "bd2aa1d:" + READINESS).replace(/\r\n/g, "\n");
  assert.equal(now.replace("loqo, \\u00f6rt\\u00fck \\u015f\\u0259kli, telefon", "loqo, telefon"), before);
});
