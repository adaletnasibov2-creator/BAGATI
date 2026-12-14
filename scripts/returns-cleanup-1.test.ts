/**
 * RETURNS-CLEANUP-1 (owner rule: the site has no return flow; a buyer brings goods back to the store in person). No real
 * database: a fake client that records every access is installed first; app modules load after it with `await import()`.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

(globalThis as { React?: typeof React }).React = React;
const renderAt = (path: string, element: React.ReactElement) => renderToStaticMarkup(createElement(PathnameContext.Provider, { value: path }, element));
const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

const touched: string[] = [];
const fakePrisma = new Proxy({}, {
  get: (_target, key) => {
    if (typeof key === "symbol" || key === "then") return undefined;
    touched.push(key);
    throw new Error(`database access in a closed route: ${key}`);
  },
});
(globalThis as { prisma?: unknown }).prisma = fakePrisma;
async function assertFakePrisma() {
  assert.equal((await import("../lib/prisma")).prisma as unknown, fakePrisma);
}
/** notFound() throws Next's 404 signal. */
const is404 = (error: unknown) => String((error as { digest?: string }).digest) === "NEXT_HTTP_ERROR_FALLBACK;404";

// ---- Seller panel ----------------------------------------------------------------------------------------------------

test("seller menu: no return entry; every other entry unchanged, in the same order", async () => {
  const { VendorNavigation } = await import("../components/vendor-navigation");
  const html = renderAt("/vendor/s1", createElement(VendorNavigation, { storeId: "s1", canUseBulkImport: true, conversations: 0, showSubscription: true, sellerApi: true }));
  assert.doesNotMatch(html, /qaytar|\/returns/i);
  const aside = html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
  const links = [...aside.matchAll(/<a [^>]*href="\/vendor\/s1\/?([^"]*)"[^>]*>.*?<span class="min-w-0 flex-1">([^<]*)<\/span>/g)].map(([, path, label]) => [path, label]);
  assert.deepEqual(links, [
    ["", "İdarəetmə paneli"], ["profile", "Mağazam"],
    ["products", "Məhsullarım"], ["products/new", "Məhsul əlavə et"], ["imports", "Məhsulları toplu əlavə et"], ["inventory", "Anbar qalığı"],
    ["orders", "Sifarişlər"], ["inquiries", "Mesajlar"], ["messages", "Söhbətlər"], ["campaigns", "Kampaniyalar"], ["sales", "Satış və gəlir"], ["reviews", "Müştəri rəyləri"],
    ["notifications", "Bildirişlər"], ["subscription", "Abunəliyim"], ["settings", "Hesab və parametrlər"], ["api", "API açarları"], ["security", "Təhlükəsizlik"],
  ]);
});

test("seller dashboard: no return card, count or link", () => {
  assert.doesNotMatch(read("app/vendor/[storeId]/page.tsx"), /qaytarılma|returnRequest|"returns"|RotateCcw/i);
});

test("seller returns page: 404 before any session or database read", async () => {
  await assertFakePrisma();
  const { default: Section } = await import("../app/vendor/[storeId]/[section]/page");
  touched.length = 0;
  await assert.rejects(Section({ params: Promise.resolve({ storeId: "s1", section: "returns" }) }), is404);
  assert.deepEqual(touched, []);
  assert.ok(!existsSync(join(root, "components/vendor-returns.tsx")));
  assert.doesNotMatch(read("components/vendor-section.tsx"), /"returns"|VendorReturns/);
});

test("seller returns API: every method answers 404 and touches nothing", async () => {
  await assertFakePrisma();
  const route = await import("../app/api/vendor/[storeId]/returns/route") as unknown as Record<string, (...args: unknown[]) => Response | Promise<Response>>;
  touched.length = 0;
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
    const body = method === "GET" ? undefined : JSON.stringify({ id: "r1", action: "restore-stock" });
    const response = await route[method](new Request("https://shop.example/api/vendor/s1/returns", { method, body }), { params: Promise.resolve({ storeId: "s1" }) });
    assert.equal(response.status, 404, method);
    assert.equal(await response.text(), "", method);
  }
  assert.deepEqual(touched, []);
  // The file has no import at all: it cannot reach the session, the database or the e-mail queue.
  assert.doesNotMatch(read("app/api/vendor/[storeId]/returns/route.ts"), /^import /m);
});

test("seller notifications: no return title is written or linked", async () => {
  const { VENDOR_NOTIFICATION_TITLES, vendorNotificationHref } = await import("../lib/vendor-notifications");
  assert.ok(Object.values(VENDOR_NOTIFICATION_TITLES).every((title) => !/qaytar/i.test(title)));
  assert.equal(vendorNotificationHref("s1", "Yeni qaytarılma sorğusu", true), null);
  assert.equal(vendorNotificationHref("s1", "Yeni sifariş", true), "/vendor/s1/orders");
});

test("kept on purpose: the seller's 'Qaytarıldı' order button and the manual stock rule", async () => {
  const { allowedVendorOrderTransitions, statusLabel } = await import("../lib/order-status");
  for (const status of ["SHIPPED", "HANDED_TO_COURIER", "DELIVERED"]) assert.ok(allowedVendorOrderTransitions(status).includes("RETURNED"), status);
  assert.equal(statusLabel("RETURNED"), "Qaytarıldı");
  assert.match(read("lib/order-fulfillment.ts"), /input\.targetStatus === "CANCELLED"\n\s+\? await restoreCancelledStoreOrderInventory/);
});

// ---- Stored rows -----------------------------------------------------------------------------------------------------

test("no migration or schema change: the ReturnRequest table, its enums and the order status stay", () => {
  const schema = read("prisma/schema.prisma");
  for (const name of ["model ReturnRequest {", "enum ReturnStatus {"]) assert.ok(schema.includes(name), name);
  assert.ok(!readdirSync(join(root, "prisma/migrations")).some((name) => /returns?_cleanup/i.test(name)));
});
