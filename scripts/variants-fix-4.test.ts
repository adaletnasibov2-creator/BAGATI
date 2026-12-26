/**
 * VARIANTS-FIX-4: a saved product with NUMBER sizes opens on the number row also in a clothing category, choosing one more size
 * never drops sizes that do not clash with it, and every list of sizes the seller sees is in the one size order. No database.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantEditor from "../components/vendor-variant-editor";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { hiddenOptions, rebuild, startEditor, type SavedOption, type SimpleState } from "../lib/variant-editor-state";
import { rowFits, sizeChips, sizesKept, sizeTypeFor, withRange, type SizeType } from "../lib/variant-size-sets";
import { VARIANTS_UX_TEXT as T } from "../lib/variants-ux-text";

(globalThis as { React?: unknown }).React = React;
const CLOTHES = "Qadın geyimi", SHOES = "Qadın ayaqqabısı", BAGS = "Çantalar";
const saved = (id: string, colour: string | null, size: string, quantity = 3): SavedOption => ({
  id, name: [colour, size].filter(Boolean).join(" / "), options: { ...(colour ? { Rəng: colour } : {}), Ölçü: size }, isActive: true, sku: null, price: null, discountPrice: null, images: [], inventory: [{ quantity, lowStockThreshold: 5 }],
});
const open = (initial: SavedOption[]): SimpleState => { const start = startEditor(initial); assert.equal(start.mode, "simple"); return (start as { state: SimpleState }).state; };
const change = (state: SimpleState, values: Parameters<typeof rebuild>[1]) => { const result = rebuild(state, values, "store-1"); assert.ok(result.ok); return (result as { state: SimpleState }).state; };

const TYPES: Array<[string, string[], string, SizeType]> = [
  ["clothes with shoe-like numbers", ["37", "36"], CLOTHES, "shoes"],
  ["clothes with a half size", ["36.5", "38"], CLOTHES, "shoes"],
  ["clothes with only half sizes", ["36,5"], CLOTHES, "shoes"],
  ["clothes with bigger numbers", ["44", "48", "50"], CLOTHES, "shoes"],
  ["clothes with heights", ["98", "92"], CLOTHES, "kids"],
  ["clothes with letters", ["M", "S"], CLOTHES, "letters"],
  ["clothes with XXS and 2XL", ["2XL", "XXS"], CLOTHES, "letters"],
  ["a mixed product", ["38", "S"], CLOTHES, "letters"],
  ["clothes with words or ranges only", ["38-40"], CLOTHES, "letters"],
  ["clothes with a range next to a number", ["38-40", "42"], CLOTHES, "shoes"],
  ["one size", ["Tək ölçü"], CLOTHES, "one"],
  ["clothes without a size yet", [], CLOTHES, "letters"],
  ["shoes stay shoes", ["37"], SHOES, "shoes"],
  ["letters in shoes", ["M"], SHOES, "letters"],
  ["children's clothes stay on their number row", ["36"], "Uşaq geyimi", "kids"],
  ["a bag with numbers", ["38", "40"], BAGS, "shoes"],
  ["a bag with heights", ["92", "98"], BAGS, "kids"],
];
for (const [name, sizes, category, wanted] of TYPES) test(`size row from saved sizes: ${name}`, () => {
  assert.equal(sizeTypeFor(sizes, category, false), wanted);
  assert.equal(sizeTypeFor([...sizes].reverse(), category, true), wanted, "the saved order does not matter");
});

test("choosing one more size: sizes of the same kind always stay, only letters and numbers replace each other (D11)", () => {
  for (const [own, added, kept] of [
    [["36", "37"], "38", true], [["36", "37"], "92", true], [["36.5"], "38", true], [["38-40"], "38", true], [["S", "38"], "40", true], [["S", "38"], "M", true],
    [["S", "M"], "L", true], [["XXS"], "S", true], [[], "S", true], [["36", "37"], "36", true],
    [["36", "37"], "S", false], [["S", "M"], "38", false], [["Tək ölçü"], "S", false], [["S"], "Tək ölçü", false],
  ] as Array<[string[], string, boolean]>) assert.deepEqual(sizesKept(own, added), kept ? own : [], `${own} + ${added}`);
  assert.deepEqual(withRange(sizesKept(["36.5", "48"], "36"), "shoes", "36", "38"), ["36.5", "48", "36", "37", "38"], "the one-tap range adds");
});

test("after a replacement the open row stays when it offers the size, else it follows the size", () => {
  assert.equal(rowFits("shoes", "38", CLOTHES, false), true);
  assert.equal(rowFits("letters", "38", CLOTHES, false), false, "38 typed among letters: the number row opens");
  assert.equal(rowFits("shoes", "M", CLOTHES, false), false);
  assert.equal(rowFits("kids", "92", SHOES, false), true);
});

test("the size buttons: every saved size is there, chosen, in the one order", () => {
  const chosen = (type: SizeType, own: string[]) => sizeChips(type, own).filter((item) => item.chosen).map((item) => item.label);
  assert.deepEqual(chosen("shoes", ["48", "36.5", "36"]), ["36", "36.5", "48"]);
  assert.deepEqual(chosen("letters", ["38", "2XL", "S", "XXS"]), ["XXS", "S", "2XL", "38"]);
  assert.deepEqual(sizeChips("shoes", ["36.5"]).slice(0, 4).map((item) => item.label), ["35", "36", "36.5", "37"]);
});

test("the question at the save: sizes in the one order, colours as they were, nothing left out", () => {
  const numbers = [saved("a", null, "36"), saved("b", null, "35"), saved("c", null, "37"), saved("d", null, "36.5")];
  assert.deepEqual(hiddenOptions(change(open(numbers), { sizesOf: { "": [] } }), numbers).map((item) => item.name), ["35", "36", "36.5", "37"]);
  const letters = [saved("a", "Qara", "XL"), saved("b", "Bej", "M"), saved("c", "Qara", "S"), saved("d", "Bej", "XXS"), saved("e", "Bej", "L")];
  assert.deepEqual(hiddenOptions(change(open(letters), { colours: ["Qara"], sizesOf: { qara: ["M"] } }), letters).map((item) => item.name), ["Qara, S", "Qara, XL", "Bej, XXS", "Bej, M", "Bej, L"]);
});

test("the form opens on the right row with every saved size chosen", () => {
  const html = (initial: SavedOption[], categoryName: string) => renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial, storeId: "store-1", isNew: false, categoryName }));
  const pressed = (page: string) => [...page.matchAll(/<button[^>]*aria-pressed="true"[^>]*>(?:<[^>]*>)*([^<]+)/g)].map((match) => match[1]);
  assert.deepEqual(pressed(html([saved("a", null, "37"), saved("b", null, "36"), saved("c", null, "36.5")], CLOTHES)), [T.sizeTypes.shoes, "36", "36.5", "37"]);
  assert.deepEqual(pressed(html([saved("a", null, "M"), saved("b", null, "S")], CLOTHES)), [T.sizeTypes.letters, "S", "M"]);
  assert.deepEqual(pressed(html([saved("a", null, "38"), saved("b", null, "S")], CLOTHES)), [T.sizeTypes.letters, "S", "38"]);
});

test("the older form (memory, material) lists its sizes in the one order too, and sends the same options", () => {
  const initial = [["m1", "38"], ["m2", "36"], ["m3", "36.5"]].map(([id, size]) => ({ ...saved(id, null, size), options: { Ölçü: size, Material: "Pambıq" } }));
  const page = renderToStaticMarkup(createElement(VendorVariantEditor, { initial, storeId: "store-1" }));
  assert.deepEqual([...page.matchAll(/aria-label="([\d.]+) seçimini sil"/g)].map((match) => match[1]), ["36", "36.5", "38"]);
  assert.deepEqual([...page.matchAll(/Ölçü: ([\d.]+) \/ Material/g)].map((match) => match[1]), ["36", "36.5", "38"]);
  const sent = JSON.parse(page.match(/name="variants" value="([^"]*)"/)![1].replaceAll("&quot;", '"')) as Array<{ id: string }>;
  assert.deepEqual(sent.map((row) => row.id), ["m2", "m3", "m1"]);
});

test("the form uses these rules for a tap, a typed size and a range", () => {
  const source = readFileSync("components/vendor-variant-matrix-editor.tsx", "utf8");
  assert.match(source, /applySizes\(colour, \[\.\.\.sizesKept\(own, result\.value\), result\.value\]\)/);
  assert.match(source, /withRange\(sizesKept\(own, first\), open, first, last, kidsShoes\)/);
});
