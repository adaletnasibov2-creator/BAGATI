import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanOptionValue, normaliseColourValue, normaliseSizeValue, ONE_SIZE_VALUE } from "@/lib/size-values";
import { suggestedVariantValues } from "@/lib/vendor-variant-suggestions";

const size = (raw: unknown) => normaliseSizeValue(raw).value;
const known = (raw: unknown) => normaliseSizeValue(raw).known;

test("letter sizes: any case and spaces -> XS ... XXXL; D3: 2XL -> XXL, 3XL -> XXXL", () => {
  for (const value of ["XS", "S", "M", "L", "XL", "XXL", "XXXL"]) {
    assert.deepEqual(normaliseSizeValue(` ${value.toLowerCase()} `), { value, known: true });
    assert.equal(size(value), value);
  }
  assert.equal(size("Xl"), "XL");
  assert.deepEqual(["2xl", "2XL", "3xl", "3XL"].map(size), ["XXL", "XXL", "XXXL", "XXXL"]);
});

test("every size the product editor offers stays unchanged and known", () => {
  for (const value of [...suggestedVariantValues("Ölçü"), ...Array.from({ length: 12 }, (_, index) => String(35 + index)), "Tək ölçü"]) {
    assert.deepEqual(normaliseSizeValue(value), { value, known: true });
  }
});

test("one size: every spelling, also without Azerbaijani letters and in capitals", () => {
  for (const raw of ["Tək ölçü", "tək ölçü", "TƏK ÖLÇÜ", "tek olcu", "Tek  Olcu", "one size", "ONE SIZE", "One Size"]) assert.deepEqual(normaliseSizeValue(raw), { value: ONE_SIZE_VALUE, known: true }, raw);
});

test("numbers of 1-3 digits stay text (never a number), also when the cell is a number", () => {
  assert.deepEqual(normaliseSizeValue(38), { value: "38", known: true });
  assert.deepEqual(["38", "42", "104", "8"].map(known), [true, true, true, true]);
});

test("D3: anything else is kept exactly as written and reported as unknown (warning I8, never refused)", () => {
  for (const raw of ["XXS", "xxs", "4XL", "42-44", "S/M", "Medium", "36.5", "200x220", "1234", "М"]) assert.deepEqual(normaliseSizeValue(raw), { value: raw, known: false }, raw);
});

test("empty cells and dashes mean no value", () => {
  for (const raw of ["", "   ", "-", "—", "–", "--", null, undefined]) {
    assert.equal(cleanOptionValue(raw), "");
    assert.equal(size(raw), "");
    assert.equal(normaliseColourValue(raw), "");
  }
});

test("colours: the editor's presets in any spelling; else only the first letter changes (az rules)", () => {
  for (const colour of suggestedVariantValues("Rəng")) {
    assert.equal(normaliseColourValue(colour), colour);
    assert.equal(normaliseColourValue(colour.toLocaleLowerCase("az-AZ")), colour);
    assert.equal(normaliseColourValue(colour.toLocaleUpperCase("az-AZ")), colour);
  }
  assert.deepEqual(["qirmizi", "yasil", "ag", "qehveyi"].map(normaliseColourValue), ["Qırmızı", "Yaşıl", "Ağ", "Qəhvəyi"]);
  assert.equal(normaliseColourValue("tünd göy"), "Tünd göy");
  assert.equal(normaliseColourValue("innab"), "İnnab");
  assert.equal(normaliseColourValue("açıq  Mavi"), "Açıq Mavi");
});
