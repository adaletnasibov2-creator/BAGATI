/**
 * SELLER-VARIANTS-1 commit 2: customer product page option groups and gallery (lib/product-variant-display.ts, used by
 * components/product-variant-purchase.tsx). Behaviour only: no visible text changes.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { galleryFor, variantAxes, variantValueOf, type DisplayVariant } from "../lib/product-variant-display";
import { changedFiles, git, showAt, visibleStrings } from "./admin-products-1-scan";

const BASE = "1fe28eb";
const commitOf = (prefix: string) => git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const MATRIX = commitOf("SELLER-VARIANTS-1 matrix:");
const TASK = commitOf("SELLER-VARIANTS-1 display:");
const FROM = MATRIX ?? BASE;
const at = (path: string) => showAt(TASK, path);
const COMPONENT = "components/product-variant-purchase.tsx";
const HELPERS = "lib/product-variant-display.ts";

const v = (id: string, options: Record<string, string>, extra: Partial<DisplayVariant> = {}): DisplayVariant => ({ id, name: Object.values(options).join(" / ") || id, options, isActive: true, images: [], ...extra });

test("option groups: values that exist only on switched-off variants are not shown; sold-out active values stay", () => {
  const variants = [
    v("1", { Rəng: "Qara", Ölçü: "S" }),
    v("2", { Rəng: "Qara", Ölçü: "M" }), // sold out is decided by `available`, not here: stays
    v("3", { Rəng: "Ağ", Ölçü: "S" }),
    v("4", { Rəng: "Yaşıl", Ölçü: "XL" }, { isActive: false }), // only on an inactive variant -> hidden
  ];
  assert.deepEqual(variantAxes(variants), [{ name: "Rəng", values: ["Qara", "Ağ"] }, { name: "Ölçü", values: ["S", "M"] }]);
});

test("option groups: no active variant at all keeps today's behaviour (all variants)", () => {
  const variants = [v("1", { Ölçü: "S" }, { isActive: false }), v("2", { Ölçü: "M" }, { isActive: false })];
  assert.deepEqual(variantAxes(variants), [{ name: "Ölçü", values: ["S", "M"] }]);
});

test("option groups order: colour keys first, then size keys, then the rest in stored order", () => {
  const stored = [v("1", { Material: "Pambıq", Ölçü: "S", Rəng: "Qara" }), v("2", { Material: "Kətan", Ölçü: "M", Rəng: "Ağ" })];
  assert.deepEqual(variantAxes(stored).map((axis) => axis.name), ["Rəng", "Ölçü", "Material"]);
  const shoes = [v("1", { "Ayaqqabı ölçüsü": "41", Color: "Qara", Model: "A" })];
  assert.deepEqual(variantAxes(shoes).map((axis) => axis.name), ["Color", "Ayaqqabı ölçüsü", "Model"]);
  const others = [v("1", { Yaddaş: "64 GB", RAM: "8 GB" })];
  assert.deepEqual(variantAxes(others).map((axis) => axis.name), ["Yaddaş", "RAM"], "no colour/size: stored order kept");
});

test("legacy name-only variants: the 'Seçim' group from active names, read by name (as before)", () => {
  const variants = [v("a", {}, { name: "Böyük" }), v("b", {}, { name: "Kiçik" }), v("c", {}, { name: "Köhnə", isActive: false })];
  assert.deepEqual(variantAxes(variants), [{ name: "Seçim", values: ["Böyük", "Kiçik"] }]);
  assert.equal(variantValueOf(variants[0], "Seçim"), "Böyük");
  assert.equal(variantValueOf(v("x", { Rəng: "Qara" }), "Rəng"), "Qara");
});

test("gallery: a full selection behaves exactly as before (variant photos, else product photos; key = variant id)", () => {
  const product = ["/p/1.jpg"];
  const withPhotos = v("1", { Rəng: "Qara", Ölçü: "S" }, { images: ["/q/1.jpg"] });
  const noPhotos = v("2", { Rəng: "Ağ", Ölçü: "S" });
  const axes = variantAxes([withPhotos, noPhotos]);
  assert.deepEqual(galleryFor({ variants: [withPhotos, noPhotos], axes, selection: { Rəng: "Qara", Ölçü: "S" }, selectedVariant: withPhotos, productImages: product }), { images: ["/q/1.jpg"], key: "1" });
  assert.deepEqual(galleryFor({ variants: [withPhotos, noPhotos], axes, selection: { Rəng: "Ağ", Ölçü: "S" }, selectedVariant: noPhotos, productImages: product }), { images: product, key: "2" });
});

test("gallery: only a colour picked -> photos of the first ACTIVE variant of that colour; nothing picked -> product photos", () => {
  const product = ["/p/1.jpg"];
  const variants = [
    v("off", { Rəng: "Qara", Ölçü: "XS" }, { isActive: false, images: ["/old.jpg"] }),
    v("1", { Rəng: "Qara", Ölçü: "S" }, { images: ["/q/1.jpg", "/q/2.jpg"] }),
    v("2", { Rəng: "Qara", Ölçü: "M" }, { images: ["/q/1.jpg", "/q/2.jpg"] }),
    v("3", { Rəng: "Ağ", Ölçü: "S" }),
  ];
  const axes = variantAxes(variants);
  assert.deepEqual(galleryFor({ variants, axes, selection: { Rəng: "Qara", Ölçü: "" }, selectedVariant: null, productImages: product }), { images: ["/q/1.jpg", "/q/2.jpg"], key: "partial:1" }, "skips the switched-off variant");
  assert.deepEqual(galleryFor({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "" }, selectedVariant: null, productImages: product }), { images: product, key: "product-images" }, "colour without photos -> product photos");
  assert.deepEqual(galleryFor({ variants, axes, selection: { Rəng: "", Ölçü: "" }, selectedVariant: null, productImages: product }), { images: product, key: "product-images" });
  // A complete choice with no matching variant: product photos, as before.
  assert.deepEqual(galleryFor({ variants, axes, selection: { Rəng: "Ağ", Ölçü: "M" }, selectedVariant: null, productImages: product }), { images: product, key: "product-images" });
});

test("component: only the helper wiring changed (undoing it gives the BASE file byte for byte)", () => {
  const now = at(COMPONENT);
  const undone = now
    .replace('import { galleryFor, variantAxes, variantValueOf } from "@/lib/product-variant-display";\n', "")
    .replace(/\/\/ SELLER-VARIANTS-1: option groups[^\n]*\n\/\/ [^\n]*\nconst valueOf = \(variant: Variant, axis: string\) => variantValueOf\(variant, axis\);/, 'const valueOf = (variant: Variant, axis: string) => axis === "Seçim" && !Object.keys(variant.options || {}).length ? variant.name : String(variant.options?.[axis] ?? "");')
    .replace("  const axes = useMemo<Axis[]>(() => variantAxes(variants), [variants]);", [
      "  const axes = useMemo<Axis[]>(() => {",
      "    const values = new Map<string, Set<string>>();",
      "    for (const variant of variants) for (const [key, raw] of Object.entries(variant.options || {})) {",
      "      const value = String(raw ?? \"\").trim(); if (!key.trim() || !value) continue;",
      "      if (!values.has(key)) values.set(key, new Set()); values.get(key)!.add(value);",
      "    }",
      "    if (!values.size && variants.length) return [{ name: \"Seçim\", values: [...new Set(variants.map(variant => variant.name))] }];",
      "    return [...values].map(([axis, entries]) => ({ name: axis, values: [...entries] }));",
      "  }, [variants]);",
    ].join("\n"))
    .replace("  const gallery = galleryFor({ variants, axes, selection, selectedVariant, productImages });\n  const selectedImages = gallery.images;", "  const selectedImages = selectedVariant?.images?.length ? selectedVariant.images : productImages;")
    .replace("<ProductGallery key={gallery.key} images={selectedImages} name={name}/>", '<ProductGallery key={selectedVariant?.id || "product-images"} images={selectedImages} name={name}/>');
  assert.equal(undone, showAt(BASE, COMPONENT));
});

test("no new visible text (plain words included); the page that feeds the component is unchanged", () => {
  const count = new Map<string, number>();
  for (const path of [COMPONENT, HELPERS]) {
    for (const text of visibleStrings(showAt(FROM, path))) count.set(text, (count.get(text) ?? 0) - 1);
    for (const text of visibleStrings(at(path))) count.set(text, (count.get(text) ?? 0) + 1);
  }
  // "Seçim" moved from the component to the helper (same legacy axis name, not new text).
  const changed = [...count].filter(([, n]) => n !== 0);
  assert.deepEqual(changed, [], JSON.stringify(changed));
});

test("scope: exact files after commit 1; seller/admin screens and the product page untouched", () => {
  const expected = [COMPONENT, HELPERS, "scripts/seller-variants-1-display.test.ts"].sort();
  const files = changedFiles(FROM, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(FROM, TASK, "app", "components/vendor-variant-editor.tsx", "components/admin-product-edit-form.tsx", "lib/variant-matrix.ts", "prisma", "package.json", "package-lock.json"), []);
});
