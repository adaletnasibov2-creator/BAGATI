/**
 * VARIANTS-FIX-3 C (owner decision 2026-12-25): ONE order of sizes everywhere (lib/size-order.ts). Only the order: a saved
 * size is never rewritten. No database.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compareSizeKeys } from "../lib/catalog-sizes";
import { importChoicesText } from "../lib/import-variant-groups";
import { variantAxes } from "../lib/product-variant-display";
import { compareSizes, sortBySize, sortSizes } from "../lib/size-order";
import { sortSizes as formSort } from "../lib/variant-size-sets";
import { Prisma } from "@prisma/client";
import { loadStockPriceExport } from "../lib/stock-price-export";
import { productExportLine } from "../lib/admin-products-export";

const CASES: Array<[string, string[], string[]]> = [
  ["35 before 36", ["36", "35"], ["35", "36"]],
  ["a half size", ["38", "36.5", "36", "37"], ["36", "36.5", "37", "38"]],
  ["a half size with a comma", ["37", "36,5", "36"], ["36", "36,5", "37"]],
  ["numbers, not letters", ["104", "98", "9", "38"], ["9", "38", "98", "104"]],
  ["S before XL", ["XL", "S"], ["S", "XL"]],
  ["all letters", ["XXXL", "L", "XXS", "M", "XXL", "S", "XL", "XS"], ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL"]],
  ["digits and X", ["2XL", "L", "XXS", "4XL", "XS", "5XL", "3XL"], ["XXS", "XS", "L", "2XL", "3XL", "4XL", "5XL"]],
  ["two spellings of one size keep their order", ["XL", "2XL", "XXL", "xl"], ["XL", "xl", "2XL", "XXL"]],
  ["small letters and spaces", [" xl ", "s", "M"], ["s", "M", " xl "]],
  ["Cyrillic letters that look like Latin ones", ["L", "ХL", "М", "S", "ХХL"], ["S", "М", "L", "ХL", "ХХL"]],
  ["ranges by the first number", ["44-46", "42-44", "40", "42"], ["40", "42", "42-44", "44-46"]],
  ["letter ranges", ["M/L", "L", "S/M", "S", "M"], ["S", "S/M", "M", "M/L", "L"]],
  ["with a unit", ["104 sm", "98 sm"], ["98 sm", "104 sm"]],
  ["one size after letters and numbers", ["Tək ölçü", "S", "38"], ["S", "38", "Tək ölçü"]],
  ["one size in English", ["One size", "S"], ["S", "One size"]],
  ["unknown words last, in their order", ["Uzun", "38", "Qısa", "S", "Tək ölçü"], ["S", "38", "Tək ölçü", "Uzun", "Qısa"]],
  ["empty last", ["", "Uzun", "S"], ["S", "Uzun", ""]],
  ["nothing", [], []],
];
for (const [name, given, wanted] of CASES) test(`size order: ${name}`, () => {
  const before = [...given];
  assert.deepEqual(sortSizes(given), wanted);
  assert.deepEqual(given, before, "the list itself is not changed");
  assert.deepEqual(sortSizes(wanted), wanted, "already in order");
});

test("the form and the size filter use the same helper", () => {
  assert.equal(formSort, sortSizes);
  assert.ok(compareSizeKeys("36.5", "37") < 0 && compareSizeKeys("tek olcu", "104") > 0);
  assert.notEqual(compareSizeKeys("uzun", "qisa"), 0, "the filter's address needs one fixed order");
  assert.equal(compareSizes("uzun", "qisa"), 0);
});

const row = (colour: string | null, size: string | null) => ({ options: { ...(size ? { Ölçü: size } : {}), ...(colour ? { Rəng: colour } : {}) } });
test("sortBySize: colours keep their places, each colour's sizes are in order", () => {
  const rows = [row("Qara", "L"), row("Bej", "38"), row("Qara", "S"), row("Bej", "36.5"), row(null, "M"), row("Qara", "M")];
  assert.deepEqual(sortBySize(rows, (item) => item.options).map((item) => Object.values(item.options).join(" ")), ["S Qara", "M Qara", "L Qara", "36.5 Bej", "38 Bej", "M"]);
  assert.deepEqual(sortBySize([{ options: null }, { options: [] }], (item) => item.options).length, 2);
});

const variant = (id: string, colour: string, size: string) => ({ id, name: `${colour} / ${size}`, sku: null, options: { Rəng: colour, Ölçü: size }, isActive: true, images: [] as string[], price: null, discountPrice: null, inventory: [{ variantId: id, quantity: 1, reserved: 0, lowStockThreshold: 5 }] });
const variants = [variant("1", "Qara", "38"), variant("2", "Qara", "36.5"), variant("3", "Bej", "37"), variant("4", "Qara", "36")];
test("customer page, import preview, stock/price file and admin file show the sizes in order", async () => {
  assert.deepEqual(variantAxes(variants).map((axis) => axis.values), [["Qara", "Bej"], ["36", "36.5", "37", "38"]]);
  assert.match(importChoicesText(variants), /36, 36\.5, 37, 38/);
  const product = { id: "p", sku: "K", name: "Don", description: null, price: new Prisma.Decimal(20), discountPrice: null, status: "ACTIVE", images: [], category: null, store: { name: "M" }, inventory: [], variants };
  const file = await loadStockPriceExport({ product: { findMany: async () => [product] } } as never, "s");
  assert.deepEqual(file.map((line) => line.id), ["4", "2", "1", "3"]);
  const line = productExportLine(product as never);
  assert.deepEqual([...line.matchAll(/(Qara|Bej) \/ ([\d.]+)/g)].map((match) => match[2]), ["36", "36.5", "38", "37"]);
});

test("admin product page and Anbar sort with the same helper", () => {
  assert.match(readFileSync("app/admin/_sections/product-detail.tsx", "utf8"), /<Table rows=\{sortBySize\(product\.variants,r=>r\.options\)\}/);
  assert.match(readFileSync("components/vendor-inventory-panel.tsx", "utf8"), /sortBySize\(rowsOfProduct, \(row\) => row\.variant\?\.options\)/);
});
