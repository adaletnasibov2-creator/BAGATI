import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { foldSearchText } from "@/lib/search-fold";
import { normaliseColourValue, normaliseSizeValue } from "@/lib/size-values";
import { COLOUR_OPTION_NAMES, SIZE_KEY_ALIASES, SIZE_OPTION_NAMES, sizeValueKey, variantColourKey, variantSizeKey, VARIANT_KEY_MAX_LENGTH } from "@/lib/variant-option-keys";
import { suggestedVariantValues } from "@/lib/vendor-variant-suggestions";

const MIGRATION = "prisma/migrations/20261206120000_variant_size_colour_keys/migration.sql";
const raw = readFileSync(MIGRATION, "utf8");
const statements = raw.replace(/--[^\n]*/g, "");

test("keys: letter case, Azerbaijani letters, numbers and spellings of one size give one key", () => {
  assert.equal(variantSizeKey({ Rəng: "Qara", Ölçü: " XL " }), "xl");
  assert.equal(variantSizeKey({ Ölçü: 38 }), variantSizeKey({ Ölçü: "38" }));
  assert.equal(variantSizeKey({ Ölçü: "TƏK ÖLÇÜ" }), "tek olcu");
  assert.deepEqual(["2XL", "xxl", "3xl", "XXXL", "One Size", "Tek olcu"].map(sizeValueKey), ["xxl", "xxl", "xxxl", "xxxl", "tek olcu", "tek olcu"]);
  assert.equal(variantColourKey({ Rəng: "QIRMIZI" }), "qirmizi");
  assert.deepEqual(["Size", "size", "ÖLÇÜ", "Ayaqqabı ölçüsü"].map((name) => variantSizeKey({ [name]: "M" })), ["m", "m", "m", "m"]);
  assert.deepEqual(["Rəng", "Color", "colour"].map((name) => variantColourKey({ [name]: "Boz" })), ["boz", "boz", "boz"]);
});

test("no key: other options, empty, nested, too long or odd values; the first known name wins", () => {
  for (const options of [null, undefined, "M", 42, ["M"], {}, { Material: "Pambıq" }, { Ölçü: "" }, { Ölçü: "  " }, { Ölçü: null }, { Ölçü: true }, { Ölçü: { a: 1 } }, { Ölçü: ["M"] }, { "Ölçü vahidi": "ədəd" }, { Ölçü: "x".repeat(41) }]) {
    assert.equal(variantSizeKey(options), null, JSON.stringify(options));
  }
  assert.equal(variantSizeKey({ Ölçü: "x".repeat(40) })?.length, 40);
  assert.equal(variantSizeKey({ "Ayaqqabı ölçüsü": "40", Size: "L", Ölçü: "M" }), "m");
  assert.equal(variantSizeKey({ Ölçü: "", Size: "L" }), "l", "an empty first name does not hide the next one");
  assert.equal(sizeValueKey("constructor"), "constructor", "no object-prototype alias");
});

test("every value the import writes keeps the key of what the seller typed", () => {
  for (const typed of [...suggestedVariantValues("Ölçü"), "xl", "2xl", "3XL", "tek olcu", "one size", "38", "42-44", "S/M"]) assert.equal(sizeValueKey(normaliseSizeValue(typed).value), sizeValueKey(typed), typed);
  for (const typed of [...suggestedVariantValues("Rəng"), "qara", "QIRMIZI", "qirmizi"]) assert.equal(variantColourKey({ Rəng: normaliseColourValue(typed) }), variantColourKey({ Rəng: typed }), typed);
});

test("the SQL has the same names, aliases and length limit, and folds with the search function", () => {
  const list = (names: readonly string[]) => `ARRAY[${names.map((name) => `'${name}'`).join(", ")}]`;
  assert.ok(statements.includes(`bagati_variant_option_key(options, ${list(SIZE_OPTION_NAMES)})`));
  assert.ok(statements.includes(`bagati_variant_option_key(options, ${list(COLOUR_OPTION_NAMES)})`));
  const aliases = [...statements.matchAll(/WHEN '([^']+)' THEN '([^']+)'/g)].map((match) => [match[1], match[2]]);
  assert.deepEqual(Object.fromEntries(aliases), { ...SIZE_KEY_ALIASES });
  assert.ok(statements.includes(`folded <> '' AND char_length(folded) <= ${VARIANT_KEY_MAX_LENGTH}`));
  assert.match(statements, /bagati_search_fold\(entry\.key\)[^]*bagati_search_fold\(entry\.value #>> '\{\}'\)/);
  for (const name of [...SIZE_OPTION_NAMES, ...COLOUR_OPTION_NAMES, ...Object.keys(SIZE_KEY_ALIASES), ...Object.values(SIZE_KEY_ALIASES)]) assert.equal(foldSearchText(name), name);
});

test("migration: LF file, additive, can run twice, trigger on options and both columns, partial indexes of active variants", () => {
  assert.doesNotMatch(raw, /\r/, "LF: the recorded checksum is the LF file's");
  assert.doesNotMatch(statements, /\bDROP (?:TABLE|COLUMN|INDEX|FUNCTION)\b|\bDELETE\b|\bTRUNCATE\b|NOT NULL DEFAULT|CONCURRENTLY/);
  assert.equal((statements.match(/ADD COLUMN IF NOT EXISTS/g) ?? []).length, 2);
  assert.equal((statements.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length, 4);
  assert.match(statements, /BEFORE INSERT OR UPDATE OF "options", "sizeKey", "colourKey" ON "ProductVariant"/);
  for (const column of ["sizeKey", "colourKey"]) {
    const index = `CREATE INDEX IF NOT EXISTS "ProductVariant_${column}_productId_idx" ON "ProductVariant"("${column}", "productId")`;
    assert.ok(statements.includes(index));
    assert.match(statements, new RegExp(`WHERE "isActive" AND "${column}" IS NOT NULL;`));
  }
  assert.doesNotMatch(statements, /"updatedAt"/);
});

test("the Prisma schema knows both columns", () => {
  const model = /model ProductVariant \{[^]*?\n\}/.exec(readFileSync("prisma/schema.prisma", "utf8").replace(/\r\n/g, "\n"))?.[0] ?? "";
  assert.match(model, /\n {2}sizeKey +String\?\n {2}colourKey +String\?\n/);
});
