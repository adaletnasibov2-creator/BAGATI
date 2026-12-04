/**
 * SIZE-1 S5: badge Z6 on LIVE products in a size category without a size (seller list, seller editor, admin product
 * page). Badge only: nothing hidden, nothing blocked, drafts and archived products never get it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { liveProductMissingSize, SIZE_1_TEXT } from "../lib/size-requirement";

const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");
const sized = { requiresSize: true, parent: null };
const plain = { requiresSize: false, parent: { requiresSize: false } };
const colourOnly = [{ name: "Qara", options: { Rəng: "Qara" }, isActive: true }];
const withSize = [{ name: "Qara / M", options: { Rəng: "Qara", Ölçü: "M" }, isActive: true }];

test("SIZE-1 S5: Z6 is exactly the approved text", () => {
  assert.equal(SIZE_1_TEXT.badge, "Ölçü göstərilməyib");
});

test("SIZE-1 S5: only an ACTIVE product in a size category without a size gets the badge", () => {
  assert.equal(liveProductMissingSize({ status: "ACTIVE", category: sized, variants: [] }), true);
  assert.equal(liveProductMissingSize({ status: "ACTIVE", category: sized, variants: colourOnly }), true);
  assert.equal(liveProductMissingSize({ status: "ACTIVE", category: { requiresSize: false, parent: { requiresSize: true } }, variants: [] }), true, "inherited");
  assert.equal(liveProductMissingSize({ status: "ACTIVE", category: sized, variants: withSize }), false);
  assert.equal(liveProductMissingSize({ status: "ACTIVE", category: sized, variants: [{ name: "Tək ölçü", options: { Ölçü: "Tək ölçü" }, isActive: true }] }), false);
  for (const status of ["DRAFT", "ARCHIVED"]) assert.equal(liveProductMissingSize({ status, category: sized, variants: [] }), false, status);
  assert.equal(liveProductMissingSize({ status: "ACTIVE", category: plain, variants: [] }), false, "no tick: as before");
  assert.equal(liveProductMissingSize({ status: "ACTIVE", category: null, variants: [] }), false);
});

test("SIZE-1 S5: seller list API adds sizeMissing from the category tick (both list queries)", () => {
  const route = read("app/api/vendor/[storeId]/products/route.ts");
  assert.equal(route.match(/category: \{ select: \{ id: true, name: true, \.\.\.sizeCategorySelect \} \},/g)?.length, 2);
  assert.match(route, /sizeMissing: liveProductMissingSize\(product\) \};/);
  assert.match(read("components/vendor-section.tsx"), /\{p\.sizeMissing&&<Badge tone="gold" data-size-missing="">\{SIZE_1_TEXT\.badge\}<\/Badge>\}/);
});

test("SIZE-1 S5: seller editor badge from the SAVED product (seller mode); admin page shows it in its header", () => {
  const editor = read("components/vendor-product-editor.tsx");
  assert.match(editor, /const sizeMissing = !admin && liveProductMissingSize\(\{ status: product\.status, category: \{ requiresSize: categoryIdRequiresSize\(data\.categories, product\.category\?\.id \?\? null\) \}, variants: product\.variants \|\| \[\] \}\);/);
  assert.match(editor, /\{sizeMissing&&<Badge tone="gold" size="md" data-size-missing="">\{SIZE_1_TEXT\.badge\}<\/Badge>\}/);
  const detail = read("app/admin/_sections/product-detail.tsx");
  assert.match(detail, /category:\{include:\{parent:\{select:\{requiresSize:true\}\}\}\}/);
  assert.match(detail, /\{liveProductMissingSize\(product\)&&<Badge tone="gold" data-size-missing="">\{SIZE_1_TEXT\.badge\}<\/Badge>\}/);
  // Badge only: the editor and the admin page get no new disabled state or hidden block for it.
  assert.ok(!/sizeMissing\s*\?/.test(editor) && !/disabled=\{[^}]*sizeMissing/.test(editor));
});
