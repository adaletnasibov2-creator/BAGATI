/**
 * VARIANT-CHECK-1 B4 (write side) and B5: the JSON variant import trims option names and values, and refuses a product
 * whose variants have different option names (owner-approved text V1). All three import paths (admin import, seller
 * import job, seller section import) use lib/product-import.ts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkImportRows, parseImportVariants, VARIANT_SAME_OPTION_KEYS_ERROR } from "../lib/product-import";

const check = (variants: unknown[]) => checkImportRows({
  rows: [{ name: "Köynək", price: "30", category: "Geyim", variants: JSON.stringify(variants) }],
  mapping: { name: "name", price: "price", category: "category", variants: "variants" },
  mode: "create",
  categories: [{ id: "c1", name: "Geyim", slug: "geyim", parentId: null }],
  brands: [],
  existing: [],
})[0];

test("V1 is the approved text", () => {
  assert.equal(VARIANT_SAME_OPTION_KEYS_ERROR, "Bütün variantlarda eyni parametrlər olmalıdır.");
});

test("B4: option names and text values are trimmed; numbers are kept; a name merged by trimming is still refused", () => {
  const { variants, error } = parseImportVariants(JSON.stringify([{ name: "M", options: { " Ölçü ": " M ", "Say": 2 } }]));
  assert.equal(error, null);
  assert.deepEqual(variants[0].options, { "Ölçü": "M", "Say": 2 });
  const row = check([{ name: "A", options: { "Rəng": "Qırmızı", "Rəng ": "Mavi" } }]);
  assert.equal(row.status, "INVALID");
  assert.ok(row.errors.includes("Eyni variant kombinasiyası təkrarlanıb"), row.errors.join(" | "));
});

test("B5: different option names in one product are refused with V1; the same names in any order are fine", () => {
  const mixed = check([{ name: "Mavi", options: { "Rəng": "Mavi" } }, { name: "Qırmızı S", options: { "Rəng": "Qırmızı", "Ölçü": "S" } }]);
  assert.equal(mixed.status, "INVALID");
  assert.ok(mixed.errors.includes(VARIANT_SAME_OPTION_KEYS_ERROR), mixed.errors.join(" | "));
  const same = check([{ name: "Q S", options: { "Rəng": "Qırmızı", "Ölçü": "S" } }, { name: "M M", options: { "Ölçü": "M", "Rəng ": "Mavi" } }]);
  assert.ok(!same.errors.includes(VARIANT_SAME_OPTION_KEYS_ERROR), same.errors.join(" | "));
  assert.notEqual(same.status, "INVALID", same.errors.join(" | "));
  // A single variant, or none, is never refused by this rule.
  assert.ok(!check([{ name: "Tək", options: { "Ölçü": "Standart" } }]).errors.includes(VARIANT_SAME_OPTION_KEYS_ERROR));
});

test("all three import paths use the shared checker", () => {
  for (const path of ["app/api/admin/stores/[storeId]/imports/route.ts", "app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts", "app/api/vendor/[storeId]/[section]/route.ts"]) {
    assert.match(readFileSync(resolve(process.cwd(), path), "utf8"), /checkImportRows\(/, path);
  }
});
