/**
 * VARIANT-CHECK-1 B2/B3/B4/F8: the product page gets only ACTIVE variants in a stable order, and option values are
 * matched trimmed. The selection logic of components/product-variant-purchase.tsx is inline, so it is mirrored here
 * line by line (the first test checks the mirrored lines are still in the component).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chipState, chooseOption, initialSelection, variantAxes, variantValueOf, type StockVariant } from "../lib/product-variant-display";
import { productJsonLd } from "../lib/structured-data";

type PageVariant = StockVariant & { basePrice: string; unitPrice: string; campaignName: string | null };
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

/** What the page passes: only active variants (the database read filters them; here the same filter). */
const pageVariants = (all: PageVariant[]) => all.filter((variant) => variant.isActive);

function pageState(variants: PageVariant[], product: { stock: number; basePrice: string; unitPrice: string }, picks: Array<[string, string]> = []) {
  const hasVariants = variants.length > 0;
  const axes = variantAxes(variants);
  const initialVariant = variants.find(variant => variant.isActive && variant.available > 0) || variants.find(variant => variant.isActive) || variants[0];
  let selection = initialSelection(axes, initialVariant);
  for (const [axis, value] of picks) selection = chooseOption({ variants, axes, selection, axis, value });
  const matching = (variant: PageVariant, selected: Record<string, string>) => axes.every(axis => !selected[axis.name] || variantValueOf(variant, axis.name) === selected[axis.name]);
  const complete = !hasVariants || axes.every(axis => Boolean(selection[axis.name]));
  const selectedVariant = hasVariants && complete ? variants.find(variant => matching(variant, selection)) || null : null;
  const selectedStock = hasVariants ? selectedVariant?.available ?? 0 : product.stock;
  const currentPrice = hasVariants ? selectedVariant?.unitPrice ?? product.unitPrice : product.unitPrice;
  const canAdd = !((hasVariants && (!complete || !selectedVariant || !selectedVariant.isActive || selectedStock < 1)) || selectedStock < 1);
  return { axes, selection, selectedVariant, currentPrice, canAdd };
}
const v = (id: string, options: Record<string, unknown>, extra: Partial<PageVariant> = {}): PageVariant => ({ id, name: Object.values(options).join(" / ") || id, options, isActive: true, images: [], available: 3, basePrice: "30.00", unitPrice: "30.00", campaignName: null, ...extra });

test("the mirror matches the component, and the page reads only active variants in a stable order", () => {
  const component = read("components/product-variant-purchase.tsx");
  for (const line of [
    "const initialVariant = variants.find(variant => variant.isActive && variant.available > 0) || variants.find(variant => variant.isActive) || variants[0];",
    "const matching = (variant: Variant, selected: Record<string, string>) => axes.every(axis => !selected[axis.name] || valueOf(variant, axis.name) === selected[axis.name]);",
    "const selectedVariant = hasVariants && complete ? variants.find(variant => matching(variant, selection)) || null : null;",
  ]) assert.ok(component.includes(line), line);
  const page = read("app/(customer)/products/[productId]/page.tsx");
  assert.match(page, /variants: \{ where: \{ isActive: true \}, orderBy: \[\{ createdAt: "asc" \}, \{ id: "asc" \}\], include: \{ inventory: true \} \},/);
  assert.match(page, /hasVariants=\{product\.variants\.length > 0\}/, "now counts active variants only");
});

test("B2: an inactive twin of an active variant can no longer win", () => {
  const old = v("old", { "Rəng": "Qırmızı", "Ölçü": "M" }, { isActive: false, available: 4, unitPrice: "40.00" });
  const current = v("new", { "Rəng": "Qırmızı", "Ölçü": "M" }, { available: 2, unitPrice: "35.00" });
  const state = pageState(pageVariants([old, current]), { stock: 0, basePrice: "35.00", unitPrice: "35.00" }, [["Rəng", "Qırmızı"]]);
  assert.equal(state.selectedVariant?.id, "new");
  assert.equal(state.currentPrice, "35.00");
  assert.equal(state.canAdd, true);
});

test("B3/F8: all variants switched off -> a simple product (product price and stock, can be added; structured data in stock)", () => {
  const all = [v("a", { "Ölçü": "S" }, { isActive: false, unitPrice: "45.00" }), v("b", { "Ölçü": "M" }, { isActive: false, unitPrice: "45.00" })];
  const state = pageState(pageVariants(all), { stock: 7, basePrice: "30.00", unitPrice: "30.00" });
  assert.deepEqual(state.axes, []);
  assert.equal(state.currentPrice, "30.00");
  assert.equal(state.canAdd, true);
  const jsonLd = productJsonLd({ id: "p", name: "Köynək", description: null, images: [], sku: null, storeName: "Mağaza", unitPrice: "30.00", stock: 7, variants: [] }) as { offers: { availability: string } };
  assert.match(jsonLd.offers.availability, /InStock/);
});

test("B4: a stored value with spaces matches its chip", () => {
  assert.equal(variantValueOf(v("m", { "Ölçü": " M " }), "Ölçü"), "M");
  const variants = [v("m", { "Ölçü": "M " }), v("l", { "Ölçü": "L" })];
  const state = pageState(variants, { stock: 0, basePrice: "30.00", unitPrice: "30.00" }, [["Ölçü", "M"]]);
  assert.equal(state.selectedVariant?.id, "m");
  assert.equal(chipState({ variants, axes: state.axes, axisIndex: 0, value: "M", selection: {} }).disabled, false);
  // The legacy name-only group still reads the name.
  assert.equal(variantValueOf(v("x", {}, { name: "Böyük" }), "Seçim"), "Böyük");
});

test("unchanged: missing combinations, sold-out values, 50 variants", () => {
  const variants = [v("qs", { "Rəng": "Qırmızı", "Ölçü": "S" }), v("qm", { "Rəng": "Qırmızı", "Ölçü": "M" }, { available: 0 }), v("mm", { "Rəng": "Mavi", "Ölçü": "M" }, { unitPrice: "32.00" })];
  const mavi = pageState(variants, { stock: 0, basePrice: "30.00", unitPrice: "30.00" }, [["Rəng", "Mavi"]]);
  assert.equal(chipState({ variants, axes: mavi.axes, axisIndex: 1, value: "S", selection: mavi.selection }).disabled, true);
  const red = pageState(variants, { stock: 0, basePrice: "30.00", unitPrice: "30.00" }, [["Rəng", "Qırmızı"]]);
  assert.equal(chipState({ variants, axes: red.axes, axisIndex: 1, value: "M", selection: red.selection }).disabled, true, "sold out");
  const colours = ["Ağ", "Qara", "Qırmızı", "Mavi", "Yaşıl", "Sarı", "Boz", "Çəhrayı", "Bənövşəyi", "Narıncı"], sizes = ["XS", "S", "M", "L", "XL"];
  const many = colours.flatMap((colour, c) => sizes.map((size, s) => v(`${c}-${s}`, { "Rəng": colour, "Ölçü": size }, { unitPrice: `${30 + c}.00` })));
  for (const [c, colour] of colours.entries()) for (const [s, size] of sizes.entries()) {
    assert.equal(pageState(many, { stock: 0, basePrice: "30.00", unitPrice: "30.00" }, [["Rəng", colour], ["Ölçü", size]]).selectedVariant?.id, `${c}-${s}`);
  }
});
