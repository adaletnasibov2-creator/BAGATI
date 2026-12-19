/**
 * DESIGN-POLISH-2: two-colour header icons with visible labels (owner's variant 2), same icon family on the card heart,
 * the bottom-bar cart and the card button; small gold accents. Unit checks only (the live check is in the report).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BagIcon, HeartIcon, UserIcon } from "../components/header-icons";
import { headerActionCircle, headerActionItem, headerActionLabel, headerBadgeClass } from "../components/header-actions";
import { headerBadgeText } from "../lib/cart-events";
import { isAllowedAdminChange } from "./admin-power-1-scope";

// tsx compiles the components' JSX with the classic runtime, which needs a global React (as in admin-ui-kit.test.ts).
(globalThis as { React?: typeof React }).React = React;

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const BASE = "3a00ab8";
// ABOUT-OWNER-INFO-2: the legal-page check compares this task's own commit (TASK) with BASE, not the working tree, so
// later owner-approved legal changes (2026-11-26: operator sentence moved, new date) do not break it.
const TASK = "9c2a7c1";
const atTask = (path: string) => execFileSync("git", ["show", `${TASK}:${path}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n/g, "\n");

function baseFile(path: string) {
  try { return execFileSync("git", ["show", `${BASE}:${path}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n/g, "\n"); } catch { return ""; }
}

test("the three approved labels are the visible text of the header items", () => {
  const actions = read("components/header-actions.tsx"), account = read("components/customer-account-menu.tsx");
  assert.match(actions, /<ActionLink href="\/favorites" label="Sevimlilərim" /);
  assert.match(actions, /<ActionLink href="\/cart" label="Səbətim" /);
  assert.match(actions, /<span data-header-label="" className=\{headerActionLabel\}>\{label\}<\/span>/);
  assert.match(account, /<span data-header-label="" className=\{headerActionLabel\}>Hesabım<\/span><\/summary>/);
  assert.match(account, /<span data-header-label="" className=\{headerActionLabel\}>Giriş<\/span><\/Link>/, "guest keeps the existing word");
  assert.match(account, />Qeydiyyat<\/Link>/, "guest keeps Qeydiyyat");
});

test("no aria-label that contradicts the visible label (WCAG 2.5.3)", () => {
  const actions = read("components/header-actions.tsx"), account = read("components/customer-account-menu.tsx");
  assert.doesNotMatch(actions, /aria-label=/, "favourites and cart are named by their visible label");
  assert.doesNotMatch(actions, /"Sevimlilər"|"Səbət"/, "the old names are gone");
  assert.doesNotMatch(account, /<Link href="\/login" aria-label=/, "guest Giriş is named by its label");
  // The account summary keeps the name and role for screen readers, but the name STARTS with the visible label.
  assert.match(account, /<summary aria-label=\{`Hesabım, \$\{user\.displayName\}, \$\{roleLabel\}`\}/);
});

test("labels: visible from 768 px (13 px, weight 500, #173a3a, one line), sr-only below", () => {
  assert.match(headerActionLabel, /^sr-only md:not-sr-only md:whitespace-nowrap md:text-\[13px\] md:font-medium md:leading-4 md:text-fg /);
  assert.match(headerActionLabel, /md:group-hover\/action:text-primary/);
  assert.match(headerActionItem, /min-h-11 min-w-11 .*flex-col .*gap-1 /, "icon above label, 4 px gap, 44 px target");
  assert.match(headerActionItem, /focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus/);
  assert.match(headerActionCircle, /h-11 w-11 .*md:h-12 md:w-12/, "44 px circle on phones, 48 px from 768 px");
  assert.match(headerActionCircle, /bg-brand-100 group-hover\/action:bg-brand-200/);
  assert.match(headerActionCircle, /motion-safe:group-active\/action:scale-95/, "pressed state, no motion when reduced");
});

// HOME-POLISH-1: the 2 px white edge is a ring around an 18 px badge (a border left only 16 px for the number).
test("badge: real numbers only, hidden at 0, 99+ cap, aria-hidden, 18 px, 12 px weight 600, 2 px white ring", () => {
  assert.equal(headerBadgeText(0), null); assert.equal(headerBadgeText(null), null); assert.equal(headerBadgeText(3), "3"); assert.equal(headerBadgeText(120), "99+");
  const actions = read("components/header-actions.tsx");
  assert.match(actions, /const text = headerBadgeText\(count\);\n  if \(!text\) return null;/);
  assert.match(actions, /<span aria-hidden="true" data-header-count="" className=\{cx\(headerBadgeClass, "bg-primary"\)\}>/);
  assert.match(headerBadgeClass, /^pointer-events-none absolute -right-0\.5 -top-0\.5 grid h-\[18px\] min-w-\[18px\] place-items-center rounded-full px-1 text-\[12px\] font-semibold leading-none tabular-nums text-white ring-2 ring-white$/);
  assert.match(read("components/customer-account-menu.tsx"), /className=\{cx\(headerBadgeClass, "bg-gold-700"\)\} aria-label=\{`\$\{messagesUnread\} oxunmamış söhbət`\}/, "unread messages: same shape, own colour");
  assert.match(actions, /icon=\{<HeartIcon size=\{24\} filled=\{\(count \?\? 0\) > 0\} \/>\}/, "filled heart only with saved favourites");
});

// HOME-POLISH-1 (owner brief 2026-12-12: "one consistent icon set, lucide"): the hand-drawn set became lucide's.
test("icons: lucide heart, bag and user in the control's own colour, aria-hidden, 24 px; gold only for the saved heart", () => {
  const heart = renderToStaticMarkup(h(HeartIcon, {})), bag = renderToStaticMarkup(h(BagIcon, {})), user = renderToStaticMarkup(h(UserIcon, {}));
  for (const [svg, name] of [[heart, "heart"], [bag, "shopping-bag"], [user, "user-round"]]) {
    assert.match(svg, /^<svg [^>]*width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"/);
    assert.match(svg, new RegExp(`class="lucide lucide-${name}`)); assert.match(svg, /^<svg [^>]*aria-hidden="true"/);
    assert.doesNotMatch(svg, /#[0-9a-f]{3,6}/i, "colours come from tokens");
  }
  assert.doesNotMatch(heart, /fill-gold-400|data-filled/);
  assert.match(renderToStaticMarkup(h(HeartIcon, { filled: true })), /class="[^"]*fill-gold-400[^"]*"[^>]*data-filled=""/);
  assert.match(headerActionCircle, / text-primary bg-brand-100 /, "teal line icons");
  // Brand tokens unchanged.
  const css = read("app/globals.css");
  assert.match(css, /--bagati-cream: #f3e9d5;/); assert.match(css, /--bagati-gold-100: var\(--bagati-cream\);/);
  assert.match(css, /--bagati-primary: #174746;/); assert.match(css, /--bagati-gold: #c79a52;/); assert.match(css, /--bagati-gold-400: var\(--bagati-gold\);/);
});

test("same icon family: card heart 20 px with the filled state, bottom-bar cart, card button bag 16 px", () => {
  const toggle = read("components/favorite-toggle.tsx");
  assert.match(toggle, /<HeartIcon size=\{20\} filled=\{saved\} \/>/);
  // The saved state is not colour of the heart alone: the button is also cream with a gold border.
  assert.match(toggle, /aria-pressed:border-gold-600 aria-pressed:bg-gold-100/);
  assert.match(read("components/mobile-bottom-nav.tsx"), /href: "\/cart", label: "Səbət", Icon: ShoppingBag/);
  assert.match(read("components/quick-add-to-cart.tsx"), /<BagIcon size=\{16\} className="shrink-0" \/>/);
});

test("gold accents: home heading underline 40x3; category tiles and store cards get a 2 px gold line on hover (CSS only)", () => {
  assert.match(read("components/home/section-heading.tsx"), /<span aria-hidden="true" data-heading-accent="" className="mt-2 block h-\[3px\] w-10 rounded-full bg-gold-400" \/>/);
  for (const path of ["app/(customer)/(home)/page.tsx", "components/home/store-strip.tsx", "components/store-card.tsx"]) {
    assert.match(read(path), /after:bottom-0 after:h-0\.5 after:rounded-full after:bg-gold-400 after:opacity-0 .*hover:after:opacity-100 motion-reduce:after:transition-none/, path);
  }
});

const AZ = /[əğıöşüçƏĞİÖŞÜÇ]/;
test("texts: only the three approved labels are new; legal pages, admin and seller files unchanged", () => {
  const changed = ["components/header-actions.tsx", "components/header-icons.tsx", "components/customer-account-menu.tsx", "components/header.tsx", "components/favorite-toggle.tsx", "components/mobile-bottom-nav.tsx", "components/quick-add-to-cart.tsx", "components/home/section-heading.tsx", "components/home/store-strip.tsx", "components/store-card.tsx", "app/(customer)/(home)/page.tsx"];
  const fragments = (source: string) => new Set(source.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(line)).join("\n").split(/["'`<>{}]|\$\{/).map((part) => part.trim()).filter((part) => AZ.test(part)));
  const before = new Set(changed.flatMap((path) => [...fragments(baseFile(path))]));
  const added = new Set(changed.flatMap((path) => [...fragments(read(path))].filter((fragment) => !before.has(fragment))));
  // + REGION-ALL-PRODUCTS-1 (owner-approved 2026-12-19): "Bütün mağazalar" above the home stores (was "Şəhərinə uyğun").
  assert.deepEqual([...added].sort(), ["Hesabım", "Hesabım,", "Sevimlilərim", "Səbətim", "Bütün mağazalar"].sort());
  for (const path of ["app/(customer)/terms/page.tsx", "app/(customer)/privacy/page.tsx", "app/(customer)/seller-terms/page.tsx"]) assert.equal(atTask(path), baseFile(path), path);
  // Seller files changed later on purpose by SELLER-ORDERS-DESIGN-1 (its own test pins them) and PRICE-SYMBOL-1 (dashboard
  // money "… ₼", scripts/price-symbol-1.test.ts); admin stays untouched.
  // + SELLER-PANEL-3 (the add-product page reads ?copy= for "Surətini yarat"; pinned by scripts/seller-panel-3.test.ts).
  const laterSellerChanges = new Set(["app/vendor/[storeId]/layout.tsx", "app/vendor/[storeId]/orders/[storeOrderId]/page.tsx", "app/vendor/[storeId]/page.tsx", "app/vendor/[storeId]/products/new/page.tsx"]);
  const diff = /* ADMIN-PRODUCTS-3: re-pinned to this task's own commit (BASE..TASK) instead of the working tree */ execFileSync("git", ["diff", "--name-only", BASE, TASK, "--", "app/admin", "app/vendor", "components/admin-ui"], { cwd: root, encoding: "utf8" }).trim().split(/\r?\n/).filter((path) => path && !laterSellerChanges.has(path) && !isAllowedAdminChange(path)).join("\n");
  // + ADMIN-DESIGN-1 / ADMIN-POWER-1 (owner-approved admin work; scripts/admin-design-1.test.ts and admin-power-1.test.ts pin the files).
  assert.equal(diff, "", "admin and seller files untouched");
});
