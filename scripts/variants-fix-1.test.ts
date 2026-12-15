/**
 * VARIANTS-FIX-1: unticking "Bu məhsulun fərqli rəngləri və ya ölçüləri var" must stay unticked (create and edit, admin
 * and seller, size and normal category), and the variants are switched off, never deleted.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hasActiveVariants, payloadRows, rebuild, sizeAutoOpenChange, startEditor, rowKey, typeStock } from "../lib/variant-editor-state";
import { optionProblems } from "../lib/variant-form-check";
import { assertUniqueVariantCombinations } from "../lib/product-variants";
import type { ExistingVariant } from "../lib/variant-matrix";
import { needsUntickConfirm, VARIANTS_FIX_1_TEXT } from "../lib/variants-fix-text";
import { runVendorProductPatch, variantsEnabledError, vendorProductPatchSchema } from "../lib/vendor-product-patch";
import { auditActionLabel } from "../lib/audit-action-labels";
import { handleAdminProductUpdate } from "../lib/admin-product-update";
import { adminBody, patchWorld } from "./product-patch-fake";
import { restoreCancelledStoreOrderInventory } from "../lib/order-fulfillment";
import { duplicatePrefill } from "../lib/seller-panel-3";
import { PRODUCT_EXPORT_HEADER, productExportLine } from "../lib/admin-products-export";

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
  assert.equal(hasActiveVariants([{}]), true, "an old row without isActive counts as switched on (as before)");
  const start = startEditor(initial);
  assert.equal(start.mode, "simple");
  // VARIANTS-UX-1: only a colour that is on sale is a chosen chip. The switched-off Ağ waits aside: it is sent back as it
  // was, and tapping Ağ switches the same saved row on again (no second row).
  if (start.mode === "simple") {
    assert.deepEqual(start.state.colours, ["Qara"]);
    assert.deepEqual(payloadRows(start.state).map((row) => [row.id, row.isActive]), [["v1", true], ["v2", false]]);
    const again = rebuild(start.state, { colours: ["Qara", "Ağ"] }, STORE);
    assert.deepEqual(again.ok && payloadRows(again.state).map((row) => [row.id, row.isActive, row.quantity]), [["v1", true, 7], ["v2", true, 7]]);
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
  // VARIANTS-SIMPLE-1: the new colour is an option once it has a number.
  const rows = payloadRows(typeStock(result.state, { [rowKey(result.state.rows[0])]: "1" }, STORE));
  assert.deepEqual(rows.map((row) => [row.id ?? null, row.isActive]), [[null, true], ["v1", false]]);
});

test("F1 switched-off rows the simple editor cannot read stay in the advanced editor (box state from active rows)", () => {
  const initial = [saved("v1", "Qara", false, { options: { Material: "Pambıq" } })];
  assert.equal(startEditor(initial).mode, "advanced");
  const advanced = read("components/vendor-variant-editor.tsx");
  assert.match(advanced, /const \[enabled, setEnabled\] = useState\(\(\) => startOn \?\? hasActiveVariants\(initialRows\)\);/);
  assert.match(read("components/vendor-variant-matrix-editor.tsx"), /startOn=\{start\.mode === "simple" \|\| hadActive\}/);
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

test("'Xeyr' = no variants sent; 'Bəli' with nothing on sale is stopped by the form check (never sent)", () => {
  const matrix = read("components/vendor-variant-matrix-editor.tsx");
  assert.match(matrix, /const payload = useMemo\(\(\) => \(enabled \? payloadRows\(state\) : \[\]\), \[enabled, state\]\);/);
  assert.match(matrix, /name=\{`\$\{name\}Enabled`\} value=\{String\(enabled\)\}/);
  const rows = payloadRows((startEditor([saved("v1", "Qara", false)]) as { state: Parameters<typeof payloadRows>[0] }).state);
  assert.deepEqual(rows.map((row) => row.isActive), [false]);
  assert.equal(optionProblems(rows, { mainPrice: 25, needsSize: false }).text, "Ən azı bir rəng və ya ölçü seçin.");
});

test("edit form (admin and seller: the same component): the box follows the saved variants, never opens by itself", () => {
  const matrix = read("components/vendor-variant-matrix-editor.tsx");
  assert.match(matrix, /const \[hadActive\] = useState\(\(\) => hasActiveVariants\(initial \?\? \[\]\)\);/);
  assert.match(matrix, /const \[enabled, setEnabled\] = useState\(hadActive\);/);
  assert.match(matrix, /if \(isNew && requiresSize !== seenRequiresSize\) \{/, "VARIANTS-UX-1: an edited product is never opened by itself, also not by a new category");
  assert.match(matrix, /setEnabled\(value\); setAutoOpened\(false\); setUserChose\(true\);/);
  assert.doesNotMatch(matrix, /initial\?\.length/, "the box never counts switched-off rows");
  const editor = read("components/vendor-product-editor.tsx");
  assert.match(editor, /<VendorVariantMatrixEditor key=\{`\$\{product\.id\}:\$\{product\.updatedAt\}`\}[^\n]*? isNew=\{false\} /);
  // Admin and seller use this one editor.
  assert.match(read("app/admin/_sections/product-detail.tsx"), /import VendorProductEditor from "@\/components\/vendor-product-editor";/);
  assert.match(read("app/vendor/[storeId]/products/[productId]/page.tsx"), /import VendorProductEditor from "@\/components\/vendor-product-editor";/);
});

test("create form (admin and seller): auto-open as before, and saving without variants is allowed", () => {
  const create = read("components/vendor-product-create-form.tsx");
  assert.doesNotMatch(create, /isNew/, "create keeps the SIZE-1 auto-open (default true)");
  // "Bəli" with no switched-on option asks for a choice (existing text, lib/variant-form-check.ts); "Xeyr" sends no variants at all.
  assert.ok(create.includes("const problem = variantsEnabled ? optionProblems(variants, { mainPrice: price, needsSize: categoryIdRequiresSize(categories, categoryId) }).text : null;"));
  const editor = read("components/vendor-product-editor.tsx");
  assert.ok(editor.includes("const problem = variantsEnabled ? optionProblems(variants, { mainPrice: price, needsSize: false }).text : null;"), "a saved product without a size can still be saved");
  for (const source of [create, editor]) assert.ok(source.includes('if (problem) { setError(problem); setErrorField("variants"); options.setShowProblems(true); setBusy(false); return; }'));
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

// ------------------------------------------------------------------- F3: same box / list checks for admin and seller
const ownImage = (storeId: string, url: string) => url.startsWith(`/uploads/vendors/${storeId}/`);
function shopWorld() {
  return patchWorld({
    stores: [{ id: "store-1", plan: "basic" }],
    products: [{ id: "p1", storeId: "store-1", status: "DRAFT" }],
    variants: [
      { id: "q-s", productId: "p1", colour: "Qara", size: "S", sku: "kod-qs", quantity: 4 }, { id: "q-m", productId: "p1", colour: "Qara", size: "M", sku: "kod-qm", quantity: 5 },
      { id: "a-s", productId: "p1", colour: "Ağ", size: "S", sku: "kod-as", quantity: 6 }, { id: "a-m", productId: "p1", colour: "Ağ", size: "M", sku: "kod-am", quantity: 7 },
    ],
  });
}
async function adminSave(w: ReturnType<typeof patchWorld>, body: unknown) {
  const response = await handleAdminProductUpdate("p1", { requireAdmin: async () => ({ id: "admin-1" }), csrf: () => null, readBody: async () => ({ body }), db: w.db, isOwnedImage: ownImage, onSaved: () => undefined });
  return { status: response.status, json: await response.json().catch(() => ({})) as Record<string, unknown> };
}

test("F3 the shared check: the three inconsistent bodies, the same texts as before", () => {
  assert.equal(variantsEnabledError({ variantsEnabled: false }), "Məhsul seçimlərini əlavə edin");
  assert.equal(variantsEnabledError({ variantsEnabled: false, variants: [{}] }), "Seçimlər söndürüldükdə seçim siyahısı göndərilə bilməz");
  assert.equal(variantsEnabledError({ variantsEnabled: true, variants: [] }), "Məhsul seçimlərinin xüsusiyyətlərini və variantlarını daxil edin");
  assert.equal(variantsEnabledError({ variantsEnabled: false, variants: [] }), null);
  assert.equal(variantsEnabledError({ variantsEnabled: true, variants: [{}] }), null);
  assert.equal(variantsEnabledError({}), null, "a body without the box (older callers) is unchanged");
  const route = read("app/api/vendor/[storeId]/products/[productId]/route.ts");
  assert.match(route, /const variantsError = variantsEnabledError\(values\);\r?\n\s+if \(variantsError\) return NextResponse\.json\(\{ error: variantsError \}, \{ status: 422 \}\);/);
  assert.match(read("lib/admin-product-update.ts"), /const variantsError = variantsEnabledError\(values\);\r?\n\s+if \(variantsError\) return NextResponse\.json\(\{ error: variantsError \}, \{ status: 422 \}\);/);
});

test("F3 admin: the inconsistent bodies are refused with 422 and nothing is written", async () => {
  for (const [extra, text] of [
    [{ variantsEnabled: false }, "Seçimlər söndürüldükdə seçim siyahısı göndərilə bilməz"],
    [{ variantsEnabled: true, variants: [] }, "Məhsul seçimlərinin xüsusiyyətlərini və variantlarını daxil edin"],
  ] as const) {
    const w = shopWorld();
    const before = JSON.stringify(w.state);
    const { status, json } = await adminSave(w, adminBody(w, "p1", (rows) => rows, { quantity: 3, lowStockThreshold: 5, ...extra }));
    assert.equal(status, 422, JSON.stringify(json));
    assert.equal(json.error, text);
    assert.equal(JSON.stringify(w.state), before);
    assert.equal(w.calls.isolation.length, 0, "no transaction");
  }
  const w = shopWorld();
  const { variants: _omit, ...withoutList } = adminBody(w, "p1", (rows) => rows, { variantsEnabled: false, quantity: 3, lowStockThreshold: 5 });
  void _omit;
  const noList = await adminSave(w, withoutList);
  assert.equal(noList.status, 422);
  assert.equal(noList.json.error, "Məhsul seçimlərini əlavə edin");
});

test("untick + save (admin = the seller's update): variants switched off, none deleted, own stock written; re-tick reuses the rows", async () => {
  const w = shopWorld();
  const off = await adminSave(w, adminBody(w, "p1", () => [], { variantsEnabled: false, quantity: 12, lowStockThreshold: 4 }));
  assert.equal(off.status, 200, JSON.stringify(off.json));
  assert.deepEqual(w.state.variants.map((v) => [v.id, v.isActive]), [["q-s", false], ["q-m", false], ["a-s", false], ["a-m", false]], "never deleted");
  const own = w.state.inventory.find((row) => row.productId === "p1" && row.variantId === null)!;
  assert.deepEqual([own.quantity, own.lowStockThreshold], [12, 4]);
  assert.deepEqual(w.state.inventory.filter((row) => row.variantId).map((row) => row.quantity), [4, 5, 6, 7], "the variants' stock rows are kept as history");
  // The editor after the reload: all switched off = unticked, empty block.
  const saved: ExistingVariant[] = w.state.variants.map((v) => ({ id: v.id as string, name: v.name as string, sku: v.sku as string, options: v.options, isActive: v.isActive as boolean, images: [], inventory: w.state.inventory.filter((row) => row.variantId === v.id).map((row) => ({ quantity: row.quantity as number, lowStockThreshold: row.lowStockThreshold as number })) }));
  assert.equal(hasActiveVariants(saved), false);
  const start = startEditor(saved);
  if (start.mode !== "simple") return assert.fail("simple expected");
  assert.deepEqual([start.state.colours, start.state.sizes], [[], []]);
  // Re-tick: Qara / S again. The old row comes back (same id and code); no new variant, no code clash.
  const picked = rebuild(start.state, { colours: ["Qara"], sizes: ["S"] }, "store-1");
  if (!picked.ok) return assert.fail("rebuild failed");
  const on = await adminSave(w, adminBody(w, "p1", () => payloadRows(picked.state), { variantsEnabled: true }));
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.deepEqual(w.state.variants.map((v) => [v.id, v.sku, v.isActive]), [["q-s", "kod-qs", true], ["q-m", "kod-qm", false], ["a-s", "kod-as", false], ["a-m", "kod-am", false]]);
  assert.equal(w.state.inventory.find((row) => row.variantId === "q-s")!.quantity, 4, "its stock history continues");
});

// ------------------------------------------------------------------------------------- F4: stock back on cancel
function cancelWorld() {
  // Product p1 had colours (Qara / S switched off) and now sells from its own stock row; p2 belongs to another store.
  const inventory = [
    { id: "inv-own", productId: "p1", variantId: null, quantity: 10, reserved: 0 },
    { id: "inv-qs", productId: "p1", variantId: "q-s", quantity: 4, reserved: 0 },
    { id: "inv-x", productId: "p2", variantId: null, quantity: 1, reserved: 0 },
  ];
  const items = [
    { id: "line-own", productId: "p1", variantId: null, variantName: null, quantity: 2, product: { storeId: "store-1" } },
    { id: "line-legacy", productId: "p1", variantId: null, variantName: "Qara / S", quantity: 3, product: { storeId: "store-1" } },
    { id: "line-variant", productId: "p1", variantId: "q-s", variantName: "Qara / S", quantity: 1, product: { storeId: "store-1" } },
    { id: "line-other-store", productId: "p2", variantId: null, variantName: null, quantity: 5, product: { storeId: "store-2" } },
  ];
  const adjustments: Record<string, unknown>[] = [];
  const tx = {
    orderItem: { findMany: async () => items },
    inventory: {
      findFirst: async ({ where }: { where: { productId: string; variantId: string | null } }) => inventory.find((row) => row.productId === where.productId && row.variantId === where.variantId) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) => ({ ...inventory.find((row) => row.id === where.id)! }),
      update: async ({ where, data }: { where: { id: string }; data: { quantity: { increment: number } } }) => { const row = inventory.find((r) => r.id === where.id)!; row.quantity += data.quantity.increment; return { ...row }; },
    },
    inventoryAdjustment: { create: async ({ data }: { data: Record<string, unknown> }) => { adjustments.push(data); return data; } },
    $queryRaw: async () => [],
  };
  return { tx, inventory, adjustments };
}

test("F4 cancel: a no-variant line returns its stock to the product's own row, even with switched-off variants", async () => {
  const world = cancelWorld();
  const skipped = await restoreCancelledStoreOrderInventory(world.tx, "so-1", "store-1", "seller-1");
  assert.equal(world.inventory.find((row) => row.id === "inv-own")!.quantity, 12, "10 + 2");
  assert.ok(world.adjustments.some((row) => row.inventoryId === "inv-own" && row.delta === 2 && row.previousQuantity === 10 && row.newQuantity === 12));
  // A variant line still goes back to its own variant row (switched off or not).
  assert.equal(world.inventory.find((row) => row.id === "inv-qs")!.quantity, 5, "4 + 1");
  // Another store's line is never touched.
  assert.equal(world.inventory.find((row) => row.id === "inv-x")!.quantity, 1);
  assert.equal(skipped, 1, "only the legacy line");
});

test("F4 cancel: a legacy line with variantName but no variantId is still skipped (no guessing)", async () => {
  const world = cancelWorld();
  await restoreCancelledStoreOrderInventory(world.tx, "so-1", "store-1", "seller-1");
  // Its 3 pieces went to no row: own row got only the no-variant line's 2, the variant row only its 1.
  assert.equal(world.adjustments.length, 2);
  assert.ok(!world.adjustments.some((row) => row.delta === 3));
  const source = read("lib/order-fulfillment.ts");
  assert.match(source, /if \(!item\.variantId && item\.variantName\) \{\r?\n\s+skippedLegacyVariantItems\+\+;/);
  assert.doesNotMatch(source, /item\.product\.variants\.length/, "no longer decided by the product's variant rows");
});

// ------------------------------------------------------------------------- F5 / F6: Anbar and admin detail labels
test("F5 Anbar: a switched-off variant's stock row shows T2 and is not counted or filtered as low / out of stock", () => {
  assert.equal(VARIANTS_FIX_1_TEXT.variantOff, "Seçim söndürülüb");
  const panel = read("components/vendor-inventory-panel.tsx");
  assert.match(panel, /function isSwitchedOff\(row: Row\) \{\r?\n\s+return Boolean\(row\.variant && !row\.variant\.isActive\);/);
  assert.match(panel, /\{isSwitchedOff\(row\) \? <Badge tone="neutral" data-variant-off="">\{VARIANTS_FIX_1_TEXT\.variantOff\}<\/Badge> : isPlainLeft\(row\) \? <Badge tone="neutral" data-plain-stock-row="">\{PLAIN_STOCK_TEXT\.notForSale\}<\/Badge> : <Badge tone=\{level === "out"/, "T2 instead of the sale badge");
  // VARIANTS-SIMPLE-2: isForSale also leaves out the first stock of a product with options.
  assert.ok(panel.includes("const isForSale = useCallback((row: Row) => !isSwitchedOff(row) && !isPlainLeft(row), [isPlainLeft]);"));
  assert.match(panel, /if \(isForSale\(row\)\) acc\[levelOf\(row\)\]\+\+;/, "counters skip it");
  assert.match(panel, /\.filter\(\(row\) => !filter \|\| \(isForSale\(row\) && levelOf\(row\) === filter\)\)/, "low / out filters skip it");
  assert.doesNotMatch(panel, /Satışdan çıxarılıb/, "replaced by the approved T2 (no second label for the same state)");
  // The API already sends variant.isActive for every stock row.
  assert.match(read("app/api/vendor/[storeId]/[section]/route.ts"), /variant:\{select:\{id:true,name:true,sku:true,options:true,isActive:true\}\}/);
});

test("F6 admin product detail: each variant shows Aktiv / Deaktiv (existing admin words)", () => {
  const page = read("app/admin/_sections/product-detail.tsx");
  assert.match(page, /\{label:"Status",cell:r=><span data-variant-status=\{r\.isActive\?"active":"off"\}>\{r\.isActive\?"Aktiv":"Deaktiv"\}<\/span>\}\]\} empty="Variant yoxdur\."/);
});

// ------------------------------------------------------------------------------- F7 / F8: duplicate and export
const source = { name: "Köynək", description: null, categoryId: "cat-1", brandId: null, price: 30, discountPrice: null, images: [] };

test("F7 'Surətini yarat' copies only switched-on variants; a copy of an unticked product has none (box unticked)", () => {
  const mixed = duplicatePrefill({ ...source, variants: [
    { name: "Qara", options: { "Rəng": "Qara" }, isActive: true }, { name: "Ağ", options: { "Rəng": "Ağ" }, isActive: false }, { name: "Mavi", options: { "Rəng": "Mavi" } },
  ] });
  assert.deepEqual(mixed.variants.map((variant) => [variant.name, variant.isActive, variant.sku]), [["Qara", true, ""], ["Mavi", true, ""]]);
  const unticked = duplicatePrefill({ ...source, variants: [{ name: "Qara", options: { "Rəng": "Qara" }, isActive: false }] });
  assert.deepEqual(unticked.variants, []);
  assert.equal(hasActiveVariants(unticked.variants), false);
});

test("F8 admin export: isActive inside each variant's JSON; header and columns unchanged", () => {
  assert.deepEqual([...PRODUCT_EXPORT_HEADER], ["id", "name", "sku", "description", "category", "store", "price", "discountPrice", "status", "stock", "images", "variants"]);
  const line = productExportLine({
    id: "p1", name: "Köynək", sku: "k1", description: null, price: { toString: () => "30" }, discountPrice: null, status: "ACTIVE", images: [],
    category: { name: "Geyim" }, store: { name: "Mağaza" }, inventory: [{ quantity: 12 }],
    variants: [
      { name: "Qara", sku: "q", options: { "Rəng": "Qara" }, price: null, discountPrice: null, isActive: false, inventory: [{ quantity: 4 }] },
      { name: "Ağ", sku: null, options: { "Rəng": "Ağ" }, price: null, discountPrice: null, isActive: true, inventory: [{ quantity: 1 }] },
    ],
  } as never);
  assert.equal(line.split(",").length >= 12, true);
  const json = JSON.parse(line.slice(line.indexOf("\"[{") + 1, line.lastIndexOf("}]\"") + 2).replaceAll("\"\"", "\""));
  assert.deepEqual(json.map((variant: { name: string; isActive: boolean; stock: number }) => [variant.name, variant.isActive, variant.stock]), [["Qara", false, 4], ["Ağ", true, 1]]);
  assert.deepEqual(Object.keys(json[0]), ["name", "sku", "options", "price", "discountPrice", "stock", "isActive"], "earlier keys keep their order");
});

// ------------------------------------------------------------------------------------------- F9: seller audit row
async function sellerSave(w: ReturnType<typeof patchWorld>, body: Record<string, unknown>) {
  const values = vendorProductPatchSchema.parse({ ...body, status: "DRAFT" });
  return runVendorProductPatch(w.db as never, { storeId: "store-1", productId: "p1", values, isOwnedImage: ownImage, actorUserId: "seller-1" });
}

test("F9 seller untick: one SELLER_PRODUCT_VARIANTS_OFF row with the count, the ids and unticked=true (label T4)", async () => {
  const w = shopWorld();
  const { categoryParentId: _drop, ...body } = adminBody(w, "p1", () => [], { variantsEnabled: false, quantity: 9, lowStockThreshold: 5 });
  void _drop;
  await sellerSave(w, body);
  assert.deepEqual(w.state.audits, [{ actorId: "seller-1", action: "SELLER_PRODUCT_VARIANTS_OFF", entityType: "Product", entityId: "p1", metadata: { storeId: "store-1", switchedOff: 4, variantIds: ["q-s", "q-m", "a-s", "a-m"], unticked: true } }]);
  assert.equal(auditActionLabel("SELLER_PRODUCT_VARIANTS_OFF"), "Satıcı məhsul seçimlərini söndürdü");
  assert.equal(VARIANTS_FIX_1_TEXT.sellerVariantsOffAudit, "Satıcı məhsul seçimlərini söndürdü");
});

test("F9 seller: removing one colour writes the row (unticked=false); a save that switches nothing off writes none", async () => {
  const w = shopWorld();
  const { categoryParentId: _a, ...removeWhite } = adminBody(w, "p1", (rows) => rows.map((row) => (row.options as Record<string, string>)["Rəng"] === "Ağ" ? { ...row, isActive: false } : row));
  void _a;
  await sellerSave(w, removeWhite);
  assert.equal(w.state.audits.length, 1);
  assert.deepEqual(w.state.audits[0].metadata, { storeId: "store-1", switchedOff: 2, variantIds: ["a-s", "a-m"], unticked: false });
  const { categoryParentId: _b, ...same } = adminBody(w, "p1");
  void _b;
  await sellerSave(w, same);
  assert.equal(w.state.audits.length, 1, "nothing switched off = no row");
});

test("F9 the admin edit keeps only its own ADMIN_PRODUCT_UPDATE row (no seller row)", async () => {
  const w = shopWorld();
  const off = await adminSave(w, adminBody(w, "p1", () => [], { variantsEnabled: false, quantity: 1, lowStockThreshold: 5 }));
  assert.equal(off.status, 200);
  assert.deepEqual(w.state.audits.map((row) => row.action), ["ADMIN_PRODUCT_UPDATE"]);
  assert.equal((w.state.audits[0].metadata as { variantsSwitchedOff: number }).variantsSwitchedOff, 4);
});

// ------------------------------------------------------------------------------- D2: stock field after unticking
test("D2 the stock field is empty when the product has no own stock row, so unticking needs a typed stock", () => {
  const editor = read("components/vendor-product-editor.tsx");
  assert.ok(editor.includes('ownStock={{ quantity: String(ownRow?.quantity ?? ""), threshold: String(ownRow?.lowStockThreshold ?? 5) }}'));
  // An empty field with the box unticked keeps today's message (no silent 0).
  assert.match(editor, /if \(\(!variantsEnabled \|\| "quantity" in form\) && quantity === null\) \{ setError\("Stok miqdarı boş qala bilməz\. Sıfır yazmaq olar, boş sahə isə mövcud stoku silmir\."\);/);
  // T1 is asked only once the form is otherwise valid: after the stock checks, before the request.
  const confirmAt = editor.indexOf("needsUntickConfirm(data");
  assert.ok(editor.indexOf('if ((!variantsEnabled || "quantity" in form) && quantity === null)') > 0 && editor.indexOf('if ((!variantsEnabled || "quantity" in form) && quantity === null)') < confirmAt);
  assert.ok(editor.indexOf("const problem = variantsEnabled") > 0 && editor.indexOf("const problem = variantsEnabled") < confirmAt);
  assert.ok(confirmAt < editor.indexOf('fetch(admin?.saveUrl ?? url, { method: "PATCH"'));
});
