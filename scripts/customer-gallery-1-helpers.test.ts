/**
 * CUSTOMER-GALLERY-1 commit 1: pure helpers for the customer product page (lib/product-variant-display.ts):
 * option-button state (same rule as today), colour cards, gallery choice before / after the buyer picks, the first missing
 * group for the phone buy bar. No UI change in this commit.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { chipState, colourCards, firstMissingAxis, galleryFor, revealsVariantPhotos, variantAxes, variantValueOf, type StockVariant } from "../lib/product-variant-display";
import { changedFiles, git, showAt } from "./admin-products-1-scan";

const BASE = "297f516";
const TASK = git("log", "--format=%H", "--grep=^CUSTOMER-GALLERY-1 helpers:", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const v = (id: string, colour: string, size: string, available: number, extra: Partial<StockVariant> = {}): StockVariant => ({ id, name: `${colour} / ${size}`, options: { Rəng: colour, Ölçü: size }, isActive: true, images: [`/img/${colour}.png`], available, ...extra });
// 3 colours x shoe sizes; 41 sold out only in Qara; 46 sold out in every colour; Yaşıl has no stock at all.
const sizes = Array.from({ length: 12 }, (_, i) => String(35 + i));
const variants: StockVariant[] = ["Qara", "Ağ", "Yaşıl"].flatMap((colour) => sizes.map((size) => v(`${colour}-${size}`, colour, size, colour === "Yaşıl" || size === "46" || (colour === "Qara" && size === "41") ? 0 : 2)));
const axes = variantAxes(variants);

/** The rule exactly as written in components/product-variant-purchase.tsx at BASE (line 149), for comparison. */
function todayRule(axisIndex: number, value: string, selection: Record<string, string>) {
  const axis = axes[axisIndex];
  return variants.some((variant) => variant.isActive && variant.available > 0 && variantValueOf(variant, axis.name) === value && axes.slice(0, axisIndex).every((previous) => !selection[previous.name] || variantValueOf(variant, previous.name) === selection[previous.name]));
}

test("chipState: 'available' is today's rule for every value under several selections; disabled = sold out and not chosen", () => {
  const source = showAt(BASE, "components/product-variant-purchase.tsx");
  assert.ok(source.includes("const available = variants.some(variant => variant.isActive && variant.available > 0 && valueOf(variant, axis.name) === value && axes.slice(0, axisIndex).every(previous => !selection[previous.name] || valueOf(variant, previous.name) === selection[previous.name]));"));
  const selections: Array<Record<string, string>> = [{}, { Rəng: "Qara" }, { Rəng: "Ağ", Ölçü: "41" }, { Rəng: "Yaşıl" }, { Rəng: "Qara", Ölçü: "41" }];
  for (const selection of selections) {
    for (const [axisIndex, axis] of axes.entries()) for (const value of axis.values) {
      const state = chipState({ variants, axes, axisIndex, value, selection });
      assert.equal(state.available, todayRule(axisIndex, value, selection), `${JSON.stringify(selection)} ${axis.name}=${value}`);
      assert.equal(state.soldOut, !state.available);
      assert.equal(state.selected, selection[axis.name] === value);
      assert.equal(state.disabled, !state.available && !state.selected);
    }
  }
});

test("sold out only in the chosen colour vs in every colour", () => {
  const sizeIndex = axes.findIndex((axis) => axis.name === "Ölçü");
  const qara41 = chipState({ variants, axes, axisIndex: sizeIndex, value: "41", selection: { Rəng: "Qara" } });
  const ag41 = chipState({ variants, axes, axisIndex: sizeIndex, value: "41", selection: { Rəng: "Ağ" } });
  const any46 = chipState({ variants, axes, axisIndex: sizeIndex, value: "46", selection: {} });
  assert.deepEqual([qara41.soldOut, ag41.soldOut, any46.soldOut], [true, false, true]);
  const chosenSoldOut = chipState({ variants, axes, axisIndex: sizeIndex, value: "41", selection: { Rəng: "Qara", Ölçü: "41" } });
  assert.deepEqual(chosenSoldOut, { available: false, selected: true, soldOut: true, disabled: false }, "the current choice stays selectable");
});

test("colour cards: one per colour (colour group first), first photo, sold-out colour kept visible and flagged; null without colours", () => {
  const cards = colourCards({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "36" } })!;
  assert.deepEqual(cards.map((card) => [card.value, card.image, card.selected, card.soldOut, card.disabled]), [
    ["Qara", "/img/Qara.png", false, false, false],
    ["Ağ", "/img/Ağ.png", true, false, false],
    ["Yaşıl", "/img/Yaşıl.png", false, true, true],
  ]);
  const noPhotos = colourCards({ variants: [v("a", "Qara", "S", 1, { images: [] })], axes: variantAxes([v("a", "Qara", "S", 1, { images: [] })]), selection: {} })!;
  assert.equal(noPhotos[0].image, null, "no photo -> plain chip look");
  const inactiveFirst = [v("off", "Mavi", "S", 0, { isActive: false, images: ["/off.png"] }), v("on", "Mavi", "M", 1, { images: ["/on.png"] })];
  assert.equal(colourCards({ variants: inactiveFirst, axes: variantAxes(inactiveFirst), selection: {} })![0].image, "/on.png", "an active variant's photo first");
  const sizesOnly = [{ id: "s", name: "S", options: { Ölçü: "S" }, isActive: true, images: [], available: 1 }];
  assert.equal(colourCards({ variants: sizesOnly, axes: variantAxes(sizesOnly), selection: {} }), null);
});

test("gallery: on opening the MAIN photos; after the buyer picks, variant photos as before; no main photos -> as before", () => {
  const selectedVariant = variants.find((variant) => variant.id === "Ağ-36")!;
  const base = { variants, axes, selection: { Rəng: "Ağ", Ölçü: "36" }, selectedVariant, productImages: ["/main.png"] };
  assert.deepEqual(galleryFor({ ...base, buyerPicked: false }), { images: ["/main.png"], key: "product-images" });
  assert.deepEqual(galleryFor({ ...base, buyerPicked: true }), { images: ["/img/Ağ.png"], key: "Ağ-36" });
  assert.deepEqual(galleryFor(base), galleryFor({ ...base, buyerPicked: true }), "default = today's behaviour");
  assert.deepEqual(galleryFor({ ...base, productImages: [], buyerPicked: false }), { images: ["/img/Ağ.png"], key: "Ağ-36" }, "no main photo: show the variant's");
});

test("which pick reveals variant photos; first missing group for the buy bar", () => {
  assert.equal(revealsVariantPhotos(axes, "Rəng"), true);
  assert.equal(revealsVariantPhotos(axes, "Ölçü"), false, "a size alone keeps the main photos while a colour group exists");
  const sizesOnlyAxes = [{ name: "Ölçü", values: ["S"] }];
  assert.equal(revealsVariantPhotos(sizesOnlyAxes, "Ölçü"), true, "no colour group: any pick");
  assert.equal(firstMissingAxis(axes, { Rəng: "Qara", Ölçü: "" }), 1);
  assert.equal(firstMissingAxis(axes, {}), 0);
  assert.equal(firstMissingAxis(axes, { Rəng: "Qara", Ölçü: "41" }), null);
});

test("scope: only the helper file and this test; no UI change yet", () => {
  const expected = ["lib/product-variant-display.ts", "scripts/customer-gallery-1-helpers.test.ts"];
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
});
