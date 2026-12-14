/**
 * RETURNS-CLEANUP-1 (owner rule: the site has no return flow; a buyer brings goods back to the store in person). No real
 * database: a fake client that records every access is installed first; app modules load after it with `await import()`.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync,readdirSync, readFileSync } from "node:fs";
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
    ["products", "Məhsullarım"], ["products/new", "Məhsul əlavə et"], ["imports", "Məhsulları toplu əlavə et"], ["photos", "Şəkilləri əlavə et"], ["inventory", "Anbar qalığı"],
    ["orders", "Sifarişlər"], ["inquiries", "Mesajlar"], ["messages", "Söhbətlər"], ["campaigns", "Kampaniyalar"], ["sales", "Satış və gəlir"], ["reviews", "Müştəri rəyləri"],
    ["notifications", "Bildirişlər"], ["subscription", "Abunəliyim"], ["settings", "Hesab və parametrlər"], ["api", "API açarları"], ["security", "Təhlükəsizlik"],
  ]);
});

test("seller dashboard: no return card, count or link", () => {
  assert.doesNotMatch(read("app/vendor/[storeId]/page.tsx"), /qaytarılma|returnRequest|"returns"|RotateCcw/i);
});

test("no seller screen mentions return requests (the empty notification list did)", () => {
  const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(`${dir}/${entry.name}`) : /\.tsx?$/.test(entry.name) ? [`${dir}/${entry.name}`] : []);
  const seller = [...walk("app/vendor"), ...walk("components").filter((path) => path.startsWith("components/vendor-")), ...walk("lib").filter((path) => path.startsWith("lib/vendor-"))];
  assert.ok(seller.length > 40);
  for (const path of seller) assert.doesNotMatch(read(path), /qaytar[ıi]lma|qaytarma (sorğu|müraciət)/i, path);
  assert.ok(read("components/vendor-notifications-panel.tsx").includes("Yeni sifarişlər, anbar xəbərdarlıqları burada görünəcək."));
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

/** The whole route module: every method is a bare 404, and the file imports nothing (no session, database or e-mail). */
async function assertClosedApi(loaded: unknown, file: string, body: unknown) {
  await assertFakePrisma();
  const route = loaded as Record<string, (...args: unknown[]) => Response | Promise<Response>>;
  touched.length = 0;
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
    const request = new Request("https://shop.example/api/x", { method, body: method === "GET" ? undefined : JSON.stringify(body) });
    const response = await route[method](request, { params: Promise.resolve({ storeId: "s1" }) });
    assert.equal(response.status, 404, method);
    assert.equal(await response.text(), "", method);
    assert.equal(request.bodyUsed, false, `${method}: the body is not read`);
  }
  assert.deepEqual(touched, []);
  assert.doesNotMatch(read(file), /\bimport\b|\brequire\(/);
}

test("seller returns API: every method answers 404 and touches nothing", async () => {
  await assertClosedApi(await import("../app/api/vendor/[storeId]/returns/route"), "app/api/vendor/[storeId]/returns/route.ts", { id: "r1", action: "restore-stock" });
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

// ---- Buyer side ------------------------------------------------------------------------------------------------------

test("buyer menus: no return entry; the other entries unchanged, in the same order", async () => {
  const { AccountNavigation } = await import("../components/account-navigation");
  const side = renderAt("/account", createElement(AccountNavigation as React.FC<{ messagesUnread: number }>, { messagesUnread: 0 }));
  assert.deepEqual([...side.matchAll(/href="([^"]+)"/g)].map(([, href]) => href), ["/account", "/orders", "/account/messages", "/account/addresses", "/favorites", "/account/notifications", "/vendor/apply", "/account/profile", "/account/security"]);
  assert.doesNotMatch(side, /qaytar/i);
  const menu = read("components/customer-account-menu.tsx");
  assert.ok(menu.includes('["/account/messages", "Mesajlarım"]]), ["/account/addresses", "Ünvanlarım"], ["/favorites", "Sevimlilər"], ["/account/notifications", "Bildirişlər"], ["/account/security", "Təhlükəsizlik"]]'));
  assert.doesNotMatch(menu, /returns|qaytar/i);
});

test("buyer returns page: 404 for everybody, before any session or database read", async () => {
  await assertFakePrisma();
  const { default: ReturnsPage } = await import("../app/(customer)/account/returns/page");
  touched.length = 0;
  assert.throws(() => ReturnsPage(), is404);
  assert.deepEqual(touched, []);
  assert.ok(!existsSync(join(root, "components/customer-returns.tsx")));
});

test("buyer returns API: no request can be created or cancelled; every method answers 404", async () => {
  await assertClosedApi(await import("../app/api/account/returns/route"), "app/api/account/returns/route.ts", { orderItemId: "i1", reason: "DAMAGED", resolution: "REFUND" });
});

test("/about: the cut sentence is the only change of the page text", async () => {
  const { default: AboutPage } = await import("../app/(customer)/about/page");
  const page = AboutPage() as React.ReactElement<{ children: React.ReactNode }>;
  const text = renderToStaticMarkup(createElement(React.Fragment, null, page.props.children)).replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
  assert.doesNotMatch(text, /sorğusu göndərin/);
  const kept = "Qaytarma şərtləri mağazadan asılı ola bilər;";
  assert.equal(text.split(kept).length, 2);
  // With the sentence back in its place the text has the hash that was pinned before this task (design-t9).
  const before = text.replace(kept, `Problem olsa, hesabınızdan qaytarma sorğusu göndərin. ${kept}`);
  assert.equal(createHash("sha256").update(before, "utf8").digest("hex"), "7de9aa86531b46cbe31af16f0e28b008cf421541786220b82a9bb2764c11bdf9");
});

test("order page: both lines lost the return request, the link is gone", async () => {
  const { OrderCancelActions } = await import("../components/order-cancel-actions");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const row = (id: string, state: "IN_TRANSIT" | "DELIVERED") => ({ id, storeName: `Mağaza ${id}`, state, openRequestId: null, lastRequestRejected: false, rejectResponse: null, refundPending: false });
  const html = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(OrderCancelActions, { orderId: "o1", direct: false, storeOrders: [row("a", "IN_TRANSIT"), row("b", "DELIVERED")] })));
  assert.match(html, /Mağaza a<\/p><p class="[^"]*">Sifariş yoldadır\.<\/p>/);
  assert.match(html, /Mağaza b<\/p><p class="[^"]*">Sifariş çatdırılıb\.<\/p>/);
  assert.doesNotMatch(html, /qaytar|<a /i);
});

test("nothing in the app creates or reads a return request outside the admin", () => {
  const files: string[] = [];
  const walk = (dir: string) => { for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) { const path = `${dir}/${entry.name}`; if (entry.isDirectory()) walk(path); else if (/\.tsx?$/.test(entry.name)) files.push(path); } };
  for (const dir of ["app", "components", "lib"]) walk(dir);
  const using = (pattern: RegExp) => files.filter((path) => pattern.test(read(path))).sort();
  assert.deepEqual(using(/returnRequest\.(create|createMany|upsert|delete|deleteMany)\(/), []);
  assert.deepEqual(using(/returnRequest\.(update|updateMany)\(/), ["app/api/admin/returns/route.ts"], "the admin decision is the only write");
  assert.deepEqual(using(/["'`]\/(api\/)?account\/returns/), []);
  assert.deepEqual(using(/\/vendor\/\$\{[^}]*\}\/returns/), []);
});

// ---- Admin and e-mails -----------------------------------------------------------------------------------------------

test("admin decision: the buyer is still told, the seller gets no e-mail; no seller return e-mail is queued anywhere", () => {
  const route = read("app/api/admin/returns/route.ts");
  assert.deepEqual([...route.matchAll(/enqueueEmail\(tx, \{[^\n]*template: "([A-Z_]+)"/g)].map(([, template]) => template), ["RETURN_STATUS"]);
  assert.doesNotMatch(route, /vendor|return-status-seller/);
  assert.match(route, /RETURN_ADMIN_\$\{next\}/, "the audit row stays");
  // The two seller templates stay only so that a row queued before this change can still be sent.
  const templates = /template: "SELLER_RETURN_(REQUEST|STATUS)"/;
  const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(`${dir}/${entry.name}`) : /\.tsx?$/.test(entry.name) ? [`${dir}/${entry.name}`] : []);
  assert.deepEqual([...walk("app"), ...walk("lib")].filter((path) => templates.test(read(path))), []);
});

test("admin screens for returns stay: list, menu entry, waiting counter, export", async () => {
  const { ADMIN_LIST_EXPORTS } = await import("../lib/admin-power-1");
  assert.ok((ADMIN_LIST_EXPORTS as readonly string[]).includes("returns"));
  assert.ok(read("lib/admin-nav.ts").includes('["/admin/returns", "Qaytarılma sorğuları", RotateCcw]'));
  assert.ok(read("app/admin/_sections/index.ts").includes('route==="returns", render: renderReturns'));
  assert.match(read("lib/admin-dashboard-activity.ts"), /returnRequest\.count\(\{ where: \{ status: "REQUESTED" \} \}\)/);
});

// ---- Stored rows -----------------------------------------------------------------------------------------------------

test("no migration or schema change: the ReturnRequest table, its enums and the order status stay", () => {
  const schema = read("prisma/schema.prisma");
  for (const name of ["model ReturnRequest {", "enum ReturnStatus {"]) assert.ok(schema.includes(name), name);
  assert.ok(!readdirSync(join(root, "prisma/migrations")).some((name) => /returns?_cleanup/i.test(name)));
});
