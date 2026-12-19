/**
 * STORE-CITY-CHECK-1 (owner, 2026-12-19): the seller chooses the store's city, it is required, and it never changes by
 * itself. Before, a store whose city was switched off showed another city in the seller's form, and the next save moved it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import VendorStoreCreateForm from "../components/vendor-store-create-form";
import VendorStoreProfileEditor from "../components/vendor-store-profile-editor";
import { submitStoreForReviewAsAdmin } from "../lib/admin-store-submit";
import { checkStoreSubmission, STORE_CITY_REQUIRED_TEXT } from "../lib/store-submission";

(globalThis as { React?: typeof React }).React = React; // classic JSX runtime under tsx

const read = (path: string) => readFileSync(path, "utf8");
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const html = (element: ReactElement) => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, element));
const ON = [{ id: "c-agdam", name: "Ağdam" }, { id: "c-baki", name: "Bakı" }];
const citySelect = (markup: string) => /Mağazanın şəhəri\s*<select name="cityId" required=""[^>]*>(.*?)<\/select>/.exec(markup)?.[1] ?? "";

test("create form: required dropdown of the admin's cities, nothing chosen in advance", () => {
  const select = citySelect(html(createElement(VendorStoreCreateForm, { cities: ON })));
  assert.equal(select, '<option value="" disabled="" selected="">Şəhər seçin</option><option value="c-agdam">Ağdam</option><option value="c-baki">Bakı</option>');
  assert.match(read("app/vendor/stores/new/page.tsx"), /prisma\.city\.findMany\(\{ where: \{ isActive: true \}/);
  const route = read("app/api/vendor/stores/route.ts");
  assert.match(route, /cityId: z\.string\(\)\.min\(1\),/, "required on the server");
  assert.match(route, /prisma\.city\.findFirst\(\{ where: \{ id: data\.cityId, isActive: true \}/);
});

const store = (city: { id: string; name: string }) => ({
  id: "s1", name: "Mağaza", slug: "magaza", description: null, logoUrl: null, bannerUrl: null, theme: "forest", storefrontBrandingAvailable: true,
  cityId: city.id, city, address: null, latitude: null, longitude: null, mapUrl: null, contactPhone: null, contactEmail: null, freeDeliveryThreshold: "0",
  status: "DRAFT", isActive: false, legalInfoApproved: false, reviewNote: null, vendor: { sellerType: null, legalName: null, voen: null, legalAddress: null }, subscription: null,
});
const editSelect = (city: { id: string; name: string }) => citySelect(html(createElement(VendorStoreProfileEditor, { store: store(city), cities: ON, legalRequirementsByType: {} })));

test("edit form: the store's own city is selected, also when an admin switched it off", () => {
  assert.equal(editSelect(ON[1]), '<option value="c-agdam">Ağdam</option><option value="c-baki" selected="">Bakı</option>');
  assert.equal(editSelect({ id: "c-qazax", name: "Qazax" }), '<option value="c-qazax" selected="">Qazax (deaktiv)</option><option value="c-agdam">Ağdam</option><option value="c-baki">Bakı</option>');
});

test("profile save: the store's own city is kept, a new city must be switched on", () => {
  const route = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.match(route, /if\(d\.cityId!==owned\.cityId&&!await db\.city\.findFirst\(\{where:\{id:d\.cityId,isActive:true\},select:\{id:true\}\}\)\)return NextResponse\.json\(\{error:STORE_CITY_REQUIRED_TEXT\},\{status:422\}\);/);
  assert.match(route, /const owned=await db\.store\.findFirst\(\{\r?\n\s*where:\{id:storeId,vendor:\{userId:access\.user\.id\}\},\r?\n\s*select:\{\r?\n\s*id:true,status:true,vendorId:true,cityId:true,/);
  assert.match(route, /city:\{select:\{id:true,name:true\}\},/, "the form gets the store's own city");
});

const complete = { status: "DRAFT", legalInfoApproved: false, adminManaged: false, hasSubscription: false, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Ad", voen: "1234567891", legalAddress: "Ünvan" };

test("send for review: refused while the store's city is switched off", () => {
  assert.equal(STORE_CITY_REQUIRED_TEXT, "Aktiv şəhər seçin");
  assert.deepEqual(checkStoreSubmission({ ...complete, cityActive: true }), { ok: true });
  for (const status of ["DRAFT", "REJECTED", "ACTIVE"]) assert.deepEqual(checkStoreSubmission({ ...complete, status, cityActive: false }), { ok: false, reason: "CITY_INACTIVE", missingFields: [] }, status);
  const route = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.match(route, /cityActive:store\.city\.isActive,/);
  assert.match(route, /if\(submission\.reason==="CITY_INACTIVE"\)return NextResponse\.json\(\{error:STORE_CITY_REQUIRED_TEXT\},\{status:422\}\);/);
});

test("the admin's \"send for review\" follows the same city rule and writes nothing when refused", async () => {
  const run = async (isActive: boolean) => {
    const writes: string[] = [];
    const tx = {
      $queryRaw: async () => [],
      store: {
        findUnique: async () => ({ id: "s1", isActive: false, subscription: null, city: { isActive }, vendor: complete, ...complete }),
        updateMany: async () => { writes.push("store"); return { count: 1 }; },
      },
      auditLog: { create: async () => { writes.push("audit"); } },
    };
    const result = await submitStoreForReviewAsAdmin({ $transaction: (work) => work(tx as never) }, { storeId: "s1", adminId: "a1" });
    return { result, writes };
  };
  assert.deepEqual(await run(false), { result: { ok: false, httpStatus: 422, error: "Aktiv şəhər seçin" }, writes: [] });
  const sent = await run(true);
  assert.equal(sent.result.ok, true);
  assert.deepEqual(sent.writes, ["store", "audit"]);
});

test("no store can be without a city: the column is required and a city with stores cannot be deleted", () => {
  assert.match(read("prisma/schema.prisma"), /model Store \{[\s\S]*?\n\s*cityId\s+String\r?\n/);
  assert.match(read("prisma/migrations/20261001000000_init/migration.sql"), /FOREIGN KEY \("cityId"\) REFERENCES "City"\("id"\) ON DELETE RESTRICT/);
});
