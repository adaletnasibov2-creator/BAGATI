/**
 * FIRST-DAY-1: seller dashboard and store list. D3 (what the review needs, tags) and D4 ("Administrator yoxlayır").
 * Wording and grouping only: the blockers and the submit rule are the old ones.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VendorAdminChecks, VendorReviewNeeds, VendorStepTag } from "../components/vendor-first-day";
import { getStorePublicationBlockers, type StorePublicationState } from "../lib/admin-store-product-publishing";
import { FIRST_DAY_TEXT } from "../lib/first-day-text";
import { sellerStoreBlockers } from "../lib/seller-store-blockers";
import { STORE_BLOCKER_TEXT } from "../lib/store-blocker-text";
import { checkStoreSubmission } from "../lib/store-submission";
import { buildVendorStoreSetup, type VendorStoreSetupInput } from "../lib/vendor-store-setup";

(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const state = (overrides: Partial<StorePublicationState>): StorePublicationState => ({ status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false, vendorActive: true, cityActive: true, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "A", voen: "1234567891", legalAddress: null, subscriptionStatus: null, planSlug: null, planActive: false, periodStart: null, periodEnd: null, complimentary: null, ...overrides });
const setupInput: VendorStoreSetupInput = { name: "A", slug: "a", description: "x", cityName: "Bakı", contactPhone: "1", contactEmail: "a@b.c", address: "x", logoUrl: "/l", bannerUrl: "/b", bannerSupported: true, missingLegalFields: ["VÖEN"], legalInfoApproved: false, adminManaged: false, storeStatus: "DRAFT", storeActive: false, reviewNote: null, subscriptionStatus: null, productCount: 0, activeProductCount: 0 };

test("waiting for review: the admin's points stand under D4, the seller's own stay in the list", () => {
  const blockers = getStorePublicationBlockers(state({ status: "PENDING_REVIEW", isActive: false, legalInfoApproved: false, voen: null, cityActive: false }));
  const { own, admin } = sellerStoreBlockers(blockers, { status: "PENDING_REVIEW", hidePlanWording: true });
  assert.deepEqual(admin, [STORE_BLOCKER_TEXT.notApproved, STORE_BLOCKER_TEXT.hidden, STORE_BLOCKER_TEXT.legalNotApproved]);
  assert.equal(own.length, 2); assert.match(own[0], /şəhəri deaktivdir/); assert.ok(own[1].startsWith(STORE_BLOCKER_TEXT.legalIncompletePrefix));
  assert.ok(blockers.includes(STORE_BLOCKER_TEXT.planRequired), "the rule itself still has the plan point");
});

test("draft and rejected: nothing claims that the administrator is checking", () => {
  for (const status of ["DRAFT", "REJECTED"]) {
    const blockers = getStorePublicationBlockers(state({ status, isActive: false, legalInfoApproved: false, voen: null }));
    const listed = sellerStoreBlockers(blockers, { status, hidePlanWording: true, legalListed: true }), card = sellerStoreBlockers(blockers, { status, hidePlanWording: true });
    assert.deepEqual(listed, { own: [], admin: [] }, "dashboard: the D3 list names the missing fields");
    assert.equal(card.own.length, 1); assert.deepEqual(card.admin, []);
  }
});

test("approved stores: admin points grouped; the plan point stays for a store that needs a plan; suspended as before", () => {
  const approved = getStorePublicationBlockers(state({ isActive: false, legalInfoApproved: false }));
  assert.deepEqual(sellerStoreBlockers(approved, { status: "ACTIVE", hidePlanWording: false }), { own: [STORE_BLOCKER_TEXT.planRequired], admin: [STORE_BLOCKER_TEXT.hidden, STORE_BLOCKER_TEXT.legalNotApproved] });
  const suspended = getStorePublicationBlockers(state({ status: "SUSPENDED", isActive: false }));
  assert.deepEqual(sellerStoreBlockers(suspended, { status: "SUSPENDED", hidePlanWording: false }), { own: suspended, admin: [] });
  assert.deepEqual(sellerStoreBlockers([], { status: "ACTIVE", hidePlanWording: true }), { own: [], admin: [] });
});

test("no blocker is lost: own + admin + the hidden plan point = the full list, for every sent state", () => {
  for (const status of ["PENDING_REVIEW", "ACTIVE", "SUSPENDED"]) for (const hidePlanWording of [true, false]) {
    const all = getStorePublicationBlockers(state({ status, isActive: false, legalInfoApproved: false, vendorActive: false, voen: null }));
    const { own, admin } = sellerStoreBlockers(all, { status, hidePlanWording });
    assert.deepEqual([...own, ...admin].sort(), all.filter((text) => !hidePlanWording || text !== STORE_BLOCKER_TEXT.planRequired).sort(), `${status} ${hidePlanWording}`);
  }
});

test("D3 follows the real submit rule: required = legal fields and sending, everything else optional", () => {
  const draft = buildVendorStoreSetup(setupInput);
  assert.deepEqual(draft.reviewNeeds, { missingLegalFields: ["VÖEN"] });
  assert.deepEqual(draft.steps.filter((step) => step.required).map((step) => step.key), ["legal", "approval"]);
  const rule = (overrides: object) => checkStoreSubmission({ status: "DRAFT", legalInfoApproved: false, adminManaged: false, hasSubscription: false, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "A", voen: "1234567891", legalAddress: null, cityActive: true, ...overrides });
  assert.equal(rule({}).ok, true, "no plan, logo, product or contact is needed"); assert.equal(rule({ voen: null }).ok, false);
  for (const status of ["PENDING_REVIEW", "ACTIVE", "SUSPENDED"]) assert.equal(buildVendorStoreSetup({ ...setupInput, storeStatus: status }).reviewNeeds, null, status);
  assert.notEqual(buildVendorStoreSetup({ ...setupInput, storeStatus: "REJECTED" }).reviewNeeds, null);
});

test("D3 block: title, missing fields, links to the seller's own profile only; values escaped", () => {
  const html = renderToStaticMarkup(createElement(VendorReviewNeeds, { storeId: "s1", missingLegalFields: ["VÖEN", "<b>x</b>"] }));
  assert.ok(html.includes(`>${FIRST_DAY_TEXT.neededForReview}</h2>`)); assert.match(html, /Çatışmır: VÖEN, &lt;b&gt;x&lt;\/b&gt;\./);
  assert.deepEqual([...new Set([...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href))], ["/vendor/s1/profile"]);
  const done = renderToStaticMarkup(createElement(VendorReviewNeeds, { storeId: "s1", missingLegalFields: [] }));
  assert.doesNotMatch(done, /Çatışmır|Hüquqi məlumatı daxil et/); assert.match(done, />Yoxlamaya göndər<\/a>/);
});

test("D4 block and tags: exact texts, nothing when there is nothing to show", () => {
  const html = renderToStaticMarkup(createElement(VendorAdminChecks, { points: [STORE_BLOCKER_TEXT.notApproved] }));
  assert.ok(html.includes(`>${FIRST_DAY_TEXT.adminChecks}</p>`) && html.includes(STORE_BLOCKER_TEXT.notApproved));
  assert.equal(renderToStaticMarkup(createElement(VendorAdminChecks, { points: [] })), "");
  assert.match(renderToStaticMarkup(createElement(VendorStepTag, { required: true })), />Məcburi<\/span>$/);
  assert.match(renderToStaticMarkup(createElement(VendorStepTag, { required: false })), />İstəyə bağlı<\/span>$/);
});

test("the pages are still for the store's owner only", () => {
  assert.match(read("app/vendor/[storeId]/page.tsx"), /const access = await requireVendorStorePage\(storeId\);\n  if \(!access\) notFound\(\);/);
  assert.match(read("app/vendor/[storeId]/page.tsx"), /\{setup\.reviewNeeds && <p className="mt-1"><VendorStepTag required=\{step\.required\}\/><\/p>\}/);
  assert.match(read("app/vendor/page.tsx"), /where: \{ vendor: \{ userId: user\.id \} \},/);
});
