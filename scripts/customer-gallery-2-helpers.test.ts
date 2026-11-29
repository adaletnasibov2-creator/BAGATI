/**
 * CUSTOMER-GALLERY-2 commit 1: pure helpers (lib/product-variant-display.ts) for the colour row with the main-product
 * card first, the deselect rule, the start selection and the gallery choice. No UI change in this commit.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { chooseOption, colourAxisName, colourRow, galleryFor, initialSelection, showsVariantPhotos, variantAxes, variantValueOf, type StockVariant } from "../lib/product-variant-display";
import { changedFiles, git, showAt } from "./admin-products-1-scan";

const BASE = "f9d6ce9";
const TASK = git("log", "--format=%H", "--grep=^CUSTOMER-GALLERY-2 helpers:", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const v = (id: string, colour: string, size: string, available: number, extra: Partial<StockVariant> = {}): StockVariant => ({ id, name: `${colour} / ${size}`, options: { Rəng: colour, Ölçü: size }, isActive: true, images: [`/img/${colour}.png`], available, ...extra });
// 3 colours x shoe sizes; 41 sold out only in Qara; 46 sold out everywhere; Yaşıl has no stock.
const sizes = Array.from({ length: 12 }, (_, i) => String(35 + i));
const variants: StockVariant[] = ["Qara", "Ağ", "Yaşıl"].flatMap((colour) => sizes.map((size) => v(`${colour}-${size}`, colour, size, colour === "Yaşıl" || size === "46" || (colour === "Qara" && size === "41") ? 0 : 2)));
const axes = variantAxes(variants);
// The owner's case: ONE colour (Qara) and sizes XL, L.
const one: StockVariant[] = [v("q-xl", "Qara", "XL", 3), v("q-l", "Qara", "L", 3)];
const oneAxes = variantAxes(one);

/** choose() exactly as written in components/product-variant-purchase.tsx at BASE, for comparison. */
function baseChoose(list: StockVariant[], groups: typeof axes, selection: Record<string, string>, axis: string, value: string) {
  const matching = (variant: StockVariant, selected: Record<string, string>) => groups.every((group) => !selected[group.name] || variantValueOf(variant, group.name) === selected[group.name]);
  const next: Record<string, string> = { ...selection, [axis]: value };
  for (const other of groups) if (other.name !== axis && next[other.name] && !list.some((variant) => variant.isActive && variant.available > 0 && matching(variant, next))) delete next[other.name];
  return next;
}
const filled = (selection: Record<string, string>) => Object.fromEntries(Object.entries(selection).filter(([, value]) => value));

test("colour row: the main-product card is always first (main photo), selected while no colour is chosen, never disabled", () => {
  const row = colourRow({ variants, axes, selection: { Rəng: "", Ölçü: "36" }, productImages: ["/main.png", "/main-2.png"] })!;
  assert.deepEqual(row.map((card) => [card.kind, card.value, card.image, card.selected, card.disabled]), [
    ["main", "", "/main.png", true, false],
    ["colour", "Qara", "/img/Qara.png", false, false],
    ["colour", "Ağ", "/img/Ağ.png", false, false],
    ["colour", "Yaşıl", "/img/Yaşıl.png", false, true],
  ]);
  const picked = colourRow({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "36" }, productImages: ["/main.png"] })!;
  assert.deepEqual(picked.map((card) => card.selected), [false, false, true, false], "picking a colour moves the selection off the main card");
  assert.equal(colourRow({ variants, axes, selection: {}, productImages: [] })![0].image, null, "no main photo: the main card uses the plain look");
});

test("one colour: still the main card + that colour; no colour group: no row", () => {
  const row = colourRow({ variants: one, axes: oneAxes, selection: initialSelection(oneAxes, one[0]), productImages: ["/main.png"] })!;
  assert.deepEqual(row.map((card) => [card.kind, card.value, card.selected]), [["main", "", true], ["colour", "Qara", false]]);
  const sizesOnly = [{ id: "s", name: "S", options: { Ölçü: "S" }, isActive: true, images: [], available: 1 }];
  assert.equal(colourRow({ variants: sizesOnly, axes: variantAxes(sizesOnly), selection: {}, productImages: ["/m.png"] }), null);
  assert.equal(colourAxisName(variantAxes(sizesOnly)), null);
});

test("start: no colour chosen (main card); other groups keep today's start value", () => {
  assert.deepEqual(initialSelection(axes, variants[0]), { Rəng: "", Ölçü: "35" });
  assert.deepEqual(initialSelection(oneAxes, one[0]), { Rəng: "", Ölçü: "XL" });
  const sizesOnly = [{ id: "s", name: "S", options: { Ölçü: "S" }, isActive: true, images: [] }];
  assert.deepEqual(initialSelection(variantAxes(sizesOnly), sizesOnly[0]), { Ölçü: "S" }, "no colour group: as before");
  assert.deepEqual(initialSelection(axes, undefined), { Rəng: "", Ölçü: "" });
});

test("deselect: the main card or tapping the chosen colour again clears the colour; a size that still exists stays", () => {
  assert.deepEqual(chooseOption({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "41" }, axis: "Rəng", value: "" }), { Rəng: "", Ölçü: "41" }, "main card");
  assert.deepEqual(chooseOption({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "41" }, axis: "Rəng", value: "Ağ" }), { Rəng: "", Ölçü: "41" }, "same colour again");
  assert.deepEqual(chooseOption({ variants: one, axes: oneAxes, selection: { Rəng: "Qara", Ölçü: "L" }, axis: "Rəng", value: "Qara" }), { Rəng: "", Ölçü: "L" });
  // A size tap never toggles off (only colours deselect).
  assert.deepEqual(chooseOption({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "41" }, axis: "Ölçü", value: "41" }), { Rəng: "Ağ", Ölçü: "41" });
});

test("deselect clears a size that no longer fits any colour", () => {
  // Only Qara has stock in size 37 here; Qara is then sold out in 37 -> back to main clears 37.
  const list = [v("q37", "Qara", "37", 0), v("a37", "Ağ", "37", 0), v("q38", "Qara", "38", 1)];
  const groups = variantAxes(list);
  assert.deepEqual(chooseOption({ variants: list, axes: groups, selection: { Rəng: "Qara", Ölçü: "37" }, axis: "Rəng", value: "" }), { Rəng: "", Ölçü: "" });
});

test("any other pick is today's choose() rule exactly", () => {
  const starts: Array<Record<string, string>> = [{ Rəng: "", Ölçü: "35" }, { Rəng: "Qara", Ölçü: "40" }, { Rəng: "Ağ", Ölçü: "41" }, { Rəng: "Yaşıl", Ölçü: "" }];
  for (const start of starts) for (const axis of axes) for (const value of axis.values) {
    if (axis.name === "Rəng" && start.Rəng === value) continue; // the new deselect case, tested above
    assert.deepEqual(filled(chooseOption({ variants, axes, selection: start, axis: axis.name, value })), filled(baseChoose(variants, axes, start, axis.name, value)), `${JSON.stringify(start)} ${axis.name}=${value}`);
  }
  const source = showAt(BASE, "components/product-variant-purchase.tsx");
  assert.ok(source.includes("for (const other of axes) if (other.name !== axis && next[other.name] && !variants.some(variant => variant.isActive && variant.available > 0 && matching(variant, next))) delete next[other.name];"), "baseChoose mirrors BASE");
});

test("gallery: main photos while no colour is chosen; the colour's photos once chosen; back to main again", () => {
  const productImages = ["/main.png"];
  const gallery = (selection: Record<string, string>) => {
    const complete = axes.every((axis) => selection[axis.name]);
    const selectedVariant = complete ? variants.find((variant) => axes.every((axis) => variantValueOf(variant, axis.name) === selection[axis.name])) ?? null : null;
    return galleryFor({ variants, axes, selection, selectedVariant, productImages, buyerPicked: showsVariantPhotos(axes, selection, true) });
  };
  assert.deepEqual(gallery({ Rəng: "", Ölçü: "36" }), { images: ["/main.png"], key: "product-images" });
  assert.deepEqual(gallery({ Rəng: "Ağ", Ölçü: "36" }), { images: ["/img/Ağ.png"], key: "Ağ-36" });
  assert.deepEqual(gallery({ Rəng: "Ağ", Ölçü: "" }), { images: ["/img/Ağ.png"], key: "partial:Ağ-35" });
  assert.deepEqual(gallery(chooseOption({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "36" }, axis: "Rəng", value: "" })), { images: ["/main.png"], key: "product-images" }, "back to main");
  const sizesOnly = [{ name: "Ölçü", values: ["S"] }];
  assert.equal(showsVariantPhotos(sizesOnly, { Ölçü: "S" }, false), false, "no colour group: GALLERY-1 rule (after the first pick)");
  assert.equal(showsVariantPhotos(sizesOnly, { Ölçü: "S" }, true), true);
});

test("scope: only the helper file and this test", () => {
  const expected = ["lib/product-variant-display.ts", "scripts/customer-gallery-2-helpers.test.ts"];
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
});
