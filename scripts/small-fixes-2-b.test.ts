/**
 * SMALL-FIXES-2 (B, owner decision): the seller is asked for photos ONCE. "Şəkillər" are the main colour's photos: the main
 * colour's card has no photo line of its own and its options get the same photos. Only where that is safe (the main
 * colour's saved photos are empty or exactly the product's photos); otherwise its line stays as before. Other colours
 * keep their line. Seller and admin use the same two forms. No new text, no database change.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorVariantMatrixEditor from "../components/vendor-variant-matrix-editor";
import { mainColourFollowsProductPhotos, samePhotoList } from "../lib/main-colour-photos";
import { payloadRows, rebuild, startEditor, type SavedOption, type SimpleState } from "../lib/variant-editor-state";

(globalThis as { React?: unknown }).React = React;
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const saved = (id: string, colour: string, size: string, images: string[] = []): SavedOption => ({
  id, name: `${colour} / ${size}`, options: { Rəng: colour, Ölçü: size }, isActive: true, sku: null, price: null, discountPrice: null, images,
  inventory: [{ quantity: 3, lowStockThreshold: 5 }], _count: { orderItems: 0 },
} as SavedOption);
// Store-owned upload links (lib/variant-editor-state.ts isOwnedStoreImage): the only photos an option may take.
const own = (n: number) => `/uploads/vendors/store-1/0000000${n}-aaaa-bbbb-cccc-dddddddddddd.jpg`;
const cards = (initial: SavedOption[], productPhotos?: string[]) => {
  const html = renderToStaticMarkup(createElement(VendorVariantMatrixEditor, { initial, storeId: "store-1", isNew: false, ...(productPhotos ? { productPhotos } : {}) }));
  return Object.fromEntries(html.split("data-colour-card=\"").slice(1).map((part) => [part.slice(0, part.indexOf("\"")), part.includes("data-colour-photos")]));
};

test("(B) the rule: follow when the main colour's photos are empty or the same list; never without the product's photos", () => {
  assert.equal(mainColourFollowsProductPhotos(undefined, ["/a.jpg"]), true);
  assert.equal(mainColourFollowsProductPhotos([], []), true);
  assert.equal(mainColourFollowsProductPhotos(["/a.jpg", "/b.jpg"], ["/a.jpg", "/b.jpg"]), true);
  assert.equal(mainColourFollowsProductPhotos(["/b.jpg", "/a.jpg"], ["/a.jpg", "/b.jpg"]), false, "another order is another choice");
  assert.equal(mainColourFollowsProductPhotos(["/c.jpg"], ["/a.jpg"]), false);
  assert.equal(mainColourFollowsProductPhotos([], undefined), false, "a caller without the product's photos keeps the old form");
  assert.equal(samePhotoList([], []), true);
});

test("(B) markup: the main colour's photo line is gone when it follows 'Şəkillər'; other colours keep theirs", () => {
  // The main colour (oldest active option first) has no photos yet: asked once, in "Şəkillər".
  assert.deepEqual(cards([saved("a", "Qara", "S"), saved("b", "Ağ", "S", [own(9)])], [own(1)]), { Qara: false, Ağ: true });
  // Its photos are exactly the product's photos (a product saved after this change): still once.
  assert.deepEqual(cards([saved("a", "Qara", "S", [own(1), own(2)]), saved("c", "Qara", "M", [own(1), own(2)]), saved("b", "Ağ", "S")], [own(1), own(2)]), { Qara: false, Ağ: true });
  // An older product whose main colour has its own, different photos: its line stays, nothing is replaced.
  assert.deepEqual(cards([saved("a", "Qara", "S", [own(8)]), saved("b", "Ağ", "S")], [own(1)]), { Qara: true, Ağ: true });
  // "Şəkillər" holds a link to another site (an admin import): the main colour keeps its own line, as before.
  assert.deepEqual(cards([saved("a", "Qara", "S"), saved("b", "Ağ", "S")], [own(1), "https://cdn.example.test/x.jpg"]), { Qara: true, Ağ: true });
  // Without the product's photos (another caller): exactly the old form.
  assert.deepEqual(cards([saved("a", "Qara", "S"), saved("b", "Ağ", "S")]), { Qara: true, Ağ: true });
});

test("(B) the main colour's options are saved with the product's photos (the same state change the photo line makes)", () => {
  const start = startEditor([saved("a", "Qara", "S"), saved("c", "Qara", "M"), saved("b", "Ağ", "S", [own(9)])]);
  assert.equal(start.mode, "simple");
  const state = (start as { state: SimpleState }).state;
  const result = rebuild(state, { colourPhotos: { ...state.colourPhotos, Qara: [own(1)] } }, "store-1");
  assert.ok(result.ok);
  const rows = payloadRows((result as { state: SimpleState }).state);
  assert.deepEqual(rows.filter((row) => row.options.Rəng === "Qara").map((row) => row.images), [[own(1)], [own(1)]]);
  assert.deepEqual(rows.filter((row) => row.options.Rəng === "Ağ").map((row) => row.images), [[own(9)]]);
});

test("(B) wiring: both forms send the current 'Şəkillər' list; the editor copies it to the main colour and hides only its line", () => {
  const editor = read("components/vendor-variant-matrix-editor.tsx");
  assert.match(editor, /const \[follow, setFollow\] = useState\(\(\) => \(\{ colour: mainColour, on: mainColourFollowsProductPhotos\(mainColour \? state\.colourPhotos\[mainColour\] : undefined, ownProductPhotos\) \}\)\);/);
  assert.match(editor, /if \(follow\.colour !== mainColour\) setFollow\(/, "decided again when another colour becomes the main one");
  assert.match(editor, /const ownProductPhotos = useMemo\(\(\) => productPhotos\?\.filter\(\(url\) => isOwnedStoreImage\(storeId, url\)\), \[productPhotos, storeId\]\);/);
  assert.match(editor, /if \(samePhotoList\(current\.colourPhotos\[mainColour\] \?\? \[\], ownProductPhotos\)\) return current;\n\s+const result = rebuild\(current, \{ colourPhotos: \{ \.\.\.current\.colourPhotos, \[mainColour\]: \[\.\.\.ownProductPhotos\] \} \}, storeId\);/);
  assert.match(editor, /\{group\.colour && !\(mainFollows && group\.colour === mainColour\) && <VendorImageUploader storeId=\{storeId\} name=\{null\}/);
  for (const form of ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"]) {
    const source = read(form);
    assert.match(source, /onChange=\{\(urls\) => \{ setPhotos\(urls\); onEdit\(\); \}\}/, form);
    assert.match(source, /productPhotos=\{photos \?\? (prefill\?\.images|product\.images) \?\? NO_PHOTOS\}/, form);
    assert.equal((source.match(/title="Şəkillər"/g) ?? []).length, 1, `${form}: still one "Şəkillər" section`);
  }
  // The admin pages use the same two forms.
  assert.match(read("app/admin/_sections/product-detail.tsx"), /VendorProductEditor/);
  assert.match(read("app/admin/_sections/store-product-new.tsx"), /VendorProductCreateForm/);
});
