/**
 * CUSTOMER-GALLERY-2 commit 1: pure helpers (lib/product-variant-display.ts) for the colour row with the main-product
 * card first, the deselect rule, the start selection and the gallery choice. No UI change in this commit.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { chooseOption, colourAxisName, colourCards, galleryFor, initialSelection, variantAxes, variantOfSelection, variantValueOf, type StockVariant } from "../lib/product-variant-display";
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

test("VARIANTS-FIX-2: the colour row has only real colours; no colour group: no row", () => {
  const row = colourCards({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "36" } })!;
  assert.deepEqual(row.map((card) => [card.value, card.image, card.selected, card.disabled]), [["Qara", "/img/Qara.png", false, false], ["Ağ", "/img/Ağ.png", true, false], ["Yaşıl", "/img/Yaşıl.png", false, true]]);
  const sizesOnly = [{ id: "s", name: "S", options: { Ölçü: "S" }, isActive: true, images: [], available: 1 }];
  assert.equal(colourCards({ variants: sizesOnly, axes: variantAxes(sizesOnly), selection: {} }), null);
  assert.equal(colourAxisName(variantAxes(sizesOnly)), null);
});

test("VARIANTS-FIX-2: the page opens with the first colour in stock; the size is the buyer's tap", () => {
  assert.deepEqual(initialSelection(axes, variants), { Rəng: "Qara", Ölçü: "" });
  assert.deepEqual(initialSelection(oneAxes, one), { Rəng: "Qara", Ölçü: "" });
  const sizesOnly = [{ id: "s", name: "S", options: { Ölçü: "S" }, isActive: true, images: [], available: 1 }];
  assert.deepEqual(initialSelection(variantAxes(sizesOnly), sizesOnly), { Ölçü: "S" }, "no colour group: as before");
  assert.deepEqual(initialSelection(axes, []), { Rəng: "", Ölçü: "" });
});

test("tapping the chosen colour again keeps it (the button never goes grey by a second tap)", () => {
  assert.deepEqual(chooseOption({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "41" }, axis: "Rəng", value: "Ağ" }), { Rəng: "Ağ", Ölçü: "41" });
});

test("any other pick is today's choose() rule exactly", () => {
  const starts: Array<Record<string, string>> = [{ Rəng: "", Ölçü: "35" }, { Rəng: "Qara", Ölçü: "40" }, { Rəng: "Ağ", Ölçü: "41" }, { Rəng: "Yaşıl", Ölçü: "" }];
  for (const start of starts) for (const axis of axes) for (const value of axis.values) {
    assert.deepEqual(filled(chooseOption({ variants, axes, selection: start, axis: axis.name, value })), filled(baseChoose(variants, axes, start, axis.name, value)), `${JSON.stringify(start)} ${axis.name}=${value}`);
  }
  const source = showAt(BASE, "components/product-variant-purchase.tsx");
  assert.ok(source.includes("for (const other of axes) if (other.name !== axis && next[other.name] && !variants.some(variant => variant.isActive && variant.available > 0 && matching(variant, next))) delete next[other.name];"), "baseChoose mirrors BASE");
});

test("gallery: the main photos until the first pick, then the chosen colour's photos", () => {
  const productImages = ["/main.png"];
  const gallery = (selection: Record<string, string>, buyerPicked: boolean) => galleryFor({ variants, axes, selection, selectedVariant: variantOfSelection(variants, axes, selection), productImages, buyerPicked });
  assert.deepEqual(gallery({ Rəng: "Qara", Ölçü: "" }, false), { images: ["/main.png"], key: "product-images" });
  assert.deepEqual(gallery({ Rəng: "Ağ", Ölçü: "36" }, true), { images: ["/img/Ağ.png"], key: "Ağ-36" });
  assert.deepEqual(gallery({ Rəng: "Ağ", Ölçü: "" }, true), { images: ["/img/Ağ.png"], key: "partial:Ağ-35" });
});

test("scope: only the helper file and this test", () => {
  const expected = ["lib/product-variant-display.ts", "scripts/customer-gallery-2-helpers.test.ts"];
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
});
