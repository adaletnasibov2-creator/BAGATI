/**
 * DESIGN-POLISH-4: cart, checkout, customer orders and the customer login pages. Look and motion only. These pins keep: a price is
 * never apart from its ₼, the summary is sticky only when all of it fits, no motion for people who asked for none, and nothing of
 * the customer login card reaches the seller and admin login. Real sizes were measured in a browser (the task's report).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { buyBoxFits } from "../components/product-variant-purchase";
import { summaryFits } from "../components/summary-column";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const css = read("app/globals.css");
const cart = read("components/cart-page-client.tsx");
const checkout = read("components/checkout-form.tsx");
const column = read("components/summary-column.tsx");
const bar = read("components/cart-checkout-bar.tsx");

test("cart: a price and its ₼ are one piece, the old price stays beside the new one, and so do all totals", () => {
  const line = /<p data-cart-unit-price=""[^\n]*/.exec(cart)![0];
  assert.match(line, /<span className="flex flex-wrap items-baseline gap-x-2"><b className=\{cx\("whitespace-nowrap font-semibold"/);
  assert.match(line, /<span className="whitespace-nowrap text-xs text-fg-muted line-through">\{money\(original\)\}<\/span>\}<\/span><\/p>/);
  assert.match(cart, /"flex justify-between gap-3 whitespace-nowrap font-semibold tabular-nums text-fg"[^\n]*<span>Mağaza cəmi:<\/span>/);
  for (const path of ["components/cart-page-client.tsx", "components/cart-summary.tsx"]) assert.match(read(path), /<dl className="[^"]*\[&_dd\]:whitespace-nowrap"/, path);
});

test("summary: sticky only when all of it fits under the folded header, by the rule of the product page's buy box", () => {
  for (const [height, screen] of [[582, 768], [672, 768], [673, 768], [1118, 1080], [400, 500]]) assert.equal(summaryFits(height, screen), buyBoxFits(height, screen), `${height} on ${screen}`);
  assert.equal(summaryFits(672, 768), true); assert.equal(summaryFits(673, 768), false, "64 + 16 + 673 + 16 > 768");
  assert.match(column, /data-summary-box=""/, "not sticky until it is measured");
  assert.match(column, /observer\.disconnect\(\); window\.removeEventListener\("resize", measure\);/);
  const laptop = css.slice(css.search(/@media \(min-width: 1024px\) \{(?:(?!\r?\n\})[\s\S])*\[data-summary-box="fits"\]/));
  assert.match(laptop, /\[data-summary-box="fits"\],\r?\n {2}\[data-buy-box="fits"\] \{\r?\n {4}position: sticky;\r?\n {4}top: 125px;/); // 109 + 16
  assert.match(laptop, /body:has\(\[data-fold="folded"\]\) \[data-summary-box="fits"\],\r?\n {2}body:has\(\[data-fold="folded"\]\) \[data-buy-box="fits"\] \{\r?\n {4}top: 80px;/); // 64 + 16
  assert.doesNotMatch(css, /data-summary-box="tall"/);
  for (const source of [cart, checkout]) { assert.equal(source.match(/<SummaryColumn /g)?.length, 1); assert.doesNotMatch(source, /lg:sticky/); }
});

test("cart below 1024 px: the checkout bar stands on the bottom nav, only for a cart that can be ordered, and only for the finger", () => {
  assert.match(cart, /\{canCheckout && <CartCheckoutBar total=\{money\(totalCents \/ 100\)\}\/>\}/);
  assert.match(bar, /fixed inset-x-0 bottom-\[calc\(62px\+env\(safe-area-inset-bottom\)\)\] z-30 [^"]*md:bottom-0 lg:hidden/);
  assert.match(bar, /<div aria-hidden="true" data-cart-bar=/); assert.match(bar, /<Link href="\/checkout" tabIndex=\{-1\}/);
  assert.doesNotMatch(bar, /fetch\(|onClick/, "a link and nothing else");
  assert.match(css, /html:has\(\[data-cart-bar\]\) \{\r?\n {4}scroll-padding-bottom:/, "a focused field is not behind the bar");
});

test("reduced motion: the summary and the bar come without movement", () => {
  const calm = css.slice(css.search(/@media \(prefers-reduced-motion: reduce\) \{\r?\n {2}html/));
  assert.match(calm, /\[data-summary-box="fits"\], \[data-buy-box="fits"\] \{ transition: none; \}/);
  assert.match(bar, /transition-\[opacity,transform,visibility\] [^"]*motion-reduce:transition-none/);
});

test("login card: the mark is on customer pages only, its look needs the public scope, and the shared classes are the seller's", () => {
  const card = /<section className="w-full max-w-(?:md|lg) (rounded-2xl border border-\[#D9E2DD\] bg-white p-5 sm:p-8)"/;
  for (const path of ["app/(customer)/login/page.tsx", "app/(customer)/register/page.tsx", "app/forgot-password/page.tsx", "app/reset-password/page.tsx"]) assert.match(read(path), /data-auth-card=""/, path);
  assert.equal(card.exec(read("app/(customer)/login/page.tsx"))?.[1], card.exec(read("app/vendor/login/page.tsx"))?.[1]);
  for (const path of ["app/vendor/login/page.tsx", "app/admin/login/page.tsx", "components/vendor-login-form.tsx", "components/admin-login-form.tsx", "components/google-oauth-button.tsx"]) assert.doesNotMatch(read(path), /data-auth-card|bagati-public/, path);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).filter((line) => line.includes("data-auth-card"));
  assert.ok(rules.length >= 5);
  for (const rule of rules) assert.match(rule, /^\s*(?:\.bagati-public \[data-auth-card\]|body:has\(\[data-auth-card\] input:focus\) \[data-mobile-bottom-nav\])/);
});
