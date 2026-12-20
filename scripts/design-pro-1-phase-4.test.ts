/**
 * DESIGN-PRO-1 phase 4 (owner, 2026-12-20): the remaining customer pages, LOOK ONLY. This guard fails when the task touches a file
 * outside the short lists below, or when anything but class names changed in them. So no query, link, form field, request, visible
 * text, SEO or sign-in code can have changed. Sizes and positions are measured in a browser (release-output/design-pro-1-phase-4).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const BASE = "705d1cd", BRANCH = "design-pro-1-phase-4";
const C = "app/(customer)/", LIST = `${C}products/(list)/page.tsx`, LOADING = `${C}products/(list)/loading.tsx`, CATEGORIES = `${C}categories/page.tsx`;
/** Stores, products, categories, deals, new products. */
const SHOP = [LIST, CATEGORIES, `${C}deals/page.tsx`, `${C}new-products/page.tsx`, `${C}stores/page.tsx`, `${C}stores/[storeId]/page.tsx`, ...["category-breadcrumbs", "category-empty-state", "category-filter-tree", "store-card", "store-filter-select", "storefront-branding", "storefront-contact", "storefront-policies", "storefront-trust"].map((name) => `components/${name}.tsx`)];
/** The nine pages that copy the login card (owner's list). /admin/login has its own card and is not here. */
const FRAME_PAGES = [`${C}login/page.tsx`, `${C}register/page.tsx`, `${C}verify-email/page.tsx`, "app/forgot-password/page.tsx", "app/reset-password/page.tsx", "app/auth/google/link/page.tsx", "app/vendor/login/page.tsx", "app/vendor/verify-email/page.tsx", "app/vendor/notification-email/verify/page.tsx"];
const CLASS_ONLY = [...SHOP, ...FRAME_PAGES, "components/auth-tabs.tsx", "components/customer-footer.tsx"];
/** Tests that described the old look. */
const TESTS = ["delivery-location-routes", "design-polish-2", "design-pro-1-fix-1", "design-pro-1-phase-4", "design-t10", "design-t7", "design-t9", "maintenance-page", "product-card-sizing", "sec-fix-2", "store-banner-fit-1", "store-front-1", "store-hours"].map((name) => `scripts/${name}.test.ts`);

const git = (...args: string[]) => execFileSync("git", ["-c", "core.quotepath=off", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 32 * 1024 * 1024 }).replace(/\r\n/g, "\n");
const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
const onBranch = () => git("rev-parse", "--abbrev-ref", "HEAD").trim() === BRANCH;
/** The commits of this task (newest first); on its own branch, or before the first one, the working tree is compared. */
const COMMITS = lines(git("log", "--format=%H", "--grep=^DESIGN-PRO-1 phase 4", `${BASE}..HEAD`));
const LIVE = !COMMITS.length || onBranch();
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const before = (path: string) => git("show", `${BASE}:${path}`), after = (path: string) => (LIVE ? read(path) : git("show", `${COMMITS[0]}:${path}`));

/** The source without comments and class names: what is left is behaviour, data, fields, links and visible text. */
function withoutLook(source: string): string {
  let out = "", at = 0;
  const text = source.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/[^\n]*\n/gm, "").replace(/^\/\/ DESIGN-PRO-1[^\n]*\n/gm, "");
  for (const match of text.matchAll(/\sclassName\s*=\s*/g)) {
    if (match.index < at) continue;
    let end = match.index + match[0].length;
    if (text[end] === '"') end = text.indexOf('"', end + 1) + 1;
    else { let depth = 0; do { if (text[end] === "{") depth += 1; if (text[end] === "}") depth -= 1; end += 1; } while (depth > 0); }
    out += text.slice(at, match.index); at = end;
  }
  return (out + text.slice(at)).replace(/\s+/g, " ").replace(/> </g, "><");
}
/** Constants that hold class names and nothing else; each is listed by name, so a new one needs a look here. */
const CLASS_CONSTANTS: Record<string, RegExp[]> = {
  [LIST]: [/\nconst OPENER = "[^"\n]*";/, /\nconst FEW = "[^"\n]*";/],
  [CATEGORIES]: [/\nconst RINGS = \[(?:"ring-tile-\d"(?:, )?){8}\];/],
  "components/category-filter-tree.tsx": [/\n {2}const link = "[^"\n]*";/],
  "components/storefront-branding.tsx": [/\nconst iconButton = "[^"\n]*";/, /\n {2}const messageButtonClass = `[^`\n]*`;/],
  "components/storefront-trust.tsx": [/\nconst card = "[^"\n]*";/, /\nconst icon = "[^"\n]*";/],
};
const plain = (path: string, source: string) => withoutLook((CLASS_CONSTANTS[path] ?? []).reduce((text, constant) => text.replace(constant, ""), source));

test("guard: only the allowed display files are changed; no sign-in, data, money, order, API or database file", () => {
  const changed = new Set(COMMITS.flatMap((commit) => lines(git("show", "--format=", "--name-only", commit))));
  if (LIVE) for (const path of [...lines(git("diff", "--name-only", BASE)), ...lines(git("ls-files", "--others", "--exclude-standard")).filter((path) => !/^(release-output|docs)\//.test(path))]) changed.add(path);
  assert.ok(changed.size > 0);
  assert.deepEqual([...changed].filter((path) => ![...CLASS_ONLY, LOADING, ...TESTS].includes(path)), [], "a file outside the allowed list was changed");
  for (const path of changed) assert.doesNotMatch(path, /^(lib|prisma|app\/api|app\/admin|public)\/|^package|^\.env|-form\.tsx|google-oauth|cart|checkout|payment|epoint|order/i, path);
  assert.deepEqual([...changed].filter((path) => path.startsWith("app/vendor/")).filter((path) => !FRAME_PAGES.includes(path)), [], "only the three seller pages with the login card");
});

test("guard: every changed page and component differs from main in class names only", () => {
  for (const path of CLASS_ONLY) {
    if (path === CATEGORIES) continue;
    assert.equal(plain(path, after(path)), plain(path, before(path)), path);
  }
});

test("guard: /categories also moves one whole block up: the chosen category's products stand above the list of categories", () => {
  const old = plain(CATEGORIES, before(CATEGORIES)), start = old.indexOf("{categories.length ? <div>"), chosen = old.indexOf("{selected && products && <section>"), end = old.indexOf("</main>");
  assert.ok(start > 0 && start < chosen && chosen < end);
  const [grid, products] = [old.slice(start, chosen), old.slice(chosen, end)];
  assert.equal(plain(CATEGORIES, after(CATEGORIES)).replace(/\s/g, ""), (old.slice(0, start) + products + grid + old.slice(end)).replace(/\s/g, ""));
});

test("guard: the class remover really sees other changes (a link, a field name, a text, a condition, a query)", () => {
  const source = after(LIST);
  for (const [from, to] of [['action="/products"', 'action="/product"'], ['name="minPrice"', 'name="min"'], ["Axtar və filtrlə", "Axtar"], ["products.items.length ?", "products.items.length > 1 ?"], ["limit: 48, paginate", "limit: 24, paginate"]]) {
    assert.ok(source.includes(from), from);
    assert.notEqual(plain(LIST, source.replace(from, to)), plain(LIST, before(LIST)), from);
  }
});

test("look: the nine login cards are the same: thin line, smaller corners, no shadow, no gold line", () => {
  // In the commit that does not have part 2 yet, the pages are still the old ones.
  if (after(FRAME_PAGES[0]) === before(FRAME_PAGES[0])) return;
  for (const path of FRAME_PAGES) {
    const page = after(path);
    assert.match(page, /<section className="w-full max-w-(md|lg) rounded-2xl border border-\[#D9E2DD\] bg-white p-5 sm:p-8">/, path);
    assert.doesNotMatch(page, /rounded-\[28px\]|shadow-|#C49A50/, path);
  }
  assert.equal(git("diff", BASE, ...(LIVE ? [] : [COMMITS[0]]), "--", "app/admin"), "", "/admin/login and every admin page stay");
});

test("look: one title style, and red only for a discount", () => {
  const title = "text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]";
  for (const path of [LIST, CATEGORIES, `${C}deals/page.tsx`, `${C}new-products/page.tsx`, `${C}stores/page.tsx`, "components/storefront-branding.tsx"]) assert.ok(/<h1 className="([^"]*)"/.exec(after(path))?.[1].includes(title), path);
  const red = SHOP.flatMap((path) => after(path).match(/[\w-]*-sale\b/g) ?? []);
  assert.deepEqual(red, ["bg-sale"], "the discount of a campaign on /deals");
});

test("look: a long search word, store name or text cannot widen the page; a banner keeps the crop tool's shape", () => {
  for (const path of [LIST, "components/store-card.tsx", "components/storefront-branding.tsx", "components/storefront-contact.tsx"]) assert.match(after(path), /\[overflow-wrap:anywhere\]/, path);
  assert.match(after("components/storefront-branding.tsx"), /store\.bannerUrl \? "aspect-\[3\/1\] sm:aspect-\[4\/1\]"/);
  assert.match(after("components/store-card.tsx"), /object-contain/, "a seller's logo is never cut");
});
