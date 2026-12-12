/**
 * FIRST-DAY-1: what a refusal says before approval and with the admin's free grant. The rules themselves are unchanged:
 * the same requests are refused with the same status and code; only the words (and the upgrade link) differ.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorPlanGate from "../components/vendor-plan-gate";
import type { DraftProductCandidate, StorePublicationState } from "../lib/admin-store-product-publishing";
import { FIRST_DAY_TEXT } from "../lib/first-day-text";
import { STORE_BLOCKER_TEXT } from "../lib/store-blocker-text";
import { createStoreProduct } from "../lib/store-product-create";
import { assertFeature, assertProductLimit, assertVariantLimit, EntitlementError, entitlementErrorMessage, entitlementErrorResponse, getStoreEntitlements, productLimitReachedMessage, sellerWording, withoutUpgradeHint } from "../lib/subscription-entitlements";
import { checkVendorProductActivation } from "../lib/vendor-product-publication";

(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const PLAN_WORDS = /abunə|paketinə keçin|paketi yüksəltin|\bplan/i;
const waiting = { awaitingApproval: true, hidePlanWording: true }, free = { awaitingApproval: false, hidePlanWording: true };

type Row = { status: string; isActive: boolean; grant?: { tier: string; endsAt: Date | null } | null; paid?: boolean };
const storeRow = ({ status, isActive, grant = null, paid = false }: Row) => ({ id: "s1", status, isActive, adminManaged: false, city: { isActive: true }, vendor: { user: { isActive: true } }, subscription: paid ? { status: "ACTIVE", currentPeriodStart: null, currentPeriodEnd: null, plan: { slug: "basic", isActive: true } } : null, complimentaryEntitlements: grant ? [grant] : [] });
const client = (row: Row) => ({ store: { findUnique: async () => storeRow(row) } });
const thrown = async (run: () => unknown): Promise<EntitlementError> => { try { await run(); } catch (error) { assert.ok(error instanceof EntitlementError); return error; } throw new Error("not refused"); };

test("the flags come from the store itself", async () => {
  const flags = async (row: Row) => sellerWording(await getStoreEntitlements("s1", client(row)));
  for (const status of ["DRAFT", "PENDING_REVIEW", "REJECTED"]) assert.deepEqual(await flags({ status, isActive: false }), waiting, status);
  assert.deepEqual(await flags({ status: "ACTIVE", isActive: true, grant: { tier: "BASIC", endsAt: null } }), free);
  assert.deepEqual(await flags({ status: "ACTIVE", isActive: true }), { awaitingApproval: false, hidePlanWording: false });
  assert.deepEqual(await flags({ status: "ACTIVE", isActive: true, paid: true }), { awaitingApproval: false, hidePlanWording: false });
  assert.deepEqual(sellerWording(await getStoreEntitlements("gone", { store: { findUnique: async () => null } })), { awaitingApproval: false, hidePlanWording: false });
});

test("bulk import before approval: still refused (409, same code), with D7 and no plan link", async () => {
  const entitlement = await getStoreEntitlements("s1", client({ status: "DRAFT", isActive: false }));
  const error = await thrown(() => assertFeature(entitlement, "BULK_IMPORT"));
  const response = entitlementErrorResponse(error), body = await response.json();
  assert.equal(response.status, 409);
  assert.deepEqual(body, { error: FIRST_DAY_TEXT.importLater, code: "SUBSCRIPTION_REQUIRED", plan: null, upgradeTarget: null, subscriptionUrl: null, hidePlanWording: true });
});

test("an approved store without a plan, and a paid one, read exactly the old answer", async () => {
  const error = await thrown(async () => assertFeature(await getStoreEntitlements("s1", client({ status: "ACTIVE", isActive: true })), "BULK_IMPORT"));
  assert.deepEqual(await entitlementErrorResponse(error).json(), { error: "Bu əməliyyat üçün aktiv mağaza və abunəlik tələb olunur.", code: "SUBSCRIPTION_REQUIRED", plan: null, upgradeTarget: null, subscriptionUrl: "/vendor/subscription" });
  const limit = new EntitlementError("PRODUCT_LIMIT_REACHED", "BASIC", 1000, 1000);
  assert.deepEqual(await entitlementErrorResponse(limit).json(), { error: productLimitReachedMessage("BASIC"), code: "PRODUCT_LIMIT_REACHED", current: 1000, limit: 1000, plan: "BASIC", upgradeTarget: "PRO", subscriptionUrl: "/vendor/subscription" });
  // A feature that exists only in PRO is not an approval question: unchanged.
  assert.equal((await thrown(async () => assertFeature(await getStoreEntitlements("s1", client({ status: "ACTIVE", isActive: true, paid: true })), "ADVANCED_ANALYTICS"))).code, "ADVANCED_ANALYTICS_PRO_ONLY");
});

test("limits with a free grant: the number stays, the sentence about a bigger plan is cut; nothing is reworded", async () => {
  const full = { product: { count: async () => 1000 }, productVariant: { count: async ({ where }: { where: { productId?: string } }) => where.productId === undefined ? 3000 : 0 } };
  const product = await thrown(() => assertProductLimit(full, "s1", "BASIC", free)), variant = await thrown(() => assertVariantLimit(full, "s1", "BASIC", "", 1, free));
  assert.equal(entitlementErrorMessage(product), "BASIC paketində maksimum 1 000 aktiv məhsul yerləşdirə bilərsiniz.");
  assert.equal(entitlementErrorMessage(variant), "BASIC paketində maksimum 3 000 aktiv variant mümkündür.");
  for (const error of [product, variant]) {
    const cut = entitlementErrorMessage(error), old = entitlementErrorMessage(new EntitlementError(error.code, error.plan));
    assert.ok(old.startsWith(`${cut} Daha çox `)); assert.equal(error.limit! > 0, true);
    assert.equal((await entitlementErrorResponse(error).json()).upgradeTarget, null);
  }
  assert.equal(withoutUpgradeHint("Paket məhsul limitinə çatdınız. Daha çox məhsul üçün paketi yüksəltin.", true), "Paket məhsul limitinə çatdınız.");
  assert.equal(withoutUpgradeHint("Paket məhsul limitinə çatdınız. Daha çox məhsul üçün paketi yüksəltin."), "Paket məhsul limitinə çatdınız. Daha çox məhsul üçün paketi yüksəltin.");
  assert.equal(withoutUpgradeHint("PRO paketində maksimum 3 000 aktiv məhsul yerləşdirə bilərsiniz.", true), "PRO paketində maksimum 3 000 aktiv məhsul yerləşdirə bilərsiniz.");
});

test("a draft with options before approval is still refused; the words are the existing approval sentence", async () => {
  const run = async (row: Row, kind: "SELLER" | "ADMIN") => {
    const writes: string[] = [];
    const tx = {
      $queryRaw: async () => [{ id: "s1" }], ...client(row),
      product: { findMany: async () => [], create: async () => { writes.push("product"); return {}; } },
      productVariant: { findMany: async () => [], count: async () => 0 }, category: { findMany: async () => [], findUnique: async () => null },
    };
    const db = { ...tx, $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) };
    const body = { name: "Köynək", price: 10, status: "DRAFT", images: [], variantsEnabled: true, variants: [{ name: "S", options: { "Ölçü": "S" }, isActive: true, quantity: 1, lowStockThreshold: 1, images: [] }] };
    const response = await createStoreProduct(db, { storeId: "s1", actor: { kind, userId: "u1" }, body });
    return { status: response.status, body: await response.json() as { error: string; code?: string }, writes };
  };
  const seller = await run({ status: "DRAFT", isActive: false }, "SELLER");
  assert.deepEqual([seller.status, seller.body.code, seller.body.error, seller.writes], [409, "SUBSCRIPTION_REQUIRED", STORE_BLOCKER_TEXT.notApproved, []]);
  const hidden = await run({ status: "ACTIVE", isActive: false, grant: { tier: "BASIC", endsAt: null } }, "SELLER");
  assert.deepEqual([hidden.status, hidden.body.error, hidden.writes], [409, "Bu əməliyyat üçün aktiv mağaza tələb olunur.", []]);
  for (const answer of [await run({ status: "DRAFT", isActive: false }, "ADMIN"), await run({ status: "ACTIVE", isActive: false }, "SELLER")]) assert.equal(answer.body.error, "Bu əməliyyat üçün aktiv mağaza və abunəlik tələb olunur.");
});

test("creating a product as active in a store that cannot sell: refused in every case, before any write", async () => {
  const run = async (row: Row) => {
    const writes: string[] = [];
    const tx = { $queryRaw: async () => [{ id: "s1" }], store: { findUnique: async () => storeRow(row), findMany: async () => [] }, product: { create: async () => { writes.push("product"); return {}; } } };
    const db = { ...tx, legalAcceptance: { findUnique: async () => ({ id: "a" }) }, category: { findMany: async () => [{ id: "c", parentId: null, isActive: true, requiresSize: false }] }, $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) };
    const response = await createStoreProduct(db, { storeId: "s1", actor: { kind: "SELLER", userId: "u1" }, body: { name: "Köynək", price: 10, status: "ACTIVE", categoryId: "c", images: ["/uploads/vendors/s1/00000000-0000-4000-8000-000000000000.webp"], quantity: 1, lowStockThreshold: 1 } });
    return { status: response.status, error: (await response.json() as { error: string }).error, writes };
  };
  assert.deepEqual(await run({ status: "PENDING_REVIEW", isActive: false }), { status: 409, error: STORE_BLOCKER_TEXT.notApproved, writes: [] });
  assert.deepEqual(await run({ status: "ACTIVE", isActive: false, grant: { tier: "BASIC", endsAt: null } }), { status: 409, error: "Bu əməliyyat üçün aktiv mağaza tələb olunur.", writes: [] });
  assert.deepEqual(await run({ status: "ACTIVE", isActive: true }), { status: 409, error: "Məhsul yalnız aktiv mağaza, satıcı hesabı və abunəlik olduqda yayımlana bilər", writes: [] });
});

const state = (overrides: Partial<StorePublicationState>): StorePublicationState => ({ status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false, vendorActive: true, cityActive: true, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "A", voen: "1234567891", legalAddress: null, subscriptionStatus: null, planSlug: null, planActive: false, periodStart: null, periodEnd: null, complimentary: null, ...overrides });
const product: DraftProductCandidate = { id: "p", name: "Köynək", description: null, price: 10, discountPrice: null, categoryId: "c", category: { isActive: true }, images: ["/a.webp"], inventory: [{ variantId: null, quantity: 1, reserved: 0 }], variants: [] };

test("publishing a product: refused in the same cases; the plan sentence is left out only for the two groups", () => {
  const check = (store: StorePublicationState, activeProductCount = 0) => checkVendorProductActivation({ store, product, activeProductCount });
  const draft = check(state({ status: "DRAFT", isActive: false, legalInfoApproved: false }));
  assert.ok(!draft.ok && draft.reason === "STORE_NOT_ELIGIBLE" && draft.blockers.length > 0);
  assert.ok(!draft.ok && "blockers" in draft && draft.blockers.every((text) => !PLAN_WORDS.test(text)) && draft.blockers.includes(STORE_BLOCKER_TEXT.notApproved));
  const noPlan = check(state({}));
  assert.deepEqual(noPlan, { ok: false, reason: "STORE_NOT_ELIGIBLE", blockers: [STORE_BLOCKER_TEXT.planRequired] });
  const grant = { tier: "BASIC" as const, endsAt: null };
  assert.deepEqual(check(state({ isActive: false, complimentary: grant })), { ok: false, reason: "STORE_NOT_ELIGIBLE", blockers: [STORE_BLOCKER_TEXT.hidden] });
  assert.deepEqual(check(state({ complimentary: grant })), { ok: true, plan: "BASIC" });
  assert.deepEqual(check(state({ complimentary: grant }), 1000), { ok: false, reason: "PRODUCT_LIMIT_REACHED", plan: "BASIC", current: 1000, limit: 1000, hidePlanWording: true });
  assert.deepEqual(check(state({ subscriptionStatus: "ACTIVE", planSlug: "basic", planActive: true }), 1000), { ok: false, reason: "PRODUCT_LIMIT_REACHED", plan: "BASIC", current: 1000, limit: 1000 });
});

test("import page gate: only the sentence for the two groups; the old card for everyone else; text is escaped", () => {
  const only = renderToStaticMarkup(createElement(VendorPlanGate, { storeId: "s1", message: FIRST_DAY_TEXT.importLater, messageOnly: true }));
  assert.ok(only.includes(FIRST_DAY_TEXT.importLater)); assert.doesNotMatch(only, /<a |paket|Abunəlik/i);
  const old = renderToStaticMarkup(createElement(VendorPlanGate, { storeId: "s1", message: "<b>x</b>" }));
  assert.match(old, /Bu imkan paketinizə daxil deyil/); assert.match(old, /href="\/vendor\/s1\/subscription"/); assert.match(old, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(read("components/vendor-section.tsx"), /setImportsMessageOnly\(result\.hidePlanWording===true\)/);
});

test("menu: the import entry is there before approval; every import route keeps its server check", () => {
  assert.match(read("app/vendor/[storeId]/layout.tsx"), /canUseBulkImport=\{hasFeature\(entitlement, "BULK_IMPORT"\) \|\| entitlement\.awaitingApproval\}/);
  for (const [path, count] of [["app/api/vendor/[storeId]/imports/jobs/route.ts", 1], ["app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts", 1], ["app/api/vendor/[storeId]/[section]/route.ts", 2]] as const) {
    assert.equal(read(path).match(/assertFeature\(entitlement, ?"BULK_IMPORT"\)/g)?.length, count, path);
  }
});
