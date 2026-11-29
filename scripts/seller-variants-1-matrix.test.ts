/**
 * SELLER-VARIANTS-1 commit 1: lib/variant-matrix.ts (pure functions, no UI yet). No database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { assertUniqueVariantCombinations, variantCombinationKey } from "../lib/product-variants";
import { vendorProductVariantCreateSchema } from "../lib/vendor-product-schemas";
import {
  buildVariants, combinationKey, MAX_VARIANTS_PER_PRODUCT, parseVariants, toPayloadRow,
  type ExistingVariant, type VariantPayloadRow,
} from "../lib/variant-matrix";
import { changedFiles, git, showAt } from "./admin-products-1-scan";

const BASE = "1fe28eb";
const TASK = git("log", "--format=%H", "--grep=^SELLER-VARIANTS-1 matrix:", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const own = (n: number) => `/uploads/vendors/store-1/0f3c2a1b-1111-4222-8333-${String(n).padStart(12, "0")}.jpg`;
const isOwned = (url: string) => url.startsWith("/uploads/vendors/store-1/");
const saved = (id: string, colour: string, size: string, extra: Partial<ExistingVariant> = {}): ExistingVariant => ({
  id, name: `${colour} / ${size}`, sku: null, options: { Rəng: colour, Ölçü: size }, isActive: true, price: null, discountPrice: null,
  images: [], inventory: [{ quantity: 1, lowStockThreshold: 5 }], ...extra,
});
const byId = (rows: VariantPayloadRow[]) => [...rows].sort((a, b) => String(a.id ?? a.name).localeCompare(String(b.id ?? b.name)));

test("combination keys equal lib/product-variants.ts variantCombinationKey (case, spaces, Azerbaijani letters, legacy names)", () => {
  const samples: Array<Record<string, string>> = [{ Rəng: "Qara", Ölçü: "M" }, { " ölçü ": "m ", RƏNG: "QARA" }, { "Ayaqqabı ölçüsü": "42" }, { İ: "ı" }, {}];
  for (const options of samples) {
    assert.equal(combinationKey(options, "Köhnə ad"), variantCombinationKey(options, "Köhnə ad"), JSON.stringify(options));
  }
  assert.equal(combinationKey({ Rəng: "Qara", Ölçü: "M" }), combinationKey({ "ÖLÇÜ ": " m", " rəng": "QARA" }));
});

test("new product: colours x sizes in the exact route payload shape (schema accepts every row)", () => {
  const result = buildVariants({ colours: ["Qara", "Ağ"], sizes: ["S", "M", "L"], colourPhotos: { Qara: [own(1), own(2)] }, isOwnedImage: isOwned });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rows.length, 6);
  assert.deepEqual(result.rows[0], { name: "Qara / S", sku: null, options: { Rəng: "Qara", Ölçü: "S" }, isActive: true, price: null, discountPrice: null, images: [own(1), own(2)], quantity: 0, lowStockThreshold: 5 });
  assert.deepEqual(result.rows.map((row) => row.name), ["Qara / S", "Qara / M", "Qara / L", "Ağ / S", "Ağ / M", "Ağ / L"]);
  assert.deepEqual(result.rows.filter((row) => row.options.Rəng === "Ağ").map((row) => row.images), [[], [], []]);
  for (const row of result.rows) assert.equal(vendorProductVariantCreateSchema.safeParse(row).success, true, row.name);
  assert.doesNotThrow(() => assertUniqueVariantCombinations(result.rows));
});

test("round trip: parse -> build gives the same payload for a simple product (ids, stock, price, code, photos, on/off)", () => {
  const existing = [
    saved("v1", "Qara", "S", { sku: "qs-1", price: "30.00", discountPrice: "25", images: [own(1)], inventory: [{ quantity: 4, lowStockThreshold: 2 }] }),
    saved("v2", "Qara", "M", { images: [own(1)], isActive: false }),
    saved("v3", "Ağ", "S", { images: [own(2), own(3)], inventory: [{ quantity: 0, lowStockThreshold: 5 }] }),
    saved("v4", "Ağ", "M", { images: [own(2), own(3)] }),
  ];
  const parsed = parseVariants(existing);
  assert.equal(parsed.mode, "simple");
  if (parsed.mode !== "simple") return;
  assert.deepEqual([parsed.colours, parsed.sizes], [["Qara", "Ağ"], ["S", "M"]]);
  assert.deepEqual(parsed.colourPhotos, { Qara: [own(1)], Ağ: [own(2), own(3)] });
  const built = buildVariants({ colours: parsed.colours, sizes: parsed.sizes, colourKey: parsed.colourKey, sizeKey: parsed.sizeKey, colourPhotos: parsed.colourPhotos, previousRows: parsed.rows, isOwnedImage: isOwned });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.deepEqual(built.rows, parsed.rows, "same rows in the same (grid) order");
  assert.deepEqual(built.rows[0], { id: "v1", name: "Qara / S", sku: "qs-1", options: { Rəng: "Qara", Ölçü: "S" }, isActive: true, price: 30, discountPrice: 25, images: [own(1)], quantity: 4, lowStockThreshold: 2 });
  assert.equal(built.rows[1].isActive, false, "a switched-off row stays off");
  assert.deepEqual(built.flaggedPhotos, []);
});

test("round trip is order-independent: saved rows in another order give the same rows (as a set)", () => {
  const existing = [saved("v4", "Ağ", "M"), saved("v1", "Qara", "S"), saved("v3", "Ağ", "S"), saved("v2", "Qara", "M")];
  const parsed = parseVariants(existing);
  assert.equal(parsed.mode, "simple");
  if (parsed.mode !== "simple") return;
  const built = buildVariants({ ...parsed, previousRows: parsed.rows, isOwnedImage: isOwned });
  assert.ok(built.ok);
  if (built.ok) assert.deepEqual(byId(built.rows), byId(parsed.rows));
});

test("'Ayaqqabı ölçüsü' and other colour/size spellings: the ORIGINAL key is kept when saving", () => {
  const existing = [
    { id: "a", name: "Qara / 41", options: { Color: "Qara", "Ayaqqabı ölçüsü": "41" }, images: [] },
    { id: "b", name: "Qara / 42", options: { Color: "Qara", "Ayaqqabı ölçüsü": "42" }, images: [] },
  ];
  const parsed = parseVariants(existing);
  assert.equal(parsed.mode, "simple");
  if (parsed.mode !== "simple") return;
  assert.deepEqual([parsed.colourKey, parsed.sizeKey], ["Color", "Ayaqqabı ölçüsü"]);
  const built = buildVariants({ ...parsed, sizes: [...parsed.sizes, "43"], previousRows: parsed.rows, isOwnedImage: isOwned });
  assert.ok(built.ok);
  if (!built.ok) return;
  assert.deepEqual(built.rows.map((row) => row.options), [{ Color: "Qara", "Ayaqqabı ölçüsü": "41" }, { Color: "Qara", "Ayaqqabı ölçüsü": "42" }, { Color: "Qara", "Ayaqqabı ölçüsü": "43" }]);
  assert.deepEqual(built.rows.map((row) => row.id ?? null), ["a", "b", null]);
});

test("removed colour or size: saved rows are kept with isActive:false (never dropped); unsaved ones just disappear", () => {
  const parsed = parseVariants([saved("v1", "Qara", "S"), saved("v2", "Qara", "M"), saved("v3", "Ağ", "S"), saved("v4", "Ağ", "M")]);
  assert.equal(parsed.mode, "simple");
  if (parsed.mode !== "simple") return;
  const withoutWhite = buildVariants({ ...parsed, colours: ["Qara"], previousRows: parsed.rows, isOwnedImage: isOwned });
  assert.ok(withoutWhite.ok);
  if (!withoutWhite.ok) return;
  assert.deepEqual(withoutWhite.rows.map((row) => [row.id, row.isActive]), [["v1", true], ["v2", true], ["v3", false], ["v4", false]]);
  const withoutM = buildVariants({ ...parsed, sizes: ["S"], previousRows: parsed.rows, isOwnedImage: isOwned });
  assert.ok(withoutM.ok);
  if (withoutM.ok) assert.deepEqual(withoutM.rows.map((row) => [row.id, row.isActive]), [["v1", true], ["v3", true], ["v2", false], ["v4", false]]);
  // Adding the colour back re-uses the saved rows (same ids), with their saved on/off state.
  const back = buildVariants({ ...parsed, previousRows: withoutWhite.rows, isOwnedImage: isOwned });
  assert.ok(back.ok);
  if (back.ok) assert.deepEqual(back.rows.map((row) => [row.id, row.isActive]), [["v1", true], ["v2", true], ["v3", false], ["v4", false]]);
  // An unsaved (new) row that is removed is simply gone.
  const draft = buildVariants({ colours: ["Qara", "Ağ"], sizes: ["S"], isOwnedImage: isOwned });
  assert.ok(draft.ok);
  if (!draft.ok) return;
  const shrunk = buildVariants({ colours: ["Qara"], sizes: ["S"], previousRows: draft.rows, isOwnedImage: isOwned });
  assert.ok(shrunk.ok);
  if (shrunk.ok) assert.equal(shrunk.rows.length, 1);
});

test("stock, price, discount, code, threshold and name of saved ids are kept when photos or other colours change", () => {
  const parsed = parseVariants([saved("v1", "Qara", "S", { sku: "k-1", price: 31, discountPrice: 29, inventory: [{ quantity: 7, lowStockThreshold: 1 }], name: "Qara kiçik" })]);
  assert.equal(parsed.mode, "simple");
  if (parsed.mode !== "simple") return;
  const built = buildVariants({ ...parsed, colours: ["Qara", "Ağ"], colourPhotos: { Qara: [own(5)] }, previousRows: parsed.rows, isOwnedImage: isOwned });
  assert.ok(built.ok);
  if (!built.ok) return;
  assert.deepEqual(built.rows[0], { id: "v1", name: "Qara kiçik", sku: "k-1", options: { Rəng: "Qara", Ölçü: "S" }, isActive: true, price: 31, discountPrice: 29, images: [own(5)], quantity: 7, lowStockThreshold: 1 });
  assert.deepEqual(built.rows[1].images, [], "the new colour has no photos yet");
});

test("photo copy: a colour's photos go to every size, max 12; outside links only stay where they already were, others are flagged", () => {
  const thirteen = Array.from({ length: 13 }, (_, i) => own(i + 1));
  const many = buildVariants({ colours: ["Qara"], sizes: ["S", "M"], colourPhotos: { Qara: thirteen }, isOwnedImage: isOwned });
  assert.ok(many.ok);
  if (many.ok) assert.deepEqual(many.rows.map((row) => row.images.length), [12, 12]);

  const outside = "https://example.com/old-photo.jpg";
  const parsed = parseVariants([saved("v1", "Qara", "S", { images: [outside, own(1)] })]);
  assert.equal(parsed.mode, "simple");
  if (parsed.mode !== "simple") return;
  const built = buildVariants({ ...parsed, sizes: ["S", "M", "L"], previousRows: parsed.rows, isOwnedImage: isOwned });
  assert.ok(built.ok);
  if (!built.ok) return;
  assert.deepEqual(built.rows.map((row) => row.images), [[outside, own(1)], [own(1)], [own(1)]], "kept on the saved row, not copied to the NEW sizes");
  assert.deepEqual(built.flaggedPhotos, [{ colour: "Qara", url: outside }]);
});

test("refused input: no values, empty value, duplicate colour/size (normalised), duplicate axis, more than 100 variants", () => {
  const error = (input: Parameters<typeof buildVariants>[0]) => { const result = buildVariants(input); return result.ok ? "ok" : result.error; };
  assert.equal(error({ colours: [], sizes: [], isOwnedImage: isOwned }), "NO_VALUES");
  assert.equal(error({ colours: ["Qara", " "], sizes: [], isOwnedImage: isOwned }), "EMPTY_VALUE");
  assert.equal(error({ colours: ["Qara", " qara "], sizes: [], isOwnedImage: isOwned }), "DUPLICATE_COLOUR");
  assert.equal(error({ colours: [], sizes: ["XL", "xl"], isOwnedImage: isOwned }), "DUPLICATE_SIZE");
  assert.equal(error({ colours: ["Ağ"], sizes: [], extraAxes: [{ name: " RƏNG ", values: ["x"] }], isOwnedImage: isOwned }), "DUPLICATE_AXIS");
  assert.equal(error({ colours: ["Ağ"], sizes: [], extraAxes: [{ name: "Material", values: ["Pambıq", "PAMBIQ"] }], isOwnedImage: isOwned }), "DUPLICATE_VALUE");
  const ten = Array.from({ length: 10 }, (_, i) => `R${i}`), eleven = Array.from({ length: 11 }, (_, i) => `Ö${i}`);
  assert.equal(error({ colours: ten, sizes: ten.map((v) => `S${v}`), isOwnedImage: isOwned }), "ok", "10 x 10 = 100 is allowed");
  assert.equal(error({ colours: ten, sizes: eleven, isOwnedImage: isOwned }), "TOO_MANY_VARIANTS");
  assert.equal(MAX_VARIANTS_PER_PRODUCT, 100);
});

test("advanced mode: other keys, name-only legacy rows, incomplete grids, differing photos -> today's rows unchanged", () => {
  const cases: Array<[string, ExistingVariant[], string]> = [
    ["material", [{ id: "a", name: "Pambıq", options: { Material: "Pambıq" } }], "OTHER_KEY"],
    ["storage", [{ id: "a", name: "Qara / 64 GB", options: { Rəng: "Qara", Yaddaş: "64 GB" } }], "OTHER_KEY"],
    ["legacy name-only", [{ id: "a", name: "Böyük", options: {} }], "NO_OPTIONS"],
    ["incomplete grid", [saved("a", "Qara", "S"), saved("b", "Ağ", "M")], "INCOMPLETE_GRID"],
    ["only some rows have a size", [saved("a", "Qara", "S"), { id: "b", name: "Ağ", options: { Rəng: "Ağ" } }], "INCOMPLETE_GRID"],
    ["photos differ inside a colour", [saved("a", "Qara", "S", { images: [own(1)] }), saved("b", "Qara", "M", { images: [own(2)] })], "PHOTOS_DIFFER"],
    ["two spellings of the colour key", [{ id: "a", name: "x", options: { Rəng: "Qara" } }, { id: "b", name: "y", options: { rəng: "Ağ" } }], "MIXED_KEY_SPELLING"],
    ["duplicate combination (old inactive + new)", [saved("a", "Qara", "S", { isActive: false }), saved("b", "qara", "s")], "DUPLICATE_COMBINATION"],
  ];
  for (const [name, existing, reason] of cases) {
    const parsed = parseVariants(existing);
    assert.equal(parsed.mode, "advanced", name);
    if (parsed.mode !== "advanced") continue;
    assert.equal(parsed.reason, reason, name);
    assert.deepEqual(parsed.rows, existing.map(toPayloadRow), `${name}: rows exactly as today's editor sends them`);
  }
  const legacy = parseVariants([{ id: "a", name: "Böyük", options: {} }, { id: "b", name: "Kiçik", options: null }]);
  assert.ok(legacy.mode === "advanced" && JSON.stringify(legacy.axes) === JSON.stringify([{ name: "Seçim", values: ["Böyük", "Kiçik"] }]), "legacy rows -> the 'Seçim' axis as today");
  const material = parseVariants([{ id: "a", name: "Qara / Pambıq", options: { Rəng: "Qara", Material: "Pambıq" } }, { id: "b", name: "Ağ / Pambıq", options: { Rəng: "Ağ", Material: "pambıq" } }]);
  assert.ok(material.mode === "advanced");
  if (material.mode === "advanced") assert.deepEqual(material.axes, [{ name: "Rəng", values: ["Qara", "Ağ"] }, { name: "Material", values: ["Pambıq"] }]);
});

test("toPayloadRow mirrors today's editor conversion (inventory row, decimals, blank code -> null, on by default)", () => {
  assert.deepEqual(toPayloadRow({ id: "x", name: " Qara / S ", sku: "  ", options: { " Rəng ": " Qara ", Boş: "" }, price: "19.90", discountPrice: null, images: null, inventory: [{ quantity: 3, lowStockThreshold: 0 }] }),
    { id: "x", name: "Qara / S", sku: null, options: { " Rəng ": "Qara" }, isActive: true, price: 19.9, discountPrice: null, images: [], quantity: 3, lowStockThreshold: 0 });
  // Same option clean-up as components/vendor-variant-editor.tsx objectOptions (string values trimmed, empty left out).
  const editor = showAt(BASE, "components/vendor-variant-editor.tsx");
  assert.ok(editor.includes("return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item ?? \"\").trim()]).filter(([key, item]) => key && item));"));
});

test("an empty product starts in the simple model; sizes-only and colours-only products are simple too", () => {
  assert.deepEqual(parseVariants([]), { mode: "simple", colourKey: "Rəng", sizeKey: "Ölçü", colours: [], sizes: [], colourPhotos: {}, rows: [] });
  const sizesOnly = parseVariants([{ id: "a", name: "S", options: { Ölçü: "S" }, images: [own(1)] }, { id: "b", name: "M", options: { Ölçü: "M" }, images: [own(1)] }]);
  assert.ok(sizesOnly.mode === "simple");
  if (sizesOnly.mode === "simple") {
    assert.deepEqual(sizesOnly.colourPhotos, { "": [own(1)] });
    const built = buildVariants({ ...sizesOnly, previousRows: sizesOnly.rows, isOwnedImage: isOwned });
    assert.ok(built.ok && JSON.stringify(built.rows) === JSON.stringify(sizesOnly.rows));
  }
});

test("scope: only the new lib and its test; nothing under components or app", () => {
  const expected = ["lib/variant-matrix.ts", "scripts/seller-variants-1-matrix.test.ts"];
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  let users = "";
  try { users = git("grep", "-l", "variant-matrix", TASK ?? "HEAD", "--", "components", "app").trim(); } catch { users = ""; } // exit 1 = no match
  assert.equal(users, "", "no UI imports it yet");
});
