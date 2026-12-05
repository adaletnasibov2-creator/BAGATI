/**
 * VARIANTS-FIX-1: unticking "Bu məhsulun fərqli rəngləri və ya ölçüləri var" must stay unticked (create and edit, admin
 * and seller, size and normal category), and the variants are switched off, never deleted.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  hasActiveVariants, payloadRows, rebuild, sizeAutoOpenChange, startEditor, submittedVariantsEnabled,
} from "../lib/variant-editor-state";
import { assertUniqueVariantCombinations } from "../lib/product-variants";
import type { ExistingVariant } from "../lib/variant-matrix";
import { needsUntickConfirm, VARIANTS_FIX_1_TEXT } from "../lib/variants-fix-text";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const STORE = "store_1";
const saved = (id: string, colour: string, isActive: boolean, extra: Partial<ExistingVariant> = {}): ExistingVariant => ({
  id, name: colour, sku: `SKU-${id}`, options: { "Rəng": colour }, isActive, price: null, discountPrice: null, images: [], inventory: [{ quantity: 7, lowStockThreshold: 3 }], ...extra,
});

// ---------------------------------------------------------------------------------------------- F1: the saved state
test("F1 a product whose variants are all switched off opens with the box unticked and no chips (no data change)", () => {
  const initial = [saved("v1", "Qara", false), saved("v2", "Ağ", false)];
  const before = JSON.stringify(initial);
  assert.equal(hasActiveVariants(initial), false);
  const start = startEditor(initial);
  assert.equal(start.mode, "simple");
  if (start.mode !== "simple") return;
  assert.deepEqual(start.state.colours, []);
  assert.deepEqual(start.state.sizes, []);
  assert.ok(start.state.rows.every((row) => !row.isActive), "the old rows stay switched off");
  assert.deepEqual(start.state.autoOff.sort(), ["v1", "v2"]);
  assert.equal(JSON.stringify(initial), before, "the input is not changed");
});

test("F1 with one switched-on variant the box is ticked and the editor is exactly as before", () => {
  const initial = [saved("v1", "Qara", true), saved("v2", "Ağ", false)];
  assert.equal(hasActiveVariants(initial), true);
  assert.equal(hasActiveVariants([]), false);
  assert.equal(hasActiveVariants([{ name: "x" }]), true, "an old row without isActive counts as switched on (as before)");
  const start = startEditor(initial);
  assert.equal(start.mode, "simple");
  // Unchanged: a mixed product shows both colours, Ağ as a switched-off row the seller can switch on again.
  if (start.mode === "simple") {
    assert.deepEqual(start.state.colours, ["Qara", "Ağ"]);
    assert.deepEqual(start.state.rows.map((row) => [row.id, row.isActive]), [["v1", true], ["v2", false]]);
    assert.deepEqual(start.state.autoOff, []);
  }
});

test("F1 re-tick: choosing the same colour again reuses the old row (same id, code, stock), switched on; no duplicate", () => {
  const start = startEditor([saved("v1", "Qara", false), saved("v2", "Ağ", false)]);
  assert.equal(start.mode, "simple");
  if (start.mode !== "simple") return;
  // Spelling differs ("qara"): the same normalised combination, so the same row.
  const result = rebuild(start.state, { colours: ["qara"] }, STORE);
  assert.ok(result.ok);
  if (!result.ok) return;
  const rows = payloadRows(result.state);
  const qara = rows.filter((row) => (row.options as Record<string, string>)["Rəng"].toLowerCase() === "qara");
  assert.equal(qara.length, 1, "one Qara row only");
  assert.equal(qara[0].id, "v1");
  assert.equal(qara[0].sku, "SKU-v1");
  assert.equal(qara[0].isActive, true);
  assert.equal(qara[0].quantity, 7);
  assert.equal(rows.find((row) => row.id === "v2")?.isActive, false, "Ağ stays off");
  assert.equal(rows.filter((row) => !row.id).length, 0, "no new row was created");
  // The server's combination rule accepts the list (no clash between the reused row and the old ones).
  assert.doesNotThrow(() => assertUniqueVariantCombinations(rows.map((row) => ({ name: row.name, options: row.options as Record<string, string> }))));
});

test("F1 a new colour on a switched-off product is a new row; the old rows are still sent switched off", () => {
  const start = startEditor([saved("v1", "Qara", false)]);
  if (start.mode !== "simple") return assert.fail("simple expected");
  const result = rebuild(start.state, { colours: ["Mavi"] }, STORE);
  assert.ok(result.ok);
  if (!result.ok) return;
  const rows = payloadRows(result.state);
  assert.deepEqual(rows.map((row) => [row.id ?? null, row.isActive]), [[null, true], ["v1", false]]);
});

test("F1 switched-off rows the simple editor cannot read stay in the advanced editor (box state from active rows)", () => {
  const initial = [saved("v1", "Qara", false, { options: { Material: "Pambıq" } })];
  assert.equal(startEditor(initial).mode, "advanced");
  const advanced = read("components/vendor-variant-editor.tsx");
  assert.match(advanced, /const \[enabled, setEnabled\] = useState\(\(\) => hasActiveVariants\(initialRows\)\);/);
  // A combination generated again on a switched-off product reuses its old row and switches it on.
  assert.match(advanced, /\.\.\.\(old\.id && dormantIds\.has\(old\.id\) \? \{ isActive: true \} : \{\}\)/);
});

// ------------------------------------------------------------------------------------ untick stays unticked (sizes)
const base = { requiresSize: true, enabled: false, autoOpened: false, hadActive: false, userChose: false, anyActiveRow: false };

test("untick in a size category stays unticked: once the box was touched, nothing opens or closes it", () => {
  assert.equal(sizeAutoOpenChange(base), "open", "create form: a size category opens the block by itself (SIZE-1)");
  // The seller unticked it (userChose); the category changes away and back: it stays unticked.
  assert.equal(sizeAutoOpenChange({ ...base, userChose: true }), null);
  assert.equal(sizeAutoOpenChange({ ...base, requiresSize: false, userChose: true, autoOpened: true }), null);
  // A product that sells in options is never opened by itself (it is open already).
  assert.equal(sizeAutoOpenChange({ ...base, hadActive: true }), null);
});

test("untick in a normal category: never opened by itself; a self-opened block closes when the category changes", () => {
  assert.equal(sizeAutoOpenChange({ ...base, requiresSize: false }), null);
  assert.equal(sizeAutoOpenChange({ ...base, requiresSize: false, enabled: true, autoOpened: true }), "close");
  assert.equal(sizeAutoOpenChange({ ...base, requiresSize: false, enabled: true, autoOpened: true, anyActiveRow: true }), null, "chosen sizes are kept");
});

test("unticked = no variants sent; a block with only switched-off rows also sends no variants", () => {
  assert.equal(submittedVariantsEnabled({ enabled: false, autoOpened: false, payloadRows: 3 }), false);
  assert.equal(submittedVariantsEnabled({ enabled: true, autoOpened: true, payloadRows: 0 }), false);
  assert.equal(submittedVariantsEnabled({ enabled: true, autoOpened: false, payloadRows: 1 }), true);
  const matrix = read("components/vendor-variant-matrix-editor.tsx");
  assert.match(matrix, /const submitEnabled = submittedVariantsEnabled\(\{ enabled, autoOpened, payloadRows: state\.rows\.filter\(\(row\) => row\.isActive\)\.length \}\);/);
  assert.match(matrix, /const payload = submitEnabled \? payloadRows\(state\) : \[\];/);
  assert.match(matrix, /name=\{`\$\{name\}Enabled`\} value=\{String\(submitEnabled\)\}/);
});

test("edit form (admin and seller: the same component): the box follows the saved variants, never opens by itself", () => {
  const matrix = read("components/vendor-variant-matrix-editor.tsx");
  assert.match(matrix, /const \[hadActive\] = useState\(\(\) => hasActiveVariants\(initial \?\? \[\]\)\);/);
  assert.match(matrix, /const \[enabled, setEnabled\] = useState\(hadActive\);/);
  assert.match(matrix, /useState\(autoOpenAtStart \? false : requiresSize\)/, "edit: no change of requiresSize at start");
  assert.match(matrix, /setEnabled\(event\.target\.checked\); setAutoOpened\(false\); setUserChose\(true\);/);
  assert.doesNotMatch(matrix, /initial\?\.length/, "the box never counts switched-off rows");
  const editor = read("components/vendor-product-editor.tsx");
  assert.match(editor, /<VendorVariantMatrixEditor key=\{`\$\{product\.id\}:\$\{product\.updatedAt\}`\}[^\n]*?autoOpenAtStart=\{false\}\/>/);
  // Admin and seller use this one editor.
  assert.match(read("app/admin/_sections/product-detail.tsx"), /import VendorProductEditor from "@\/components\/vendor-product-editor";/);
  assert.match(read("app/vendor/[storeId]/products/[productId]/page.tsx"), /import VendorProductEditor from "@\/components\/vendor-product-editor";/);
});

test("create form (admin and seller): auto-open as before, and saving without variants is allowed", () => {
  const create = read("components/vendor-product-create-form.tsx");
  assert.doesNotMatch(create, /autoOpenAtStart/, "create keeps the SIZE-1 auto-open (default true)");
  // The box ticked with no switched-on option asks for a choice (existing text); unticked sends no variants at all.
  assert.match(create, /if \(variantsEnabled && !variants\.some\(\(variant\) => \(variant as \{ isActive\?: unknown \}\)\?\.isActive !== false\)\) \{ setError\("Ən azı bir rəng və ya ölçü seçin\."\);/);
  const editor = read("components/vendor-product-editor.tsx");
  assert.match(editor, /if\(variantsEnabled&&!variants\.some\(\(variant\)=>variant\?\.isActive!==false\)\)\{setError\("Ən azı bir rəng və ya ölçü seçin\."\)/);
  // The size rule is checked only when publishing (a draft without variants saves), as before.
  const route = read("lib/store-product-create.ts");
  assert.match(route, /variants: value\.variantsEnabled === false \? \[\] : value\.variants/);
  assert.match(route, /saving it as a draft still works/);
});

// ------------------------------------------------------------------------------------------------- F2: T1 confirm
test("F2 T1 is asked only when the product has saved SWITCHED-ON variants and the box is unticked", () => {
  assert.equal(needsUntickConfirm([{ isActive: true }, { isActive: false }], false), true);
  assert.equal(needsUntickConfirm([{ isActive: true }], true), false, "box ticked: no question");
  assert.equal(needsUntickConfirm([{ isActive: false }, { isActive: false }], false), false, "only switched-off variants: nothing to switch off");
  assert.equal(needsUntickConfirm([], false), false, "product without variants");
  assert.equal(VARIANTS_FIX_1_TEXT.untickConfirm, "Bütün rəng və ölçü seçimləri saytdan gizlədiləcək. Köhnə sifarişlər dəyişməyəcək. Məhsul aşağıda yazdığınız stokla satılacaq. Davam edək?");
  const editor = read("components/vendor-product-editor.tsx");
  assert.match(editor, /if \(needsUntickConfirm\(data\?\.product\?\.variants \?\? \[\], variantsEnabled\) && !window\.confirm\(VARIANTS_FIX_1_TEXT\.untickConfirm\)\) \{ setBusy\(false\); return; \}/);
  // Asked after the form checks of the variant block and before the request (cancel = nothing is sent).
  assert.ok(editor.indexOf("needsUntickConfirm(data") < editor.indexOf('fetch(admin?.saveUrl ?? url, { method: "PATCH"'));
});
