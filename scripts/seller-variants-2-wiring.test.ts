/**
 * SELLER-VARIANTS-2 commit 2: the seller create and edit forms use the simple colour x size editor. Same props, same hidden
 * inputs, same routes; the only text change is the approved replacement of the "create combinations first" message.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { changedFiles, git, showAt, visibleStrings } from "./admin-products-1-scan";
import { payloadRows, rebuild, startEditor, type SimpleState } from "../lib/variant-editor-state";
import type { ExistingVariant } from "../lib/variant-matrix";

// The exact shape the browser check saved: 2x3 created, size L removed, colour Mavi added (8 rows, L rows off).
const own = (n: number) => `/uploads/vendors/store-1/0f3c2a1b-1111-4222-8333-${String(n).padStart(12, "0")}.png`;
const v = (id: string, colour: string, size: string, isActive = true, images: string[] = []): ExistingVariant => ({ id, name: `${colour} / ${size}`, options: { Rəng: colour, Ölçü: size }, isActive, images, inventory: [{ quantity: isActive || images.length ? 4 : 0, lowStockThreshold: 5 }] });
const afterEdit = [v("q-s", "Qara", "S", true, [own(1)]), v("q-m", "Qara", "M", true, [own(1)]), v("q-l", "Qara", "L", false, [own(1)]), v("a-s", "Ağ", "S", true, [own(2)]), v("a-m", "Ağ", "M", true, [own(2)]), v("a-l", "Ağ", "L", false, [own(2)]), v("m-s", "Mavi", "S"), v("m-m", "Mavi", "M")];

test("reopen after a size was removed: still the simple editor (grid from switched-on rows, L rows kept off)", () => {
  const start = startEditor(afterEdit);
  assert.equal(start.mode, "simple", "not the old-format editor");
  const state = (start as { state: SimpleState }).state;
  assert.deepEqual([state.colours, state.sizes], [["Qara", "Ağ", "Mavi"], ["S", "M"]]);
  assert.deepEqual(state.colourPhotos, { Qara: [own(1)], Ağ: [own(2)], Mavi: [] });
  assert.deepEqual(state.rows.map((row) => [row.id, row.isActive]), [["q-s", true], ["q-m", true], ["a-s", true], ["a-m", true], ["m-s", true], ["m-m", true], ["q-l", false], ["a-l", false]]);
  // Saving untouched sends every saved row, unchanged.
  const sent = new Map(payloadRows(state).map((row) => [row.id, row]));
  for (const variant of afterEdit) assert.equal(sent.get(variant.id)?.isActive, variant.isActive, variant.id);
  // Adding L back switches the removed rows on again; Mavi/L is new.
  const back = rebuild(state, { sizes: ["S", "M", "L"] }, "store-1");
  assert.ok(back.ok);
  if (back.ok) assert.deepEqual(back.state.rows.map((row) => [row.id ?? null, row.isActive]), [["q-s", true], ["q-m", true], ["q-l", true], ["a-s", true], ["a-m", true], ["a-l", true], ["m-s", true], ["m-m", true], [null, true]]);
});

test("touch target: the size chip's remove button is 44 px (h-11), like the other editor buttons", () => {
  const editor = showAt(TASK, "components/vendor-variant-matrix-editor.tsx");
  assert.ok(editor.includes('aria-label={`${size} ölçüsünü sil`} onClick={() => removeSize(size)} className="inline-flex h-11 min-w-11 '));
  assert.doesNotMatch(editor, /\bh-9\b|min-h-9\b/);
});

test("reopen stays advanced when switched-off leftovers can't be shown simply (other keys, or switched-on rows outside a grid)", () => {
  assert.equal(startEditor([...afterEdit, { id: "x", name: "x", options: { Rəng: "Qara", Material: "Pambıq" }, isActive: false }]).mode, "advanced");
  // VARIANTS-UX-1: a missing combination is "yoxdur" in the simple form (not a reason for the advanced one); see variants-ux-1-state.test.ts.
  assert.equal(startEditor([v("a", "Qara", "S"), v("b", "Ağ", "M")]).mode, "simple");
  assert.equal(startEditor([v("a", "Qara", "S"), { id: "b", name: "Ağ", options: { Rəng: "Ağ" } }]).mode, "simple", "VARIANTS-FIX-2: a colour without its sizes is completed on its card");
  assert.equal(startEditor([v("a", "Qara", "S"), { id: "b", name: "M", options: { Ölçü: "M" } }]).mode, "advanced", "a size without a colour");
  assert.equal(startEditor([v("a", "Qara", "S"), { id: "b", name: "Qara", options: { Rəng: "Qara" } }]).mode, "advanced", "one colour with and without a size");
});

const BASE = "c2cfeae";
const commitOf = (prefix: string) => git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const EDITOR_COMMIT = commitOf("SELLER-VARIANTS-2 editor:");
const TASK = commitOf("SELLER-VARIANTS-2 wiring:");
const FROM = EDITOR_COMMIT ?? BASE;
const at = (path: string) => showAt(TASK, path);
const CREATE = "components/vendor-product-create-form.tsx";
const EDIT = "components/vendor-product-editor.tsx";
const OLD_CHECK = "Əvvəlcə xüsusiyyətləri və variant kombinasiyalarını yaradın.";
const NEW_CHECK = "Ən azı bir rəng və ya ölçü seçin.";

test("both seller forms use the new editor with the same props (admin create keeps its assetsUrl)", () => {
  const create = at(CREATE), edit = at(EDIT);
  assert.ok(create.includes('import VendorVariantMatrixEditor from "@/components/vendor-variant-matrix-editor";'));
  assert.ok(create.includes('<VendorVariantMatrixEditor storeId={storeId} name="variants" initial={prefill?.variants ?? []} categoryName={categories.find(item => item.id === categoryId)?.name || ""} error={inlineError("variants")} assetsUrl={admin?.assetsUrl}/>'));
  assert.ok(edit.includes('import VendorVariantMatrixEditor from "@/components/vendor-variant-matrix-editor";'));
  assert.ok(edit.includes("<VendorVariantMatrixEditor key={`${product.id}:${product.updatedAt}`} storeId={storeId} initial={product.variants||[]}"));
  for (const source of [create, edit]) assert.doesNotMatch(source, /VendorVariantEditor\b/, "the old editor is reached through the new one (advanced mode)");
  // The new editor passes the admin assets route on to the photo uploaders and to today's editor.
  const matrix = at("components/vendor-variant-matrix-editor.tsx");
  assert.ok(matrix.includes("endpointUrl={assetsUrl}/>") && matrix.includes("assetsUrl={assetsUrl}/>"));
  assert.ok(matrix.includes('<input type="hidden" name={name} value={JSON.stringify(payload)}/>') && matrix.includes('<input type="hidden" name={`${name}Enabled`} value={String(enabled)}/>'));
});

test("the forms are otherwise byte-identical (undoing the swap and the approved text gives BASE)", () => {
  const undo = (text: string) => text
    .replace('import VendorVariantMatrixEditor from "@/components/vendor-variant-matrix-editor";', 'import VendorVariantEditor from "@/components/vendor-variant-editor";')
    .replace("<VendorVariantMatrixEditor ", "<VendorVariantEditor ")
    .replace(`setError("${NEW_CHECK}");`, `setError("${OLD_CHECK}");`);
  assert.equal(undo(at(CREATE)), showAt(BASE, CREATE));
  assert.equal(undo(at(EDIT)), showAt(BASE, EDIT));
});

test("texts: only the approved replacement of the 'create combinations first' message", () => {
  const count = new Map<string, number>();
  for (const path of [CREATE, EDIT]) {
    for (const text of visibleStrings(showAt(FROM, path))) count.set(text, (count.get(text) ?? 0) - 1);
    for (const text of visibleStrings(at(path))) count.set(text, (count.get(text) ?? 0) + 1);
  }
  assert.deepEqual([...count].filter(([, n]) => n !== 0).sort(), [[NEW_CHECK, 2], [OLD_CHECK, -2]].sort());
});

test("scope: exact files after commit 1; routes, schemas, admin edit, old editor and database untouched", () => {
  // + lib/variant-editor-state.ts: startEditor keeps products the simple editor saved after a removal in simple mode
  //   (found by the browser check; tested above).
  //   + components/vendor-variant-matrix-editor.tsx: the size chip's remove button raised from 36 px to 44 px (browser check).
  const expected = [CREATE, EDIT, "components/vendor-variant-matrix-editor.tsx", "lib/variant-editor-state.ts", "scripts/seller-design-2.test.ts", "scripts/seller-variants-2-wiring.test.ts"].sort();
  const files = changedFiles(FROM, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(BASE, TASK, "app", "lib/vendor-product-schemas.ts", "lib/vendor-product-patch.ts", "lib/store-product-create.ts", "components/vendor-variant-editor.tsx", "components/admin-product-edit-form.tsx", "prisma", "package.json", "package-lock.json"), []);
});
