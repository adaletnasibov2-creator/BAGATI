/**
 * EPOINT-C1: public payment return pages for the Epoint cabinet (/payment/success, /payment/error).
 * Pages render the approved texts only, read nothing from the request, are noindex + no-store; a form POST ends on the
 * page through a 303 (body never read); exactly two paths; CSRF and maintenance rules unchanged; no payment file changed.
 * fetch is always stubbed: no test reaches the network or a database.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import PaymentSuccessPage, { metadata as successMetadata, dynamic as successDynamic } from "../app/(customer)/payment/success/page";
import PaymentErrorPage, { metadata as errorMetadata, dynamic as errorDynamic } from "../app/(customer)/payment/error/page";
import {
  isPaymentReturnPath, PAYMENT_RETURN_CACHE_CONTROL, PAYMENT_RETURN_ORDERS_HREF, PAYMENT_RETURN_PATHS, PAYMENT_RETURN_TEXT,
  paymentReturnPostRedirect, paymentReturnRedirectUrl,
} from "../lib/payment-return-pages";
import { isCsrfExemptApiPath } from "../lib/csrf";
import { isMaintenanceExempt, MAINTENANCE_PAGE_TEXT } from "../lib/maintenance";
import { resetMaintenanceStateCache } from "../lib/maintenance-state";
import { isEdgeCacheablePath } from "../lib/edge-cache";
import { isPrivateNoindexPath } from "../lib/private-noindex";
import { ROBOTS_DISALLOW } from "../lib/structured-data";
import { SITEMAP_STATIC_PATHS } from "../lib/sitemap";

(globalThis as { React?: typeof React }).React = React;

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const decode = (value: string) => value.replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const markupOf = (page: () => React.ReactNode) => renderToStaticMarkup(React.createElement(React.Fragment, null, page()));
const textOf = (markup: string) => decode(markup.replace(/<[^>]+>/g, "|")).split("|").map((part) => part.trim()).filter(Boolean);

const PAGE_FILES = ["app/(customer)/payment/success/page.tsx", "app/(customer)/payment/error/page.tsx"];
const SOURCE_FILES = [...PAGE_FILES, "components/payment-return-page.tsx", "lib/payment-return-pages.ts"];

test("texts: exactly the owner-approved strings", () => {
  assert.deepEqual(PAYMENT_RETURN_TEXT, {
    success: {
      title: "Bankdan qayıtdınız",
      body: "Ödənişin nəticəsi bankdan yoxlanılır. Sifarişlərim bölməsində sifarişin vəziyyətinə baxa bilərsiniz.",
    },
    error: {
      title: "Ödəniş tamamlanmadı",
      body: "Ödəniş alınmadı və ya yarımçıq qaldı. Sifarişlərim bölməsində sifarişin vəziyyətinə baxın, sualınız olarsa mağaza ilə əlaqə saxlayın.",
    },
    button: "Sifarişlərim",
  });
  assert.equal(PAYMENT_RETURN_ORDERS_HREF, "/orders");
});

test("pages render: one h1, the approved title, body and button only, one link to /orders, no other text", () => {
  for (const [page, text, kind] of [[PaymentSuccessPage, PAYMENT_RETURN_TEXT.success, "success"], [PaymentErrorPage, PAYMENT_RETURN_TEXT.error, "error"]] as const) {
    const markup = markupOf(page);
    assert.deepEqual(textOf(markup), [text.title, text.body, PAYMENT_RETURN_TEXT.button], kind);
    assert.equal(markup.match(/<h1\b/g)?.length, 1, kind);
    assert.ok(markup.includes(`>${text.title}</h1>`), kind);
    assert.deepEqual([...markup.matchAll(/href="([^"]*)"/g)].map((match) => match[1]), ["/orders"], kind);
    assert.ok(markup.includes(`data-payment-return="${kind}"`), kind);
    // No other visible-to-tools text: no aria-label, alt, title or placeholder attributes; the icon is aria-hidden.
    assert.doesNotMatch(markup, /\s(?:aria-label|alt|title|placeholder)=/, kind);
    assert.match(markup, /<span aria-hidden="true"[^>]*><svg/, kind);
    // Inside the site layout, which already has <main>; never a form, script or button that pays.
    assert.doesNotMatch(markup, /<main\b|<form\b|<script\b|<button\b/, kind);
  }
});

test("pages never claim a final result: no paid / success words, no amounts, no order numbers", () => {
  for (const text of [PAYMENT_RETURN_TEXT.success, PAYMENT_RETURN_TEXT.error]) {
    const all = `${text.title} ${text.body}`.toLocaleLowerCase("az");
    for (const word of ["ödənildi", "uğurla", "uğurlu", "təsdiqləndi", "ləğv edildi", "₼", "azn", "#"]) assert.equal(all.includes(word), false, word);
  }
});

test("metadata: tab title = page title (site template adds the site name), noindex nofollow, dynamic", () => {
  assert.deepEqual(successMetadata, { title: PAYMENT_RETURN_TEXT.success.title, robots: { index: false, follow: false } });
  assert.deepEqual(errorMetadata, { title: PAYMENT_RETURN_TEXT.error.title, robots: { index: false, follow: false } });
  assert.equal(successDynamic, "force-dynamic");
  assert.equal(errorDynamic, "force-dynamic");
});

test("no personal data: the pages read nothing from the request, the session or the database", () => {
  for (const file of SOURCE_FILES) {
    const source = read(file);
    assert.doesNotMatch(source, /prisma|currentUser|getSession|from "next\/headers"|cookies\(|headers\(\)|searchParams|params\b|use client|fetch\(/, file);
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]);
    for (const specifier of imports) assert.ok(["next", "lucide-react", "react", "@/components/payment-return-page", "@/components/ui/button", "@/lib/payment-return-pages"].includes(specifier), `${file}: ${specifier}`);
  }
  for (const file of PAGE_FILES) assert.match(read(file), /^export default function Payment(?:Success|Error)Page\(\) \{$/m, `${file}: no props`);
});

test("paths: exactly the two cabinet paths, exact match only", () => {
  assert.deepEqual([...PAYMENT_RETURN_PATHS], ["/payment/success", "/payment/error"]);
  for (const path of PAYMENT_RETURN_PATHS) assert.equal(isPaymentReturnPath(path), true, path);
  for (const path of ["/payment", "/payment/", "/payment/success/", "/payment/error/", "/payment/successx", "/payment/success/x", "/Payment/success", "/payments/success", "/api/payment/success", "/orders", "/api/payments/epoint/callback", ""]) {
    assert.equal(isPaymentReturnPath(path), false, path);
  }
  for (const path of PAGE_FILES) assert.ok(existsSync(join(root, path)), path);
  // No route.ts next to the pages (a page and a route handler cannot share a path; the POST is handled in middleware).
  for (const dir of ["success", "error"]) assert.equal(existsSync(join(root, "app/(customer)/payment", dir, "route.ts")), false, dir);
});

test("303 target: same path, never the query; production uses APP_BASE_URL (https) or the canonical site", () => {
  const prod = (appBaseUrl: string | undefined) => ({ production: true, appBaseUrl });
  assert.equal(paymentReturnRedirectUrl("/payment/success", "https://localhost:3000/payment/success?x=1", "localhost:3000", prod("https://shopbagati.com")).toString(), "https://shopbagati.com/payment/success");
  assert.equal(paymentReturnRedirectUrl("/payment/error", "https://localhost:3000/payment/error", "shopbagati.com", prod("https://shopbagati.com/")).toString(), "https://shopbagati.com/payment/error");
  for (const bad of [undefined, "", "not a url", "http://shopbagati.com", "http://localhost:3291"]) {
    assert.equal(paymentReturnRedirectUrl("/payment/error", "https://localhost:3000/payment/error", "evil.example", prod(bad)).toString(), "https://shopbagati.com/payment/error", String(bad));
  }
  // Production without an HTTPS base: a loopback Host (local production-mode check) stays local; any other Host does not.
  for (const host of ["localhost:3291", "127.0.0.1:3291", "[::1]:3291", "localhost"]) {
    assert.equal(paymentReturnRedirectUrl("/payment/success", "https://localhost:3000/payment/success", host, prod("http://localhost:3291")).toString(), `http://${host}/payment/success`, host);
  }
  for (const host of ["evil.example", "localhost.evil.example", "127.0.0.1.evil.example", "localhost:3291/x", "192.168.1.5:3000", null]) {
    assert.equal(paymentReturnRedirectUrl("/payment/success", "https://localhost:3000/payment/success", host, prod("http://localhost:3291")).toString(), "https://shopbagati.com/payment/success", String(host));
  }
  assert.equal(paymentReturnRedirectUrl("/payment/success", "https://localhost:3000/payment/success", "localhost:3291", prod("https://shopbagati.com")).toString(), "https://shopbagati.com/payment/success", "an HTTPS base always wins");
  const dev = { production: false, appBaseUrl: "https://shopbagati.com" };
  assert.equal(paymentReturnRedirectUrl("/payment/success", "http://localhost:3000/payment/success?order=1", "127.0.0.1:3271", dev).toString(), "http://127.0.0.1:3271/payment/success");
  assert.equal(paymentReturnRedirectUrl("/payment/success", "http://localhost:3000/payment/success", "bad host/x", dev).toString(), "http://localhost:3000/payment/success");
  const response = paymentReturnPostRedirect("/payment/error", "https://localhost:3000/payment/error", null, prod("https://shopbagati.com"));
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "https://shopbagati.com/payment/error");
  assert.equal(response.headers.get("cache-control"), PAYMENT_RETURN_CACHE_CONTROL);
  assert.equal(PAYMENT_RETURN_CACHE_CONTROL, "no-store");
});

async function withMaintenance(enabled: boolean, run: (middleware: (request: NextRequest) => Promise<Response>) => Promise<void>) {
  const { middleware } = await import("../middleware");
  resetMaintenanceStateCache();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    assert.match(String(input instanceof Request ? input.url : input), /\/api\/maintenance-state$/, "only the state endpoint is fetched");
    return Response.json({ enabled, message: "Texniki iş" });
  }) as typeof fetch;
  try { await run(middleware as (request: NextRequest) => Promise<Response>); }
  finally { globalThis.fetch = realFetch; resetMaintenanceStateCache(); }
}

/** A POST whose body records any read: Epoint's form fields must never be read or stored. */
function formPost(path: string, headers: Record<string, string>) {
  const state = { read: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) { state.read = true; controller.enqueue(new TextEncoder().encode("data=secret&signature=x&order_id=o1")); controller.close(); },
  }, { highWaterMark: 0 });
  const request = new NextRequest(`http://localhost:3000${path}`, {
    method: "POST", body, headers: { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded", ...headers }, duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1] & { duplex: "half" });
  return { request, state };
}

test("middleware GET: the page passes with noindex + no-store, for guests and signed-in visitors; no edge-cache header", async () => {
  await withMaintenance(false, async (middleware) => {
    for (const path of PAYMENT_RETURN_PATHS) {
      for (const cookie of [undefined, "bagati_session=abc"]) {
        const response = await middleware(new NextRequest(`http://localhost:3000${path}`, { headers: { host: "localhost:3000", ...(cookie ? { cookie } : {}) } }));
        assert.equal(response.status, 200, path);
        assert.equal(response.headers.get("x-middleware-next"), "1", `${path}: continues to the page`);
        assert.equal(response.headers.get("location"), null, path);
        assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow", path);
        assert.equal(response.headers.get("cache-control"), "no-store", path);
        assert.equal(response.headers.get("cloudflare-cdn-cache-control"), null, path);
      }
    }
  });
});

test("middleware POST: 303 to the same path (GET), query dropped, body never read, also cross-site and without Origin", async () => {
  await withMaintenance(false, async (middleware) => {
    for (const path of PAYMENT_RETURN_PATHS) {
      const variants: Record<string, string>[] = [{ origin: "https://epoint.az", "sec-fetch-site": "cross-site" }, { origin: "null" }, {}, { origin: "http://localhost:3000" }];
      for (const headers of variants) {
        const { request, state } = formPost(`${path}?order_id=o1&status=success`, headers);
        const response = await middleware(request);
        assert.equal(response.status, 303, `${path} ${JSON.stringify(headers)}`);
        assert.equal(response.headers.get("location"), `http://localhost:3000${path}`);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(response.headers.get("set-cookie"), null);
        assert.equal(state.read, false, "the body is never read");
        assert.equal(await response.text(), "");
      }
    }
    // Control: the probe does notice a read.
    const control = formPost("/payment/success", {});
    await control.request.text();
    assert.equal(control.state.read, true, "probe works");
    // Only these two paths: a near miss is not redirected (it falls through to the normal 404 handling).
    for (const path of ["/payment", "/payment/success/", "/payment/successx", "/payment/success/x", "/orders"]) {
      const { request } = formPost(path, { origin: "http://localhost:3000" });
      assert.notEqual((await middleware(request)).status, 303, path);
    }
    // The Epoint callback exemption is untouched: a POST without a browser origin still passes the middleware.
    const callback = formPost("/api/payments/epoint/callback", { origin: "https://evil.example" });
    const callbackResponse = await middleware(callback.request);
    assert.equal(callbackResponse.status, 200);
    assert.equal(callbackResponse.headers.get("x-middleware-next"), "1");
    // Other API POSTs from a foreign origin are still rejected by the CSRF check.
    assert.equal((await middleware(formPost("/api/cart", { origin: "https://evil.example" }).request)).status, 403);
  });
});

test("CSRF: no new exemption (the pages are not /api/); the callback exemption is unchanged", () => {
  for (const path of PAYMENT_RETURN_PATHS) assert.equal(isCsrfExemptApiPath(path), false, path);
  assert.equal(isCsrfExemptApiPath("/api/payments/epoint/callback"), true);
  assert.equal(isCsrfExemptApiPath("/api/payments/epoint/reconcile"), false);
  assert.equal(isCsrfExemptApiPath("/api/payments/epoint/initiate"), false);
  const csrf = read("lib/csrf.ts");
  assert.match(csrf, /const EPOINT_CALLBACK_PATH = "\/api\/payments\/epoint\/callback";/);
  assert.match(csrf, /const EXEMPT_API_PREFIXES = \["\/api\/security\/ingest\/", "\/api\/health"\];/);
  assert.doesNotMatch(csrf, /\/payment\//);
  // The middleware only applies CSRF to /api/*, and the POST redirect is the only payment-return branch before it.
  const middleware = read("middleware.ts");
  assert.match(middleware, /if \(pathname\.startsWith\("\/api\/"\) && !isCsrfExemptApiPath\(pathname\)\) \{/);
  assert.equal(middleware.match(/paymentReturnPostRedirect\(/g)?.length, 1);
  assert.match(middleware, /if \(request\.method === "POST" && isPaymentReturnPath\(pathname\)\) return paymentReturnPostRedirect\(pathname, request\.url, request\.headers\.get\("host"\)\);/);
  assert.ok(middleware.indexOf("maintenanceResponse(pathname") < middleware.indexOf("paymentReturnPostRedirect(pathname"), "maintenance is checked first");
  assert.ok(middleware.indexOf("paymentReturnPostRedirect(pathname") < middleware.indexOf("csrfRejection(request)"), "before the CSRF block");
});

test("maintenance: the pages follow the customer-page rule (503 designed page for GET and POST); payment endpoints unchanged", async () => {
  for (const path of PAYMENT_RETURN_PATHS) assert.equal(isMaintenanceExempt(path), false, path);
  for (const path of ["/api/payments/epoint/callback", "/api/payments/epoint/reconcile"]) assert.equal(isMaintenanceExempt(path), true, path);
  assert.equal(isMaintenanceExempt("/api/payments/epoint/initiate"), false);
  assert.doesNotMatch(read("lib/maintenance.ts").match(/const EXACT = new Set\(\[[\s\S]*?\]\);/)![0], /\/payment\//);
  await withMaintenance(true, async (middleware) => {
    for (const path of PAYMENT_RETURN_PATHS) {
      const get = await middleware(new NextRequest(`http://localhost:3000${path}`, { headers: { host: "localhost:3000" } }));
      assert.equal(get.status, 503, path);
      assert.ok((await get.text()).includes(MAINTENANCE_PAGE_TEXT.title), path);
      const { request, state } = formPost(path, { origin: "https://epoint.az" });
      const post = await middleware(request);
      assert.equal(post.status, 503, `${path} POST: the maintenance page, never 404/405/login`);
      assert.equal(post.headers.get("content-type"), "text/html; charset=utf-8");
      assert.equal(state.read, false);
    }
    const callback = await middleware(formPost("/api/payments/epoint/callback", {}).request);
    assert.notEqual(callback.status, 503, "the callback still settles while the shop is closed");
  });
});

test("registries: not in the sitemap, not edge-cached, not a robots.txt area; shared private lists unchanged", () => {
  for (const path of PAYMENT_RETURN_PATHS) {
    assert.equal(isEdgeCacheablePath(path), false, path);
    assert.equal((SITEMAP_STATIC_PATHS as readonly string[]).includes(path), false, path);
    assert.equal(ROBOTS_DISALLOW.some((prefix) => path.startsWith(prefix)), false, `${path}: crawlers may fetch it and see noindex`);
    assert.equal(isPrivateNoindexPath(path), false, `${path}: noindex comes from its own middleware branch`);
  }
});

test("scope: EPOINT-C1 commits change only the return-page files (no payment, checkout, order, delivery or DB file)", (t) => {
  let commits: string[];
  try {
    commits = execFileSync("git", ["log", "--format=%H", "--grep=^EPOINT-C1", "4130dc3..HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch {
    t.skip("no git history here");
    return;
  }
  if (commits.length === 0) { t.skip("EPOINT-C1 not committed yet"); return; }
  const allowed = new Set([
    "lib/payment-return-pages.ts", "components/payment-return-page.tsx", "app/(customer)/payment/success/page.tsx", "app/(customer)/payment/error/page.tsx",
    "middleware.ts", "scripts/epoint-c1.test.ts", "package.json",
    // Stale pin fix only: its middleware.ts check now diffs its own commit range instead of the working tree.
    "scripts/admin-power-1.test.ts",
  ]);
  const changed = new Set(commits.flatMap((sha) => execFileSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", sha], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean)));
  for (const file of changed) {
    assert.ok(allowed.has(file), `unexpected file ${file}`);
    assert.doesNotMatch(file, /^(?:lib\/payments\/|app\/api\/payments\/|lib\/epoint|app\/\(customer\)\/(?:orders|checkout)\/|app\/api\/(?:orders|checkout)|prisma\/|lib\/csrf|lib\/maintenance|lib\/delivery)/, file);
  }
});
