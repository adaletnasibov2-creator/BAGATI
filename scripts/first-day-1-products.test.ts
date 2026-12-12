/**
 * FIRST-DAY-1: product pages before approval. D5 (checklist), D6 (auto-publish notice; the auto-publish itself stays),
 * D8 (empty catalogue). The "Yayımla" rule and the server checks are the old ones.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import VendorProductCreateForm, { type SellerSaleState } from "../components/vendor-product-create-form";
import { VendorAutoPublishNotice } from "../components/vendor-first-day";
import { VendorPublishChecklist } from "../components/vendor-publish-checklist";
import { FIRST_DAY_TEXT } from "../lib/first-day-text";
import { SELLER_PANEL_3_TEXT } from "../lib/seller-panel-3";

(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const OLD_NOTICE = "Mağaza, satıcı hesabı və abunəlik aktiv olana qədər məhsul qaralama kimi saxlanıla bilər, lakin yayımlana bilməz.";
const form = (props: { canSell: boolean; sale?: SellerSaleState; admin?: object }) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: { push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} } as never }, createElement(VendorProductCreateForm, { storeId: "s1", categories: [{ id: "c", name: "Geyim", slug: "geyim", parentId: null, sortOrder: 0 }] as never, brands: [], ...props } as never)));

test("D5: a ready product says when it can be published; a missing point and an approved store read as before", () => {
  const list = (props: { blockers: string[]; awaitingApproval?: boolean }) => renderToStaticMarkup(createElement(VendorPublishChecklist, props));
  assert.ok(list({ blockers: [], awaitingApproval: true }).includes(FIRST_DAY_TEXT.productReady));
  assert.ok(!list({ blockers: [], awaitingApproval: true }).includes(SELLER_PANEL_3_TEXT.ready));
  assert.ok(list({ blockers: [] }).includes(SELLER_PANEL_3_TEXT.ready));
  assert.equal(list({ blockers: ["x"], awaitingApproval: true }), list({ blockers: ["x"] }));
});

test("new product: D6 before approval, nothing while loading, the cut sentence with a free grant, the old one otherwise", () => {
  const waiting = form({ canSell: false, sale: { awaitingApproval: true, hidePlanWording: true } });
  assert.ok(waiting.includes(FIRST_DAY_TEXT.draftsGoLive) && !waiting.includes("abunəlik"));
  const loading = form({ canSell: false, sale: null });
  assert.ok(!loading.includes(FIRST_DAY_TEXT.draftsGoLive) && !loading.includes("yayımlana bilməz"));
  const free = form({ canSell: false, sale: { awaitingApproval: false, hidePlanWording: true } });
  assert.ok(free.includes("Məhsul qaralama kimi saxlanıla bilər, lakin yayımlana bilməz.") && !free.includes("abunəlik"));
  assert.ok(form({ canSell: false, sale: { awaitingApproval: false, hidePlanWording: false } }).includes(OLD_NOTICE));
  const open = form({ canSell: true, sale: { awaitingApproval: false, hidePlanWording: true } });
  assert.ok(!open.includes("yayımlana bilməz") && !open.includes(FIRST_DAY_TEXT.draftsGoLive));
  assert.ok(OLD_NOTICE.toLocaleLowerCase("az").endsWith("məhsul qaralama kimi saxlanıla bilər, lakin yayımlana bilməz."), "a cut, not a new sentence");
});

test("\"Yayımla\" stays off until the server says the store can sell", () => {
  for (const html of [form({ canSell: false, sale: { awaitingApproval: true, hidePlanWording: true } }), form({ canSell: false, sale: null })]) assert.match(html, /<button type="submit" name="intent" disabled="" [^>]*value="publish"|<button [^>]*value="publish"[^>]*disabled=""|<button [^>]*disabled=""[^>]*value="publish"/);
});

test("D6: exact text; on the product list only before approval; the auto-publish code is untouched", () => {
  assert.ok(renderToStaticMarkup(createElement(VendorAutoPublishNotice)).includes(`>${FIRST_DAY_TEXT.draftsGoLive}</p>`));
  assert.match(read("components/vendor-section.tsx"), /\{data\.awaitingApproval&&<VendorAutoPublishNotice\/>\}/);
  const publishing = read("lib/admin-store-product-publishing.ts");
  assert.match(publishing, /export async function publishEligibleDraftProducts\(/); assert.match(publishing, /action: "ADMIN_STORE_AUTO_PUBLISH_PRODUCT"/);
  assert.match(read("lib/store-review-transaction.ts"), /const products = activating\n\s+\? await publishEligibleDraftProducts\(tx, \{/);
});

test("the flags are the signed-in owner's own store only: access check first, its store id, no other data", () => {
  const list = read("app/api/vendor/[storeId]/products/route.ts"), one = read("app/api/vendor/[storeId]/products/[productId]/route.ts");
  const get = list.slice(list.indexOf("export async function GET"), list.indexOf("export async function POST"));
  assert.ok(get.indexOf("requireStoreAccess(storeId)") > 0 && get.indexOf("requireStoreAccess(storeId)") < get.indexOf("getStoreEntitlements(access.storeId, db)"));
  assert.match(get, /canSell: eligibleStoreIds\.has\(access\.storeId\), \.\.\.sellerWording\(entitlement\) \}\);/);
  assert.match(one, /db\.store\.findUnique\(\{ where: \{ id: access\.storeId \}, select: \{ status: true \} \}\)/);
  assert.ok(one.indexOf("hasVendorProductStoreAccess(access)") < one.indexOf("db.store.findUnique("));
});

test("D8: the empty catalogue on the product list and the dashboard", () => {
  const section = read("components/vendor-section.tsx"), overview = read("app/vendor/[storeId]/page.tsx");
  assert.match(section, /description=\{!data\.total&&!filtered\?FIRST_DAY_TEXT\.firstProduct:undefined\}/, "not for an empty search result");
  assert.match(section, /size="sm">\{FIRST_DAY_TEXT\.addProduct\}<\/ButtonLink>:undefined/);
  assert.match(overview, /title="Məhsul yoxdur" description=\{FIRST_DAY_TEXT\.firstProduct\}/);
  assert.doesNotMatch(overview, /Kataloqunuzu ilk məhsulla yaradın/);
});
