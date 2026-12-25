/**
 * VARIANTS-FIX-2 commit 1 (owner decisions 2026-12-25): the buyer can always buy what is in stock. The first colour in stock is
 * chosen when the page opens, only that colour's sizes are shown, an option a colour does not have is not asked for, and a
 * sold-out product says so. Every product shape of the report is walked tap by tap with the page's own rules.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chipState, chooseOption, colourCards, firstMissingAxis, initialSelection, shownValues, variantAxes, variantOfSelection, type StockVariant } from "../lib/product-variant-display";

const v = (options: Record<string, string>, available = 3): StockVariant => ({ id: JSON.stringify(options), name: Object.values(options).join(" / "), options, isActive: true, images: [], available });
const qara = { Rəng: "Qara" }, bej = { Rəng: "Bej" }, qehveyi = { Rəng: "Qəhvəyi" };

/** Opens the page, then follows every button that is not disabled: what can be put in the cart, and from which state. */
function walk(variants: StockVariant[]) {
  const axes = variantAxes(variants), start = initialSelection(axes, variants);
  const chosen = (selection: Record<string, string>) => { const found = variantOfSelection(variants, axes, selection); return found && found.available > 0 ? found.name : null; };
  const seen = new Map([[JSON.stringify(start), start]]), queue = [start], buyable = new Set<string>(), stuck: string[] = [];
  while (queue.length) {
    const selection = queue.shift()!, name = chosen(selection);
    if (name) buyable.add(name);
    else if (firstMissingAxis(variants, axes, selection) === null) stuck.push(JSON.stringify(selection));
    axes.forEach((axis, axisIndex) => {
      for (const value of shownValues({ variants, axes, axisIndex, selection })) {
        if (chipState({ variants, axes, axisIndex, value, selection }).disabled) continue;
        const next = chooseOption({ variants, axes, selection, axis: axis.name, value }), key = JSON.stringify(next);
        if (!seen.has(key)) { seen.set(key, next); queue.push(next); }
      }
    });
  }
  return { axes, start, opens: chosen(start), buyable: [...buyable].sort(), stuck };
}

const SHAPES: Array<[string, StockVariant[], string | null]> = [
  ["the owner's product: three colours, no size", [v(qara), v(bej), v(qehveyi)], "Qara"],
  ["first colour sold out: the next one is chosen", [v(qara, 0), v(bej)], "Bej"],
  ["one colour with one size needs no tap", [v({ ...qara, Ölçü: "Tək ölçü" })], "Qara / Tək ölçü"],
  ["one colour, S and M: the size is the buyer's tap", [v({ ...qara, Ölçü: "S" }), v({ ...qara, Ölçü: "M" })], null],
  ["each colour has its own sizes", [v({ ...qara, Ölçü: "S" }), v({ ...qara, Ölçü: "M" }), v({ ...bej, Ölçü: "XL" }), v({ ...bej, Ölçü: "XXL" })], null],
  ["only sizes: as before", [v({ Ölçü: "S" }), v({ Ölçü: "M" })], "S"],
  ["uneven: Bej has no size", [v({ ...qara, Ölçü: "S" }), v({ ...qara, Ölçü: "M" }), v(bej)], null],
  ["uneven: a size without a colour", [v({ ...qara, Ölçü: "S" }), v({ Ölçü: "M" })], null],
  ["uneven: the same colour with and without a size", [v(bej), v({ ...bej, Ölçü: "S" })], "Bej"],
  ["two spellings of the option name", [v(qara), v({ Color: "Bej" })], "Qara"],
  ["colour, size and material", [v({ ...qara, Ölçü: "S", Material: "Pambıq" }), v({ ...qara, Ölçü: "M", Material: "İpək" }), v({ ...bej, Ölçü: "M", Material: "Pambıq" })], null],
];

for (const [name, variants, opens] of SHAPES) test(`everything in stock can be bought: ${name}`, () => {
  const result = walk(variants);
  assert.equal(result.opens, opens);
  assert.deepEqual(result.buyable, variants.filter((variant) => variant.available > 0).map((variant) => variant.name).sort());
  assert.deepEqual(result.stuck, [], "never a grey button without a group to tap");
});

test("only the chosen colour's sizes are shown; a colour without sizes shows none; a sold-out size stays, struck", () => {
  const variants = [v({ ...qara, Ölçü: "S" }), v({ ...qara, Ölçü: "M" }, 0), v({ ...bej, Ölçü: "XL" }), v(qehveyi)], axes = variantAxes(variants);
  const sizes = (colour: string) => shownValues({ variants, axes, axisIndex: 1, selection: { Rəng: colour, Ölçü: "" } });
  assert.deepEqual([sizes("Qara"), sizes("Bej"), sizes("Qəhvəyi")], [["S", "M"], ["XL"], []]);
  assert.equal(chipState({ variants, axes, axisIndex: 1, value: "M", selection: { Rəng: "Qara", Ölçü: "" } }).disabled, true);
  assert.deepEqual(colourCards({ variants, axes, selection: { Rəng: "Qara", Ölçü: "" } })!.map((card) => card.value), ["Qara", "Bej", "Qəhvəyi"]);
});

test("tapping a size never takes the chosen colour away", () => {
  const variants = SHAPES.at(-1)![1], axes = variantAxes(variants);
  assert.deepEqual(chooseOption({ variants, axes, selection: { Rəng: "Qara", Ölçü: "S", Material: "Pambıq" }, axis: "Ölçü", value: "M" }), { Rəng: "Qara", Ölçü: "M", Material: "İpək" });
});

test("everything sold out: nothing is chosen, and the page says Tükənib", () => {
  const variants = [v(qara, 0), v(bej, 0)];
  assert.deepEqual(initialSelection(variantAxes(variants), variants), { Rəng: "" });
  const box = readFileSync("components/product-variant-purchase.tsx", "utf8");
  assert.ok(box.includes('const stockText = allSoldOut ? "Tükənib" : hasVariants && missingAxis !== null ? T3.choose(axes[missingAxis].name)'));
  assert.ok(box.includes("disabled={allSoldOut || (missingAxis === null && !canAdd)}"));
  assert.ok(!box.includes("colourRow") && !box.includes('kind === "main"'), "no card that is not a colour");
});
