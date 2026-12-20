/**
 * PRODUCTS-LINKS-1 (2026-12-20): a click on a category, on the next page or on the × on /products often did nothing, because React
 * dropped the signal that the new page was ready. components/navigation-wake.tsx lets React look again until the page has changed.
 * The machine behind it runs here with simulated time; the clicks themselves are measured in a browser (release-output/products-links-1).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { createNavigationWaker, WAKE_MAX_LOOKS, WAKE_STEP_MS } from "../components/navigation-wake";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const PAGE = "app/(customer)/products/(list)/page.tsx", ORIGIN = "https://shop.test";

class FakeElement { constructor(readonly href: string | null) {} closest() { return this.href === null ? null : new URL(this.href, ORIGIN); } }
/** The page at `search`, the machine on it and the number of looks so far. */
function setUp(t: TestContext, search: string) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const place = { origin: ORIGIN, pathname: "/products", search };
  for (const [name, value] of Object.entries({ location: place, Element: FakeElement })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => { if (old) Object.defineProperty(globalThis, name, old); else Reflect.deleteProperty(globalThis, name); });
  }
  let looks = 0;
  const waker = createNavigationWaker(() => { looks += 1; });
  const click = (href: string | null, defaultPrevented = true) => waker.onClick({ target: new FakeElement(href), defaultPrevented } as unknown as MouseEvent);
  // In small steps, like the real clock (every look plans the next one).
  const pass = (ms: number) => { const start = looks; for (let i = 0; i < ms; i += 20) t.mock.timers.tick(20); return looks - start; };
  return { waker, click, pass, place };
}

test("a click on a category: React looks again soon and keeps looking until the page has changed, then it rests", (t) => {
  const { waker, click, pass } = setUp(t, "");
  assert.equal(pass(1_000), 0, "nothing happens without a click");
  click("/products?category=geyim");
  assert.ok(pass(200) >= 2, "the first looks come within 200 ms");
  assert.ok(pass(5_000) >= 50, "a slow answer: it goes on");
  waker.arrived();
  assert.equal(pass(60_000), 0, "it stops in the moment the new page is drawn, not one look later");
});

test("next page and × work the same; a second click while the first is on its way starts the wait again, without a second clock", (t) => {
  const { waker, click, pass } = setUp(t, "?category=geyim");
  click("/products?category=geyim&cursor=abc");
  const one = pass(800);
  click("/products");
  const two = pass(800);
  assert.ok(Math.abs(one - two) <= 1, "still one clock");
  waker.arrived();
  assert.equal(pass(5_000), 0);
});

test("back and forward: the address is already new, so it looks until the old products are gone", (t) => {
  const { waker, pass, place } = setUp(t, "?category=elektronika");
  place.search = "?category=geyim";
  waker.onPopState();
  assert.ok(pass(400) >= 4);
  waker.arrived();
  assert.equal(pass(5_000), 0);
  waker.onPopState();
  assert.equal(pass(1_000), 0, "the page already shows this address");
});

test("THE LIMIT: an answer that never comes costs at most 250 looks in 20 seconds, then it rests for good", (t) => {
  assert.deepEqual([WAKE_MAX_LOOKS, WAKE_STEP_MS], [250, 80], "the fixed maximum: do not raise or remove it");
  const { waker, click, pass } = setUp(t, "");
  click("/products?category=usaq");
  assert.equal(pass(25_000), WAKE_MAX_LOOKS, "exactly the maximum");
  assert.equal(pass(600_000), 0, "never again by itself");
  // Back and forward have the same limit.
  (globalThis as unknown as { location: { search: string } }).location.search = "?q=x";
  waker.onPopState();
  assert.equal(pass(600_000), WAKE_MAX_LOOKS);
});

test("it stays asleep for everything else", (t) => {
  const { waker, click, pass } = setUp(t, "?category=geyim");
  click("/products?category=geyim"); click("/products/abc"); click("/stores?category=x"); click("https://other.test/products?x=1"); click(null);
  click("/products?sort=name", false); // the browser loads this page itself (the filter chips)
  assert.equal(pass(2_000), 0);
  click("/products?category=usaq"); waker.stop();
  assert.equal(pass(1_000), 0, "gone with the page");
});

test("the product list has it exactly once, its looks are transitions, and it draws nothing", () => {
  const page = read(PAGE), source = read("components/navigation-wake.tsx");
  assert.equal(page.match(/<NavigationWake /g)?.length, 1);
  assert.match(page, /return <div className="container [^"]*">\n\s*<NavigationWake page=\{JSON\.stringify\(params\)\}\/>/, "the query this page was made for: it changes together with the products");
  assert.match(source, /startTransition\(\(\) => update\(/, "a plain update would interrupt React's work on the new page");
  assert.match(source, /if \(left <= 0\) return;\n\s*left -= 1;/, "every look counts against the maximum");
  assert.match(source, /useEffect\(\(\) => waker\.current\?\.arrived\(\), \[page\]\);/);
  assert.match(source, /return null;\n\}\n$/);
  assert.doesNotMatch(source, /preventDefault\(|router\.|fetch\(|history\.|location\.(href|assign|replace)/, "links, addresses and requests are not touched");
});

test("every page with a loading screen of its own is known: such a page needs this when its links stay on it", () => {
  // The home page has no link that only changes its query.
  assert.ok(existsSync("app/(customer)/(home)/loading.tsx") && existsSync("app/(customer)/products/(list)/loading.tsx"));
  for (const path of ["app/(customer)/stores", "app/(customer)/stores/[storeId]", "app/(customer)/categories", "app/(customer)/deals"]) assert.equal(existsSync(`${path}/loading.tsx`), false, path);
});
