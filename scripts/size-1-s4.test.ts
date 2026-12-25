/**
 * SIZE-1 S4: the shared option block (seller + admin forms) in a size category. VARIANTS-UX-1 replaced the screen: a new
 * product in a size category shows the steps at once, with the sizes first, and the one-tap ranges took the place of
 * "Hamısını seç" / "Seçilənləri sil" (owner D10). What stayed from SIZE-1: rows are built like single taps, saved rows are
 * kept, the 100 limit. PRODUCT-FORM-SIMPLE-1 took the question away: the steps are always there. Also the admin sticky bar (4 px sideways scroll at 1366 px).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { VendorStickyActions } from "../components/vendor-form";
import { rebuild, startEditor, type SimpleState } from "../lib/variant-editor-state";
import { sizesOfType, withRange } from "../lib/variant-size-sets";
import { suggestedVariantValues } from "../lib/vendor-variant-suggestions";
import { SIZE_1_TEXT } from "../lib/size-requirement";
import type { ExistingVariant } from "../lib/variant-matrix";
import { VARIANTS_UX_TEXT as T } from "../lib/variants-ux-text";

// tsx compiles the components' JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;
const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");

const CLOTHES = [...sizesOfType("letters")];
const COLOURS = suggestedVariantValues("Rəng");
const STORE = "store-1";
const empty = (): SimpleState => {
  const start = startEditor([]);
  assert.equal(start.mode, "simple");
  return (start as { state: SimpleState }).state;
};
const must = (result: ReturnType<typeof rebuild>) => { assert.equal(result.ok, true, JSON.stringify(result)); return (result as { state: SimpleState }).state; };

test("SIZE-1 S4: hint Z5 is exactly the approved text (advanced form; the new steps ask for the size themselves)", () => {
  assert.equal(SIZE_1_TEXT.formHint, "Bu kateqoriyada hər variantın ölçüsü olmalıdır.");
});

test("SIZE-1 S4: a range creates one row per missing combination, like single taps (buildVariants)", () => {
  let state = must(rebuild(empty(), { colours: ["Qara"] }, STORE));
  const viaRange = must(rebuild(state, { sizes: withRange(state.sizes, "letters", "XS", "XXXL") }, STORE));
  let viaTaps = state;
  for (const size of CLOTHES) viaTaps = must(rebuild(viaTaps, { sizes: [...viaTaps.sizes, size] }, STORE));
  assert.deepEqual(viaRange.rows, viaTaps.rows);
  assert.deepEqual(viaRange.rows.map((row) => row.name), CLOTHES.map((size) => `Qara / ${size}`));
  state = must(rebuild(viaRange, { colours: COLOURS }, STORE));
  assert.equal(state.rows.length, CLOTHES.length + COLOURS.length - 1, "VARIANTS-FIX-2: a new colour chooses its own sizes");
  assert.equal(must(rebuild(state, { sizes: CLOTHES }, STORE)).rows.length, COLOURS.length * CLOTHES.length, "every colour x every size");
});

test("SIZE-1 S4: a range keeps saved rows (id, stock, price) and switches nothing off", () => {
  const saved: ExistingVariant[] = [{ id: "v-m", name: "Qara / M", options: { Rəng: "Qara", Ölçü: "M" }, isActive: true, price: "30", sku: "K-M", inventory: [{ quantity: 7, lowStockThreshold: 2 }] }];
  const start = startEditor(saved);
  assert.equal(start.mode, "simple");
  const state = must(rebuild((start as { state: SimpleState }).state, { sizes: withRange(["M"], "letters", "XS", "XXXL") }, STORE));
  const kept = state.rows.find((row) => row.id === "v-m")!;
  assert.deepEqual({ quantity: kept.quantity, price: kept.price, sku: kept.sku, isActive: kept.isActive }, { quantity: 7, price: 30, sku: "K-M", isActive: true });
  assert.equal(state.rows.length, 7);
  assert.ok(state.rows.every((row) => row.isActive));
});

test("SIZE-1 S4: the 100-option limit: all colours x clothes is allowed, two more sizes are refused and change nothing", () => {
  const state = must(rebuild(empty(), { colours: COLOURS, sizes: CLOTHES }, STORE));
  assert.equal(state.rows.length, 84);
  assert.deepEqual(rebuild(state, { sizes: [...state.sizes, "36", "38"] }, STORE), { ok: false, error: "TOO_MANY_VARIANTS" });
  assert.ok(read("components/vendor-variant-matrix-editor.tsx").includes('if (result.error === "TOO_MANY_VARIANTS") setNote({ place, colour, text: T.tooMany('), "V27 next to the chips");
});

test("SIZE-1 S4: another size type removes unsaved rows and switches saved ones off (never dropped); the save asks", () => {
  const saved: ExistingVariant[] = [{ id: "v-s", name: "S", options: { Ölçü: "S" }, isActive: true, inventory: [{ quantity: 1, lowStockThreshold: 5 }] }];
  let state = must(rebuild((startEditor(saved) as { state: SimpleState }).state, { sizes: CLOTHES }, STORE));
  state = must(rebuild(state, { sizes: ["Tək ölçü"] }, STORE));
  assert.deepEqual(state.rows.map((row) => [row.name, row.isActive, row.id ?? null]), [["Tək ölçü", true, null], ["S", false, "v-s"]]);
  // VARIANTS-SIMPLE-1 (owner, 2026-12-15): no question per tap any more; scripts/variants-simple-1.test.ts has the one at the save.
  assert.ok(!read("components/vendor-variant-matrix-editor.tsx").includes("window.confirm"));
});

const render = (initial: ExistingVariant[], requiresSize?: boolean, isNew = true) =>
  renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial, storeId: STORE, isNew, ...(requiresSize === undefined ? {} : { requiresSize }) }));
const hidden = (html: string) => /name="variantsEnabled" value="(true|false)"/.exec(html)?.[1];

test("SIZE-1 S4: a category without the tick: nothing chosen = no options, one plain stock", () => {
  for (const html of [render([]), render([], false)]) {
    assert.equal(hidden(html), "false");
    assert.ok(html.includes("options-sizes") && html.includes('name="quantity"'));
  }
  assert.equal(render([]), render([], false));
});

test("SIZE-1 S4: a new product in a size category: the steps at once, colours before sizes, no plain stock, no 'Ölçü yoxdur'", () => {
  const html = render([], true);
  assert.ok(!html.includes('name="quantity"'));
  assert.ok(html.indexOf("options-colours") > 0 && html.indexOf("options-colours") < html.indexOf("options-sizes"), "colours first (VARIANTS-SIMPLE-1)");
  assert.equal(hidden(html), "true", "nothing chosen yet: the form asks for a size (V19) instead of saving a silent 0");
  for (const text of ["S–XL hamısı", "XS–XXXL hamısı", T.sizeTypes.one, T.otherSize]) assert.ok(html.includes(`>${text}</button>`), text);
  assert.ok(!html.includes(T.sizeTypes.none));
  assert.ok(!html.includes("Hamısını seç") && !html.includes("Seçilənləri sil"), "D10");
});

test("SIZE-1 S4: an edited product follows its saved options in a size category (never opened by itself)", () => {
  const saved: ExistingVariant[] = [{ id: "v1", name: "Qara", options: { Rəng: "Qara" }, isActive: true, inventory: [{ quantity: 1, lowStockThreshold: 5 }] }];
  assert.equal(hidden(render(saved, true, false)), "true");
  const without = render([], true, false);
  assert.equal(hidden(without), "false");
  assert.ok(without.includes('name="quantity"'));
});

test("SIZE-1 S4: forms pass the tick; admin sticky bar has no xl pull, the seller one is unchanged", () => {
  for (const path of ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"]) {
    const source = read(path);
    assert.match(source, /requiresSize=\{categoryIdRequiresSize\(/, path);
    assert.match(source, /<VendorStickyActions admin=\{Boolean\(admin\)\} summary=\{[^\n]*?\} status=/, path);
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
