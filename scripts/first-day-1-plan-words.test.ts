/**
 * FIRST-DAY-1: seller pages show no plan, price or "upgrade" words before approval and with the admin's free grant.
 * Renders where a component can be rendered alone, source checks for the server pages; the server decides every time.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import VendorSubscriptionPanel from "../components/vendor-subscription-panel";
import VendorStoreProfileEditor from "../components/vendor-store-profile-editor";
import { VendorNavigation } from "../components/vendor-navigation";
import { planLimitMeter } from "../lib/seller-panel-3";
import { storeEntitlementSelect, storeEntitlementState } from "../lib/subscription-entitlements";

(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const router = { push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };
const render = (element: React.ReactElement) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(PathnameContext.Provider, { value: "/vendor/s1" }, element)));
const PLAN_WORDS = /abunə|paketin|BASIC|\bPRO\b|\bplan[ıi]?\b|₼\s*\/\s*ay|Ödəniş provayderi/i;

const usage = { products: 3, variants: 12 }, limits = { activeProducts: 1000, activeVariants: 3000 };

test("\"Abunəliyim\" opened directly: only the two counts; nothing is drawn before the server's answer", () => {
  const html = render(createElement(VendorSubscriptionPanel, { storeId: "s1", data: { subscription: null, plans: [], usage, entitlement: { limits, hidePlanWording: true } } }));
  assert.match(html, /Aktiv məhsullar<\/p><b[^>]*>3 \/ 1000<\/b>/); assert.match(html, /Aktiv seçimlər<\/p><b[^>]*>12 \/ 3000<\/b>/);
  assert.doesNotMatch(html, PLAN_WORDS); assert.doesNotMatch(html, /<select|<button|<a /);
  assert.equal(render(createElement(VendorSubscriptionPanel, { storeId: "s1", data: {} })), "");
});

test("\"Abunəliyim\" for a seller who needs a plan is unchanged: state, prices, choice", () => {
  const html = render(createElement(VendorSubscriptionPanel, { storeId: "s1", data: { subscription: null, plans: [{ id: "p1", name: "BASIC", monthlyPrice: "20" }], usage, entitlement: { limits: null, hidePlanWording: false } } }));
  for (const part of ["Abunəlik vəziyyəti", "Bu mağaza üçün hələ plan seçilməyib.", "BASIC · 20.00 ₼/ay", "Planı seç və davam et", "3 / —"]) assert.ok(html.includes(part), part);
});

const store = { id: "s1", name: "Aysel", slug: "aysel", description: null, logoUrl: null, bannerUrl: null, theme: "forest", storefrontBrandingAvailable: true, cityId: "c", address: null, latitude: null, longitude: null, mapUrl: null, contactPhone: null, contactEmail: null, freeDeliveryThreshold: 0, deliveryFee: 0, status: "DRAFT", isActive: false, legalInfoApproved: false, reviewNote: null, vendor: { sellerType: null, legalName: null, voen: null, legalAddress: null }, subscription: null };

test("store profile: no subscription badge, sentence or section for the two groups; unchanged for the others", () => {
  const profile = (hidePlanWording: boolean) => render(createElement(VendorStoreProfileEditor, { store: { ...store, hidePlanWording }, cities: [{ id: "c", name: "Bakı" }], legalRequirementsByType: {} }));
  assert.doesNotMatch(profile(true), /abunəlik|Ödəniş provayderi/i);
  const full = profile(false);
  for (const part of ["Abunəlik yoxdur", "uyğun abunəlik qaydalarından asılıdır", "ABUNƏLİK", "Ödəniş provayderi qoşulmayıb."]) assert.ok(full.includes(part), part);
  for (const html of [profile(true), full]) assert.ok(html.includes("Yoxlamaya göndər") && html.includes("Profili yadda saxla"));
});

test("menu: \"Abunəliyim\" is left out only when the server says so; every other entry stays", () => {
  const menu = (props: object) => [...render(createElement(VendorNavigation, { storeId: "s1", canUseBulkImport: true, ...props })).matchAll(/href="\/vendor\/s1\/?([^"]*)"/g)].map(([, path]) => path);
  const all = menu({}), hidden = menu({ showSubscription: false });
  assert.ok(all.includes("subscription"));
  assert.deepEqual(hidden, all.filter((path) => path !== "subscription"));
});

test("limit meter: the count and the limit stay, the sentence about a bigger plan goes", () => {
  const at = (hidePlanWording?: boolean) => planLimitMeter({ active: 1000, limit: 1000, plan: "BASIC", hidePlanWording })!;
  assert.equal(at(true).value, "1 000 / 1 000"); assert.equal(at(true).atLimit, true);
  assert.equal(at(true).message, "BASIC paketində maksimum 1 000 aktiv məhsul yerləşdirə bilərsiniz.");
  assert.equal(at().message, "BASIC paketində maksimum 1 000 aktiv məhsul yerləşdirə bilərsiniz. Daha çox məhsul üçün PRO paketinə keçin.");
});

test("the API sends no plan list, price or subscription row for the two groups; choosing a plan stays possible as before", () => {
  const route = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.match(route, /subscription:hidePlanWording\?null:subscription,plans:hidePlanWording\?\[\]:plans,/);
  assert.match(route, /\.\.\.\(entitlement\.hidePlanWording\?\{subscription:null\}:\{\}\),hidePlanWording:entitlement\.hidePlanWording,/);
  assert.match(route, /data:\{storeId,planId:plan\.id,status:"PENDING"\}/, "POST subscription unchanged");
});

test("seller pages read the state from the store itself and hide the badges and prices", () => {
  const layout = read("app/vendor/[storeId]/layout.tsx"), overview = read("app/vendor/[storeId]/page.tsx"), list = read("app/vendor/page.tsx"), plans = read("app/vendor/subscription/page.tsx"), sales = read("components/vendor-sales-report.tsx");
  assert.match(layout, /\{!entitlement\.hidePlanWording && <Badge [^>]*subscriptionStatusTone/); assert.match(layout, /showSubscription=\{!entitlement\.hidePlanWording\}/);
  assert.match(overview, /\{!entitlement\.hidePlanWording && <Badge tone="neutral">Abunəlik: /);
  assert.match(list, /const hidePlanWording = hidesPlanWording\(storeEntitlementState\(store\)\);/); assert.match(list, /\{\(store\.adminManaged\|\|!hidePlanWording\)&&<div/);
  assert.doesNotMatch(list, /plan məlumatlarını|ödəniş və aktivləşdirmə/);
  assert.match(list, /Hələ mağaza yaratmamısınız<\/h2><ButtonLink href="\/vendor\/stores\/new"/);
  assert.match(plans, /const own = await prisma\.store\.findMany\(\{ where: \{ vendor: \{ userId: user\.id \} \}/, "only the seller's own stores");
  assert.match(plans, /where: \{ id: \{ in: planStoreIds \}, vendor: \{ userId: user\.id \} \}/); assert.match(plans, /if \(!planStoreIds\.length\) redirect\("\/vendor"\);/);
  assert.equal(sales.match(/data\.hidePlanWording \? null : </g)?.length, 3, "the three locked PRO cards");
});

test("the rule input is built in one place and always carries the free grant", () => {
  assert.deepEqual(storeEntitlementSelect.complimentaryEntitlements.where, { revokedAt: null });
  const state = storeEntitlementState({ status: "ACTIVE", isActive: true, adminManaged: false, city: { isActive: true }, vendor: { user: { isActive: true } }, subscription: null, complimentaryEntitlements: [{ tier: "PRO", endsAt: null }] });
  assert.deepEqual(state.complimentary, { tier: "PRO", endsAt: null }); assert.equal(state.subscriptionStatus, null); assert.equal(state.planActive, false);
});
