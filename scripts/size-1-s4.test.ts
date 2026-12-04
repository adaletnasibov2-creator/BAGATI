/**
 * SIZE-1 S4: the shared variant editor (seller + admin forms). In a size category the block opens by itself with hint
 * Z5 and the sizes first; every preset group has "Hamısını seç" / "Seçilənləri sil", which build rows exactly like
 * single clicks (rebuild -> buildVariants), keep saved rows and respect the 100-variant limit. A category without the
 * tick renders as before. Also the admin sticky bar (4 px sideways scroll at 1366 px).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { VendorStickyActions } from "../components/vendor-form";
import {
  rebuild, selectedInGroup, startEditor, submittedVariantsEnabled, withAllValues, withoutGroupValues, type SimpleState,
} from "../lib/variant-editor-state";
import { suggestedVariantValues } from "../lib/vendor-variant-suggestions";
import { SIZE_1_TEXT } from "../lib/size-requirement";
import type { ExistingVariant } from "../lib/variant-matrix";

// tsx compiles the components' JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");

const CLOTHES = suggestedVariantValues("Ölçü");
const SHOES = Array.from({ length: 12 }, (_, index) => String(35 + index));
const COLOURS = suggestedVariantValues("Rəng");
const STORE = "store-1";
const empty = (): SimpleState => {
  const start = startEditor([]);
  assert.equal(start.mode, "simple");
  return (start as { state: SimpleState }).state;
};
const must = (result: ReturnType<typeof rebuild>) => { assert.equal(result.ok, true, JSON.stringify(result)); return (result as { state: SimpleState }).state; };

test("SIZE-1 S4: the two button texts are exactly the approved ones", () => {
  assert.equal(SIZE_1_TEXT.selectAll, "Hamısını seç");
  assert.equal(SIZE_1_TEXT.clearSelected, "Seçilənləri sil");
  assert.equal(SIZE_1_TEXT.formHint, "Bu kateqoriyada hər variantın ölçüsü olmalıdır.");
});

test("SIZE-1 S4: group helpers add the missing values once, in order; clear keeps values outside the group", () => {
  assert.deepEqual(withAllValues(["m", "Tək ölçü"], CLOTHES), ["m", "Tək ölçü", "XS", "S", "L", "XL", "XXL", "XXXL"], "m counts as M");
  assert.deepEqual(selectedInGroup(["m", "38", "Tək ölçü"], CLOTHES), ["m"]);
  assert.deepEqual(withoutGroupValues(["XS", "M", "38", "Tək ölçü"], CLOTHES), ["38", "Tək ölçü"]);
  assert.deepEqual(withoutGroupValues(["XS", "M", "38"], CLOTHES, (value) => value === "M"), ["M", "38"], "a kept (not confirmed) value stays");
});

test("SIZE-1 S4: select all creates one row per missing combination, like single clicks (buildVariants)", () => {
  let state = must(rebuild(empty(), { colours: ["Qara"] }, STORE));
  const viaAll = must(rebuild(state, { sizes: withAllValues(state.sizes, CLOTHES) }, STORE));
  let viaClicks = state;
  for (const size of CLOTHES) viaClicks = must(rebuild(viaClicks, { sizes: [...viaClicks.sizes, size] }, STORE));
  assert.deepEqual(viaAll.rows, viaClicks.rows);
  assert.equal(viaAll.rows.length, 7);
  assert.deepEqual(viaAll.rows.map((row) => row.name), CLOTHES.map((size) => `Qara / ${size}`));
  state = must(rebuild(viaAll, { colours: withAllValues(viaAll.colours, COLOURS) }, STORE));
  assert.equal(state.rows.length, COLOURS.length * CLOTHES.length, "every colour x every size");
});

test("SIZE-1 S4: select all keeps saved rows (id, stock, price) and switches nothing off", () => {
  const saved: ExistingVariant[] = [{ id: "v-m", name: "Qara / M", options: { Rəng: "Qara", Ölçü: "M" }, isActive: true, price: "30", sku: "K-M", inventory: [{ quantity: 7, lowStockThreshold: 2 }] }];
  const start = startEditor(saved);
  assert.equal(start.mode, "simple");
  const state = must(rebuild((start as { state: SimpleState }).state, { sizes: withAllValues(["M"], CLOTHES) }, STORE));
  const kept = state.rows.find((row) => row.id === "v-m")!;
  assert.deepEqual({ quantity: kept.quantity, price: kept.price, sku: kept.sku, isActive: kept.isActive }, { quantity: 7, price: 30, sku: "K-M", isActive: true });
  assert.equal(state.rows.length, 7);
  assert.ok(state.rows.every((row) => row.isActive));
});

test("SIZE-1 S4: the 100-variant limit: all colours x clothes is allowed, adding all shoe sizes is refused and changes nothing", () => {
  const state = must(rebuild(empty(), { colours: COLOURS, sizes: CLOTHES }, STORE));
  assert.equal(state.rows.length, 84);
  const refused = rebuild(state, { sizes: withAllValues(state.sizes, SHOES) }, STORE);
  assert.deepEqual(refused, { ok: false, error: "TOO_MANY_VARIANTS" });
  // The editor shows the existing message for this code.
  assert.ok(read("components/vendor-variant-matrix-editor.tsx").includes('code === "TOO_MANY_VARIANTS" ? "Bir məhsul üçün ən çox 100 variant ola bilər. Rəng və ya ölçü sayını azaldın."'));
});

test("SIZE-1 S4: clearing a group removes unsaved rows and switches saved ones off (never dropped)", () => {
  const saved: ExistingVariant[] = [{ id: "v-s", name: "S", options: { Ölçü: "S" }, isActive: true, inventory: [{ quantity: 1, lowStockThreshold: 5 }] }];
  let state = must(rebuild((startEditor(saved) as { state: SimpleState }).state, { sizes: withAllValues(["S"], CLOTHES) }, STORE));
  state = must(rebuild(state, { sizes: withAllValues(state.sizes, ["Tək ölçü"]) }, STORE));
  const cleared = must(rebuild(state, { sizes: withoutGroupValues(state.sizes, CLOTHES) }, STORE));
  assert.deepEqual(cleared.sizes, ["Tək ölçü"]);
  assert.deepEqual(cleared.rows.map((row) => [row.name, row.isActive, row.id ?? null]), [["Tək ölçü", true, null], ["S", false, "v-s"]]);
  // The editor asks the existing confirm for each saved, switched-on value before removing it.
  const editor = read("components/vendor-variant-matrix-editor.tsx");
  assert.match(editor, /const keep = new Set\(selectedInGroup\(list, group\)\.filter\(\(value\) => !confirmRemove\(axis, value\)\)\);/);
  assert.ok(editor.includes("üçün variantlar saytdan gizlədiləcək. Köhnə sifarişlər dəyişməyəcək. Davam edək?"));
});

test("SIZE-1 S4: hidden variantsEnabled: opened by itself with nothing chosen sends false, as before", () => {
  assert.equal(submittedVariantsEnabled({ enabled: false, autoOpened: false, payloadRows: 0 }), false);
  assert.equal(submittedVariantsEnabled({ enabled: true, autoOpened: true, payloadRows: 0 }), false);
  assert.equal(submittedVariantsEnabled({ enabled: true, autoOpened: true, payloadRows: 3 }), true);
  assert.equal(submittedVariantsEnabled({ enabled: true, autoOpened: false, payloadRows: 0 }), true, "opened by hand: as before (the form says to choose)");
});

const render = (initial: ExistingVariant[], requiresSize?: boolean) =>
  renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial, storeId: STORE, ...(requiresSize === undefined ? {} : { requiresSize }) }));
const hidden = (html: string) => /name="variantsEnabled" value="(true|false)"/.exec(html)?.[1];

test("SIZE-1 S4: a category without the tick renders exactly as before", () => {
  for (const html of [render([]), render([], false)]) {
    assert.equal(hidden(html), "false");
    assert.ok(!html.includes(SIZE_1_TEXT.formHint));
    assert.ok(!html.includes("variant-sizes-title"), "block closed");
  }
  assert.equal(render([]), render([], false));
});

test("SIZE-1 S4: size category: block open, Z5, sizes before colours, buttons per group (44 px), hidden flag false", () => {
  const html = render([], true);
  assert.ok(html.includes(SIZE_1_TEXT.formHint));
  assert.ok(html.indexOf("variant-sizes-title") > 0 && html.indexOf("variant-sizes-title") < html.indexOf("variant-colours-title"), "sizes first");
  assert.equal(hidden(html), "false", "nothing chosen yet: the form saves as before");
  for (const label of ["Geyim ölçüləri", "Ayaqqabı ölçüləri", "Rənglər"]) {
    assert.ok(html.includes(`aria-label="${label}: Hamısını seç"`), label);
    assert.ok(html.includes(`aria-label="${label}: Seçilənləri sil"`), label);
  }
  assert.ok(!html.includes('aria-label="Tək ölçü: Hamısını seç"'), "no buttons for a one-value group");
  const buttons = html.match(/<button[^>]*aria-label="[^"]*: (Hamısını seç|Seçilənləri sil)"[^>]*>/g) ?? [];
  assert.equal(buttons.length, 6);
  for (const button of buttons) assert.match(button, /min-h-11/);
  // Nothing selected: "Hamısını seç" on, "Seçilənləri sil" off.
  assert.ok(buttons.filter((button) => button.includes("Seçilənləri sil")).every((button) => / disabled=""/.test(button)));
});

test("SIZE-1 S4: a product with saved variants in a size category keeps its own state (no auto-open change)", () => {
  const saved: ExistingVariant[] = [{ id: "v1", name: "Qara", options: { Rəng: "Qara" }, isActive: true, inventory: [{ quantity: 1, lowStockThreshold: 5 }] }];
  const html = render(saved, true);
  assert.equal(hidden(html), "true");
  assert.ok(html.includes(SIZE_1_TEXT.formHint));
});

test("SIZE-1 S4: forms pass the tick; admin sticky bar has no xl pull, the seller one is unchanged", () => {
  for (const path of ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"]) {
    const source = read(path);
    assert.match(source, /requiresSize=\{categoryIdRequiresSize\(/, path);
    assert.match(source, /<VendorStickyActions admin=\{Boolean\(admin\)\} status=/, path);
  }
  // children as an argument (lint); the cast only drops the required-children prop type for createElement.
  const Sticky = VendorStickyActions as unknown as (props: { admin?: boolean }) => React.ReactElement;
  const seller = renderToStaticMarkup(createElement(Sticky, {}, "x"));
  const admin = renderToStaticMarkup(createElement(Sticky, { admin: true }, "x"));
  assert.match(seller, /sm:-mx-7 sm:px-7 lg:-mx-9 lg:px-9 xl:-mx-10 xl:px-10/);
  assert.ok(!admin.includes("xl:"), "admin <main> stops at lg:p-9");
  assert.match(admin, /lg:-mx-9 lg:px-9/);
  assert.match(read("components/admin-shell.tsx"), /<main className="mx-auto max-w-\[1600px\] p-4 sm:p-7 lg:p-9">/);
});
