/**
 * SELLER-VARIANTS-3 commit 2: the admin product edit form uses the seller's colour x size editor (admin photo route) and
 * sends its hidden variants payload; no new visible text.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { changedFiles, git, showAt, visibleStrings } from "./admin-products-1-scan";

const BASE = "f1d6a04";
const commitOf = (prefix: string) => git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const SERVER = commitOf("SELLER-VARIANTS-3 server:");
const TASK = commitOf("SELLER-VARIANTS-3 form:");
const FROM = SERVER ?? BASE;
const at = (path: string) => showAt(TASK, path);
const FORM = "components/admin-product-edit-form.tsx";
const DETAIL = "app/admin/_sections/product-detail.tsx";

test("the admin form renders the shared editor on the admin photo route; the per-variant fieldsets are gone", () => {
  const form = at(FORM);
  assert.ok(form.includes('import VendorVariantMatrixEditor from "@/components/vendor-variant-matrix-editor";'));
  assert.ok(form.includes("<VendorVariantMatrixEditor storeId={storeId} initial={initial.variants} assetsUrl={`/api/admin/stores/${encodeURIComponent(storeId)}/assets`} />"));
  assert.doesNotMatch(form, /<fieldset|Variant aktivdir|Variant SKU/);
  // The product photos and the product-level fields stay as they were.
  assert.ok(form.includes("<VendorImageUploader storeId={storeId} endpointUrl={`/api/admin/stores/${encodeURIComponent(storeId)}/assets`} initialUrls={initial.images} name={null} coverAction onChange={(urls) => update(\"images\", urls)} />"));
});

test("submit sends the editor's hidden variants and variantsEnabled, with the seller forms' checks and texts", () => {
  const form = at(FORM);
  assert.ok(form.includes('try { variants = JSON.parse(String(form.get("variants") || "[]")); }'));
  assert.ok(form.includes('const variantsEnabled = form.get("variantsEnabled") === "true";'));
  assert.ok(form.includes("variantsEnabled,\n          variants,\n"));
  const sellerForms = [showAt(BASE, "components/vendor-product-create-form.tsx"), showAt(BASE, "components/vendor-product-editor.tsx")].join("\n");
  for (const text of ["Variant məlumatlarının formatı yanlışdır.", "Ən azı bir rəng və ya ölçü seçin.", "Hər variantın stoku tam ədəd olmalıdır. Boş sahə 0 kimi saxlanmır."]) {
    assert.ok(form.includes(`"${text}"`), text);
    assert.ok(sellerForms.includes(`"${text}"`), `existing seller text: ${text}`);
  }
  assert.doesNotMatch(form, /status:/, "no status from this form (status button)");
});

test("the product page gives the editor options, photos and the stock row of each variant", () => {
  assert.ok(at(DETAIL).includes("options:variant.options,images:variant.images,inventory:variant.inventory.filter((item:any)=>item.variantId===variant.id).map((item:any)=>({quantity:item.quantity,lowStockThreshold:item.lowStockThreshold}))"));
});

test("no new visible text: only existing seller texts added; the old per-variant labels removed", () => {
  const count = new Map<string, number>();
  for (const path of [FORM, DETAIL]) {
    for (const text of visibleStrings(showAt(FROM, path))) count.set(text, (count.get(text) ?? 0) - 1);
    for (const text of visibleStrings(at(path))) count.set(text, (count.get(text) ?? 0) + 1);
  }
  const added = [...count].filter(([, n]) => n > 0).map(([text]) => text).sort();
  const removed = [...count].filter(([, n]) => n < 0).map(([text]) => text).sort();
  assert.deepEqual(added, ["Ən azı bir rəng və ya ölçü seçin.", "Hər variantın stoku tam ədəd olmalıdır. Boş sahə 0 kimi saxlanmır.", "Variant məlumatlarının formatı yanlışdır."].sort());
  for (const text of ["Variant adı", "Variant SKU", "Variant qiyməti (boş = məhsul qiyməti)", "Variant endirimi", "Variant stoku", "Variant aktivdir"]) assert.ok(removed.includes(text), `removed: ${text}`);
});

test("scope: exact files after commit 1; seller screens, routes and database untouched", () => {
  const expected = [FORM, DETAIL, "scripts/seller-variants-3-form.test.ts"].sort();
  const files = changedFiles(FROM, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(FROM, TASK, "app/api", "app/vendor", "components/vendor-variant-matrix-editor.tsx", "components/vendor-variant-editor.tsx", "components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx", "lib", "prisma", "package.json", "package-lock.json"), []);
});
