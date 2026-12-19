import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the public city API returns only active cities with the fields the UI needs", () => {
  const api = read("app/api/cities/route.ts");
  assert.match(api, /where: \{ isActive: true \}/);
  assert.match(api, /select: \{ id: true, name: true, slug: true \}/);
});

// REGION-ALL-PRODUCTS-1 (owner decision 2026-12-19): the old rule "no city chosen = Qazax" is gone for good. The new
// behaviour is proven in scripts/region-all-products-1.test.ts.
test("there is no default city any more", () => {
  assert.equal(existsSync(new URL("../lib/city-resolution.ts", import.meta.url)), false);
  for (const path of ["app/(customer)/(home)/page.tsx", "components/city-selector.tsx", "lib/home-page-data.ts", "lib/store-city-choice.ts"]) {
    assert.doesNotMatch(read(path), /resolveActiveCity|DEFAULT_CITY|"qazax"/, path);
  }
});

test("the city selector is visible in the mobile header, not only inside the menu", () => {
  const header = read("components/header.tsx");
  const mobileRow = header.slice(header.indexOf('pb-2.5 md:hidden'));
  assert.match(mobileRow, /<CitySelector cities=\{cities\} compact \/>/);
});
