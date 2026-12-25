/**
 * VARIANT-CHECK-1 F6 + F9 + texts: before a complete choice the page shows "{lowest} ₼-dan" (owner-approved text V2)
 * only when the active in-stock variants have different prices; the unused add-to-cart-button component is gone; and
 * the changed files add no visible text except V1 and V2.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { variantFromPrice, variantFromPriceText, type StockVariant } from "../lib/product-variant-display";

const BASE = "eeb4817";
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const atBase = (path: string) => execFileSync("git", ["show", `${BASE}:${path}`], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const v = (id: string, unitPrice: string, extra: Partial<StockVariant> = {}) => ({ id, name: id, options: { "Ölçü": id }, isActive: true, images: [], available: 2, unitPrice, ...extra });

test("V2 text and format", () => {
  assert.equal(variantFromPriceText("25.00"), "25.00 ₼-dan");
});

test("F6: lowest price only before a complete choice and only when the active in-stock prices differ", () => {
  assert.equal(variantFromPrice([v("S", "30.00"), v("M", "25.00"), v("L", "45.00")], false), "25.00");
  assert.equal(variantFromPrice([v("S", "30.00"), v("M", "25.00")], true), null, "complete choice: the variant's own price");
  assert.equal(variantFromPrice([v("S", "30.00"), v("M", "30.00")], false), null, "same prices: unchanged price line");
  assert.equal(variantFromPrice([v("S", "30.00"), v("M", "25.00", { available: 0 }), v("L", "35.00", { isActive: false })], false), null, "sold-out and inactive prices do not count");
  assert.equal(variantFromPrice([v("S", "30.00"), v("M", "9.90"), v("L", "100.00")], false), "9.90", "numeric, not text, comparison");
  assert.equal(variantFromPrice([], false), null);
});

test("F6 wiring: main price line and phone buy bar; no old price or badge while the from-price shows", () => {
  const component = read("components/product-variant-purchase.tsx");
  assert.match(component, /const fromPrice = hasVariants \? variantFromPrice\(variants, Boolean\(selectedVariant\)\) : null;/);
  assert.match(component, /const priceIsDiscounted = !fromPrice && discounted;/);
  assert.equal((component.match(/\{fromPrice \? variantFromPriceText\(fromPrice\) : <>\{priceIsDiscounted \? currentPrice : currentBase\} ₼<\/>\}/g) ?? []).length, 2);
});

test("F9: the unused component is deleted and nothing imports it", () => {
  assert.equal(existsSync(resolve(process.cwd(), "components/add-to-cart-button.tsx")), false);
  for (const path of ["app/(customer)/products/[productId]/page.tsx", "components/product-variant-purchase.tsx", "components/product-card.tsx"]) {
    assert.doesNotMatch(read(path), /add-to-cart-button|AddToCartButton/, path);
  }
});

/** Quoted strings and JSX text with a letter. */
function literals(source: string): Set<string> {
  const out = new Set<string>();
  for (const match of source.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|>([^<>{}\n]*[A-Za-zƏəÖöÜüĞğŞşÇçİı][^<>{}\n]*)</g)) {
    const text = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (/[A-Za-zƏəÖöÜüĞğŞşÇçİı]/.test(text)) out.add(text);
  }
  return out;
}

test("texts: the changed source files add no literal except code and the approved V1 / V2", () => {
  // STORE-FRONT-1 (owner-approved product page labels, 2026-12-12): + "Çatdırılma şərtləri", "Çatdırılma məlumatı".
  const approved = new Set(["Bütün variantlarda eyni parametrlər olmalıdır.", "${price} ₼-dan", "Çatdırılma şərtləri", "Çatdırılma məlumatı"]);
  const isCode = (text: string) => /^[a-z0-9_\-:[\]/().%,#&>=*!@$?{}\\ ]+$/i.test(text) && !/[ƏəÖöÜüĞğŞşÇçİı]/.test(text);
  for (const path of ["app/(customer)/products/[productId]/page.tsx", "components/product-variant-purchase.tsx", "lib/product-variant-display.ts", "lib/product-variants.ts", "lib/product-import.ts", "lib/admin-store-product-publishing.ts"]) {
    const before = literals(atBase(path));
    const added = [...literals(read(path))].filter((text) => !before.has(text) && !approved.has(text) && !isCode(text));
    assert.deepEqual(added, [], `${path}: new literal text`);
  }
});
