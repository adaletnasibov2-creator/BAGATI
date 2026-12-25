/**
 * SELLER-VARIANTS-2 commit 1: the simple colour x size editor (components/vendor-variant-matrix-editor.tsx) and its pure
 * helpers (lib/variant-editor-state.ts). Not wired into any form yet (commit 2). No database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import {
  gridSize, hiddenOptions, isOwnedStoreImage, payloadRows, rebuild, rowKey, startEditor, toAdvancedInitial, typeStock,
  type SimpleState,
} from "../lib/variant-editor-state";
import { presentStockQuantity } from "../lib/stock-quantity";
import type { ExistingVariant } from "../lib/variant-matrix";
import { changedFiles, git, read, showAt, visibleStrings } from "./admin-products-1-scan";

// tsx compiles the components' JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;
const BASE = "c2cfeae";
const TASK = git("log", "--format=%H", "--grep=^SELLER-VARIANTS-2 editor:", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const at = (path: string) => showAt(TASK, path);
const EDITOR = "components/vendor-variant-matrix-editor.tsx";
const STATE = "lib/variant-editor-state.ts";
const own = (n: number) => `/uploads/vendors/store-1/0f3c2a1b-1111-4222-8333-${String(n).padStart(12, "0")}.jpg`;
const saved = (id: string, colour: string, size: string, extra: Partial<ExistingVariant> = {}): ExistingVariant => ({ id, name: `${colour} / ${size}`, options: { Rəng: colour, Ölçü: size }, isActive: true, images: [own(colour === "Qara" ? 1 : 2)], inventory: [{ quantity: 3, lowStockThreshold: 5 }], ...extra });
const simple = (initial: ExistingVariant[]): SimpleState => { const start = startEditor(initial); assert.equal(start.mode, "simple"); return (start as { state: SimpleState }).state; };
const ok = (result: ReturnType<typeof rebuild>) => { assert.ok(result.ok, JSON.stringify(result)); return (result as { state: SimpleState }).state; };

/** The old editor's conversion (components/vendor-variant-editor.tsx initialRows -> payload), for equivalence checks. */
function oldEditorPayload(initial: ExistingVariant[]) {
  return initial.map((variant) => {
    const options = Object.fromEntries(Object.entries((variant.options ?? {}) as Record<string, unknown>).map(([key, item]) => [key, String(item ?? "").trim()]).filter(([key, item]) => key && item));
    const price = variant.price == null ? "" : String(variant.price), discount = variant.discountPrice == null ? "" : String(variant.discountPrice);
    return { ...(variant.id ? { id: variant.id } : {}), name: String(variant.name).trim(), sku: String(variant.sku || "").trim() || null, options, isActive: variant.isActive !== false, price: price ? Number(price) : null, discountPrice: discount ? Number(discount) : null, images: variant.images || [], quantity: presentStockQuantity(String(variant.inventory?.[0]?.quantity ?? 0)), lowStockThreshold: presentStockQuantity(String(variant.inventory?.[0]?.lowStockThreshold ?? 5)) };
  });
}

test("own-store photos: local and CDN links of this store only", () => {
  assert.equal(isOwnedStoreImage("store-1", own(1)), true);
  assert.equal(isOwnedStoreImage("store-1", "https://cdn.example.invalid/vendors/store-1/0f3c2a1b-aa.webp"), true);
  for (const url of [own(1).replace("store-1", "store-2"), "https://example.com/a.jpg", "https://cdn.example.invalid/vendors/store-10/0f3c2a1b.webp", "/uploads/vendors/store-1/../x.jpg", "http://cdn.example.invalid/vendors/store-1/0f3c.jpg", "https://cdn.example.invalid/vendors/store-1/0f3c.jpg?x=1"]) {
    assert.equal(isOwnedStoreImage("store-1", url), false, url);
  }
});

test("start: simple for new and simple saved products; advanced (today's editor, same variants) otherwise", () => {
  assert.equal(startEditor([]).mode, "simple");
  assert.equal(startEditor([saved("a", "Qara", "S"), saved("b", "Qara", "M")]).mode, "simple");
  const material = [{ id: "m", name: "Pambıq", options: { Material: "Pambıq" } }];
  assert.deepEqual(startEditor(material), { mode: "advanced", initial: material });
});

test("payload is exactly what the old editor sends for the same saved variants", () => {
  const initial = [saved("a", "Qara", "S", { sku: "k1", price: "30", discountPrice: 25 }), saved("b", "Qara", "M", { isActive: false }), saved("c", "Ağ", "S"), saved("d", "Ağ", "M")];
  const state = simple(initial);
  const byId = (rows: ReadonlyArray<{ id?: string }>) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  assert.deepEqual(byId(payloadRows(state)), byId(oldEditorPayload(initial)), "the switched-off one goes last, unchanged");
});

test("adding a colour and a size builds the grid; the new colour's photos go to all its sizes", () => {
  let state = simple([saved("a", "Qara", "S")]);
  state = ok(rebuild(state, { sizes: ["S", "M"] }, "store-1"));
  state = ok(rebuild(state, { colours: ["Qara", "Ağ"] }, "store-1"));
  assert.deepEqual(state.sizesOf, { qara: ["S", "M"], ağ: [] }, "VARIANTS-FIX-2: a new colour chooses its own sizes");
  state = ok(rebuild(state, { sizesOf: { ağ: ["S", "M"] } }, "store-1"));
  state = ok(rebuild(state, { colourPhotos: { ...state.colourPhotos, Ağ: [own(7)] } }, "store-1"));
  assert.equal(gridSize(state.colours, state.sizes, state.sizesOf), 4);
  assert.deepEqual(state.rows.map((row) => [row.id ?? null, row.name, row.images]), [["a", "Qara / S", [own(1)]], [null, "Qara / M", [own(1)]], [null, "Ağ / S", [own(7)]], [null, "Ağ / M", [own(7)]]]);
});

test("removing a saved size switches its rows off (kept, never dropped); re-adding switches them on again", () => {
  const initial = [saved("a", "Qara", "S"), saved("b", "Qara", "M"), saved("c", "Ağ", "S"), saved("d", "Ağ", "M")];
  let state = simple(initial);
  state = ok(rebuild(state, { sizes: ["S"] }, "store-1"));
  assert.deepEqual(hiddenOptions(state, initial).map((item) => item.name), ["Qara, M", "Ağ, M"], "VARIANTS-SIMPLE-1: named, and asked about at the save");
  assert.deepEqual(state.rows.map((row) => [row.id, row.isActive]), [["a", true], ["c", true], ["b", false], ["d", false]]);
  assert.deepEqual(state.autoOff.sort(), ["b", "d"]);
  state = ok(rebuild(state, { sizes: ["S", "M"] }, "store-1"));
  assert.deepEqual(state.rows.map((row) => [row.id, row.isActive]), [["a", true], ["b", true], ["c", true], ["d", true]]);
  assert.deepEqual(state.autoOff, []);
});

test("VARIANTS-FIX-2: a size the colour does not have is not on its card; choosing it brings the saved option back", () => {
  let state = simple([saved("a", "Qara", "S"), saved("b", "Qara", "M", { isActive: false }), saved("c", "Ağ", "S"), saved("d", "Ağ", "M")]);
  assert.deepEqual(state.sizesOf, { qara: ["S"], ağ: ["S", "M"] });
  state = ok(rebuild(state, { sizesOf: { qara: ["S", "M"] } }, "store-1"));
  assert.deepEqual(state.rows.map((row) => [row.id, row.isActive]), [["a", true], ["b", true], ["c", true], ["d", true]]);
});

test("removing every colour and size: saved rows stay, all off; unsaved rows go", () => {
  let state = simple([saved("a", "Qara", "S")]);
  state = ok(rebuild(state, { sizes: ["S", "M"] }, "store-1"));
  state = ok(rebuild(state, { colours: [], sizes: [] }, "store-1"));
  assert.deepEqual(state.rows.map((row) => [row.id, row.isActive]), [["a", false]]);
});

test("refusals: duplicate colour / size, more than 100 variants (state unchanged)", () => {
  const state = simple([]);
  assert.deepEqual(rebuild(state, { colours: ["Qara", "qara "] }, "store-1"), { ok: false, error: "DUPLICATE_COLOUR" });
  assert.deepEqual(rebuild(state, { sizes: ["M", "m"] }, "store-1"), { ok: false, error: "DUPLICATE_SIZE" });
  const ten = Array.from({ length: 10 }, (_, i) => `R${i}`);
  assert.equal(rebuild(state, { colours: ten, sizes: ten.map((v) => `S${v}`) }, "store-1").ok, true);
  assert.deepEqual(rebuild(state, { colours: ten, sizes: [...ten.map((v) => `S${v}`), "X"] }, "store-1"), { ok: false, error: "TOO_MANY_VARIANTS" });
});

test("typed values: empty stock -> null (the form refuses it, as today); price/discount/code; a number for the grid only", () => {
  let state = simple([saved("a", "Qara", "S"), saved("b", "Qara", "M")]);
  state = ok(rebuild(state, { sizes: ["S"] }, "store-1")); // b leaves the grid
  state = typeStock(state, { [rowKey(state.rows[0])]: "8" }, "store-1");
  state = { ...state, text: { ...state.text, [rowKey(state.rows[0])]: { ...state.text[rowKey(state.rows[0])], price: "19.5", discountPrice: "", sku: " q-1 " } } };
  const rows = payloadRows(state);
  assert.deepEqual([rows[0].quantity, rows[0].price, rows[0].discountPrice, rows[0].sku], [8, 19.5, null, "q-1"]);
  assert.equal(rows[1].quantity, 3, "the switched-off leftover keeps its stock");
  state = { ...state, text: { ...state.text, [rowKey(state.rows[0])]: { ...state.text[rowKey(state.rows[0])], quantity: "" } } };
  assert.equal(payloadRows(state)[0].quantity, null);
});

test("switching to advanced keeps every row: today's editor gets the same variants back", () => {
  let state = simple([saved("a", "Qara", "S"), saved("b", "Qara", "M")]);
  state = ok(rebuild(state, { sizes: ["S", "L"] }, "store-1"));
  const typed = typeStock(state, { [rowKey(state.rows[1])]: "4" }, "store-1");
  assert.deepEqual(toAdvancedInitial(typed).map((row) => [row.name, row.inventory?.[0].quantity]), [["Qara / S", 3], ["Qara / L", 4], ["Qara / M", 3]]);
  assert.deepEqual(oldEditorPayload(toAdvancedInitial(typed)), payloadRows(typed));
  // VARIANTS-SIMPLE-1: an empty box is no option; with no number at all the chosen combinations go along, their stock empty.
  assert.deepEqual(toAdvancedInitial(state).map((row) => row.name), ["Qara / S", "Qara / M"]);
  assert.deepEqual(toAdvancedInitial(ok(rebuild(simple([]), { colours: ["Qara"], sizes: ["S"] }, "store-1"))).map((row) => [row.name, row.isActive, row.inventory?.[0].quantity]), [["Qara / S", true, undefined]]);
});

const render = (initial: ExistingVariant[]) => renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial, storeId: "store-1" }));
const hiddenPayload = (html: string) => JSON.parse((/name="variants" value="([^"]*)"/.exec(html)?.[1] ?? "[]").replace(/&quot;/g, "\"").replace(/&amp;/g, "&"));

test("render: a new product starts with nothing chosen, an empty stock field and an empty payload", () => {
  const html = render([]);
  const own = (field: string) => /value="([^"]*)"/.exec((html.match(/<input[^>]*>/g) ?? []).find((input) => input.includes(`name="${field}"`)) ?? "")?.[1];
  assert.deepEqual([own("quantity"), own("lowStockThreshold")], ["", "5"]);
  assert.ok(html.includes('name="variantsEnabled" value="false"'));
  assert.deepEqual(hiddenPayload(html), []);
});

test("render: a saved 2x3 product opens in simple mode with colours, photos per colour, stock rows and the count line", () => {
  const initial = ["Qara", "Ağ"].flatMap((colour, c) => ["S", "M", "L"].map((size, s) => saved(`v${c}${s}`, colour, size)));
  const html = render(initial);
  // VARIANTS-UX-1: the new steps (the texts themselves are checked in scripts/variants-ux-1-logic.test.ts).
  for (const text of ["Məhsulun rəngi", "Bu rəngin ölçüləri", "Neçə ədəd var?", "Qara rəngin şəkilləri", "Ağ rəngin şəkilləri", "Hamısına eyni say", "Bütün rənglərə də yaz", "Fərqli qiymət və ya kod yaz"]) assert.ok(html.includes(text), text);
  assert.ok(html.includes('aria-pressed="true"'), "selected chips are announced");
  assert.ok(!html.includes("Variant kombinasiyalarını yarat"), "no 'create combinations' button");
  assert.deepEqual(hiddenPayload(html), oldEditorPayload(initial));
});

test("render: an old-format product shows the notice and today's editor unchanged (same payload)", () => {
  const initial = [{ id: "m", name: "Pambıq", options: { Material: "Pambıq" }, inventory: [{ quantity: 2, lowStockThreshold: 5 }] }];
  const html = render(initial);
  assert.ok(html.includes("Bu məhsulun seçimləri köhnə qaydada saxlanıb. Onları aşağıda əvvəlki kimi dəyişə bilərsiniz."));
  assert.ok(html.includes("Məhsulun ölçü, rəng və ya başqa seçimləri var"), "today's editor");
  assert.deepEqual(hiddenPayload(html), oldEditorPayload(initial));
});

/** Owner-approved section-8 texts (release-output/seller-variants-audit-1-report.md), as written in code. */
const APPROVED = [
  "Bu məhsulun fərqli rəngləri və ya ölçüləri var", "Rənglər", "Satdığınız rəngləri seçin. Hər rəngin öz şəkillərini yükləyin.",
  "Başqa rəng yazın", "+ Rəng əlavə et", "${colour} rəngin şəkilləri", "Hələ rəng əlavə edilməyib.", "${colour} rəngini sil",
  "Ölçülər", "Satdığınız ölçüləri seçin.", "Geyim ölçüləri", "Ayaqqabı ölçüləri", "Tək ölçü", "Başqa ölçü yazın", "+ Ölçü əlavə et",
  "Hələ ölçü əlavə edilməyib.", "${size} ölçüsünü sil", "Stok və qiymət", "Hər rəng və ölçü üçün stoku yazın. Qiymət boşdursa, əsas qiymət istifadə olunur.",
  "${inGrid} variant: ${state.colours.length} rəng × ${state.sizes.length} ölçü", "Hamısına eyni stok", "Tətbiq et", "Qiymət", "Daha çox", "Daha az",
  "Söndürülmüş variant saytda görünmür, amma silinmir.", "${value} üçün variantlar saytdan gizlədiləcək. Köhnə sifarişlər dəyişməyəcək. Davam edək?",
  "Bu rəng artıq əlavə olunub.", "Bu ölçü artıq əlavə olunub.", "Bir məhsul üçün ən çox 100 variant ola bilər. Rəng və ya ölçü sayını azaldın.",
  "Başqa seçimlər (məsələn, material)", "+ Başqa seçim əlavə et", "Bu məhsulun seçimləri köhnə qaydada saxlanıb. Onları aşağıda əvvəlki kimi dəyişə bilərsiniz.",
  "Bu şəkil başqa saytdandır və yeni ölçüyə köçürülə bilməz. Şəkli yenidən yükləyin.",
];
/** Existing texts reused (each must exist at BASE). */
const REUSED: Array<[string, string]> = [
  ["Məhsul seçimləri", "components/vendor-variant-editor.tsx"], ["Stok", "components/vendor-variant-editor.tsx"], ["Satışda aktiv", "components/vendor-variant-editor.tsx"],
  ["Endirimli qiymət", "components/vendor-variant-editor.tsx"], ["Məhsul kodu (istəyə bağlı)", "components/vendor-variant-editor.tsx"], ["Az stok həddi", "components/vendor-variant-editor.tsx"],
  ["Seçimləri söndürdükdə əvvəlkilər deaktiv ediləcək. Seçim yoxdursa, əsas məhsulun stoku istifadə olunur.", "components/vendor-variant-editor.tsx"],
  ["Rəng", "lib/vendor-variant-suggestions.ts"], ["Ölçü", "lib/vendor-variant-suggestions.ts"],
];
/** Code, not shown: class names, a key name, a TypeScript fragment. */
const isCode = (text: string) => text === "Enter" || text === "): Array" || /^(min-h-11 rounded-full|flex min-h-14|grid grid-cols-\[|\$\{vendorInput\} )/.test(text);

test("scanner: only section-8 texts are new (plain words included); reused texts exist at BASE", () => {
  for (const [text, path] of REUSED) assert.ok(showAt(BASE, path).includes(text), `${text} exists in ${path}`);
  const found = new Set([EDITOR, STATE].flatMap((path) => visibleStrings(at(path))));
  for (const text of found) assert.ok(APPROVED.includes(text) || REUSED.some(([reused]) => reused === text) || isCode(text), `unexpected text: ${text}`);
  for (const text of APPROVED) assert.ok(found.has(text), `approved text used: ${text}`);
  assert.ok(!read(EDITOR).includes("Variant kombinasiyalarını yarat"), "the old 'create combinations' button is not part of simple mode");
});

test("scope: exact files; nothing imports the new editor yet; the old editor is unchanged", () => {
  const expected = [EDITOR, STATE, "scripts/seller-variants-2-editor.test.ts"].sort();
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.equal(at("components/vendor-variant-editor.tsx"), showAt(BASE, "components/vendor-variant-editor.tsx"));
  assert.deepEqual(changedFiles(BASE, TASK, "app", "lib/variant-matrix.ts", "prisma", "package.json", "package-lock.json"), []);
});
