/** VARIANTS-UX-1 commit 4: texts V1-V31, size types, colours, spelling of new values, the checks and the summary. No database. */
import assert from "node:assert/strict";
import test from "node:test";
import { CATEGORY_SEED } from "../lib/category-seed";
import { allOptionsZero, OPTION_CHECK_TEXT, optionProblems, optionSummary, summaryText, type OptionRow } from "../lib/variant-form-check";
import { addColour, addSize, categorySizeType, colourChips, colourDot, sizeChips, sizeRanges, sizesOfType, sizeTypeFor, sortSizes, withRange, wrongForShoes } from "../lib/variant-size-sets";
import { VARIANTS_UX_TEXT as T } from "../lib/variants-ux-text";
import { suggestedVariantValues } from "../lib/vendor-variant-suggestions";

test("texts V1-V31 are exactly the approved ones", () => {
  const shown = [
    T.title, T.question, `${T.yes} / ${T.no}`, T.howMany, T.sizesTitle, Object.values(T.sizeTypes).join(" · "), T.range("S", "XL"), `${T.otherSize} · ${T.writeSize} · ${T.add}`, T.coloursTitle,
    `${T.otherColour} · ${T.writeColour}`, T.noColourHint, `${T.addPhoto} · ${T.addMorePhotos}`, T.sameStock, T.sameStockHint, `${T.pickMissing} · ${T.pickDone} · ${T.missing}`,
    `${T.extras} · ${T.extrasClose} · ${T.allPrice("25")}`, `${T.summary(12)} Qara, Ağ, Mavi × S, M, L, XL · ${T.summaryTotal(120)}`, T.nothingChosen, T.withoutPhoto("Mavi"), T.sizeNeeded, T.stockNeeded, T.stockChanged,
    T.allZeroConfirm, T.duplicate("Mavi"), T.unusualSize("38-40"), T.otherTypeConfirm, T.notForShoes, T.tooMany("colour", 108), T.tooMany("size", 108), T.planLeft(150), T.uploading,
    `${T.writeToAll} · ${T.writeToAllConfirm("10")}`, `${T.toAdvanced} · ${T.toSimple}`,
  ];
  assert.deepEqual(shown, [
    "Rəng, ölçü və stok", "Bu məhsulun bir neçə rəngi və ya ölçüsü var?", "Bəli / Xeyr", "Neçə ədəd var?", "Hansı ölçülər var?", "S, M, L · Ayaqqabı · Uşaq · Tək ölçü · Ölçü yoxdur", "S–XL hamısı", "+ Başqa ölçü · Ölçünü yazın · Əlavə et", "Hansı rənglər var?",
    "+ Başqa rəng · Rəngi yazın", "Rəngi vacib deyilsə, boş saxlayın.", "Şəkil əlavə et · Yenə", "Hər birindən neçə ədəd var?", "Fərqli olanı aşağıda dəyişin. Bitibsə, 0 yazın.", "Olmayanı seç · Hazırdır · yoxdur",
    "Fərqli qiymət və ya kod yaz · Bağla · Hamısı 25 ₼", "12 seçim: Qara, Ağ, Mavi × S, M, L, XL · cəmi 120 ədəd", "Hələ heç nə seçilməyib", "Şəkli yoxdur: Mavi", "Ən azı bir ölçü seçin. Ölçüsü yoxdursa, “Tək ölçü” seçin.", "Qırmızı xanalara neçə ədəd olduğunu yazın. Bitibsə, 0 yazın.", "Siz səhifədə olanda stok dəyişib (bəlkə satış olub). Səhifəni yeniləyin və stoku yenidən yazın.",
    "Bütün seçimlərin stoku 0-dır. Müştərilər bu məhsulu ala bilməyəcək. Yenə də yayımlayaq?", "Mavi artıq seçilib.", "Bu ölçü siyahıda yoxdur: 38-40. Düzgündürsə, belə qala bilər.", "Seçdiyiniz ölçülər silinəcək. Davam edək?", "Bu ölçülər ayaqqabı üçün deyil. Yoxlayın.", "Bir məhsulda ən çox 100 seçim ola bilər. Bu rənglə 108 olur.", "Bir məhsulda ən çox 100 seçim ola bilər. Bu ölçü ilə 108 olur.", "Paketinizdə daha 150 seçim yeri qalıb.", "Şəkil yüklənir, gözləyin…",
    "Hamısına yaz · Saxlanmış bütün stoklar 10 olacaq. Davam edək?", "Başqa seçim lazımdır (yaddaş, material) · Sadə formaya qayıt",
  ]);
});

test("size type by category: every seeded category name; only clothes and shoes say something", () => {
  const names = CATEGORY_SEED.flatMap((top) => [top.name, ...top.children.map((child) => child.name)]);
  const found = Object.fromEntries(names.flatMap((name) => { const hit = categorySizeType(name); return hit ? [[name, hit.kidsShoes ? "kids shoes" : hit.type]] : []; }));
  assert.deepEqual(found, {
    Geyim: "letters", "Qadın geyimi": "letters", "Kişi geyimi": "letters", "Uşaq geyimi": "kids", "Alt paltarı və corab": "letters", "İdman geyimi": "letters", "Milli geyim və aksesuar": "letters",
    "Qadın ayaqqabısı": "shoes", "Kişi ayaqqabısı": "shoes", "Uşaq ayaqqabısı": "kids shoes", "Körpə geyimi": "kids",
  });
});

test("the sizes and ranges the owner approved (D7, D9)", () => {
  assert.deepEqual(sizesOfType("letters"), ["XS", "S", "M", "L", "XL", "XXL", "XXXL"]);
  assert.equal(sizesOfType("shoes").join(), "35,36,37,38,39,40,41,42,43,44,45,46");
  assert.equal(sizesOfType("shoes", true).join(), Array.from({ length: 16 }, (_, i) => 20 + i).join());
  assert.equal(sizesOfType("kids").join(", "), "56, 62, 68, 74, 80, 86, 92, 98, 104, 110, 116, 122, 128, 134, 140, 146, 152, 158, 164");
  assert.deepEqual([sizeRanges("letters"), sizeRanges("shoes"), sizeRanges("shoes", true), sizeRanges("kids"), sizeRanges("one")], [[["S", "XL"], ["XS", "XXXL"]], [["36", "41"], ["40", "45"]], [], [["92", "116"], ["122", "146"]], []]);
  assert.deepEqual(withRange([], "letters", "S", "XL"), ["S", "M", "L", "XL"]);
  assert.deepEqual(withRange(["38", "40"], "shoes", "40", "45"), ["38", "40", "41", "42", "43", "44", "45"]);
  assert.deepEqual(withRange(["2XL"], "letters", "XS", "XXXL"), ["2XL", "XS", "S", "M", "L", "XL", "XXXL"], "a saved 2XL is the XXL of the range");
});

test("which type opens: the chosen sizes decide, else the category, else letters (size category) or no size", () => {
  assert.equal(sizeTypeFor([], "Kişi geyimi", true), "letters");
  assert.equal(sizeTypeFor([], "Kişi ayaqqabısı", false), "shoes");
  assert.equal(sizeTypeFor([], "Çantalar", false), "none");
  assert.equal(sizeTypeFor([], "Çantalar", true), "letters");
  assert.equal(sizeTypeFor(["2XL", "xl"], "Kişi ayaqqabısı", true), "letters");
  assert.equal(sizeTypeFor(["tək ölçü"], "Kişi geyimi", true), "one");
  assert.equal(sizeTypeFor(["38", "40"], "Çantalar", false), "shoes");
  assert.equal(sizeTypeFor(["92", "98"], "Çantalar", false), "kids");
  assert.equal(sizeTypeFor(["38-40"], "Çantalar", false), "letters");
});

test("chips: a saved spelling is shown as it is and counts as the listed value; nothing chosen is hidden", () => {
  const sizes = sizeChips("letters", ["xl", "2XL", "38-40"]);
  assert.deepEqual(sizes.filter((chip) => chip.chosen).map((chip) => chip.label), ["xl", "2XL", "38-40"]);
  assert.equal(sizes.length, 8);
  assert.deepEqual(sizeChips("letters", ["XXL", "2XL"]).filter((chip) => chip.chosen).map((chip) => chip.label), ["XXL", "2XL"], "an old product with both keeps both");
  const colours = colourChips(["qara", "göy"]);
  assert.deepEqual(colours.filter((chip) => chip.chosen).map((chip) => chip.label), ["qara", "göy"]);
  assert.equal(colours.length, 13);
  assert.ok(!colours.some((chip) => chip.label === "Qara"));
});

test("adding: spelling rules for new values only; duplicates in any spelling are refused", () => {
  assert.deepEqual(addColour([], " qirmizi "), { status: "ok", value: "Qırmızı", known: true });
  assert.deepEqual(addColour(["Qırmızı"], "QIRMIZI"), { status: "duplicate", value: "Qırmızı" });
  assert.deepEqual(addColour(["qara"], "Qara"), { status: "duplicate", value: "qara" });
  assert.deepEqual(addColour(["Göy"], "goy"), { status: "duplicate", value: "Göy" });
  assert.deepEqual(addColour([], "tünd göy"), { status: "ok", value: "Tünd göy", known: true });
  assert.deepEqual(addColour([], "  "), { status: "empty" });
  assert.deepEqual(addSize([], "2xl"), { status: "ok", value: "XXL", known: true });
  assert.deepEqual(addSize(["XXL"], "2XL"), { status: "duplicate", value: "XXL" });
  assert.deepEqual(addSize(["2XL"], "xxl"), { status: "duplicate", value: "2XL" });
  assert.deepEqual(addSize(["S"], "38-40"), { status: "ok", value: "38-40", known: false });
});

test("D11: letters, numbers and 'Tək ölçü' are not mixed by a new choice; an old mixed product keeps working", () => {
  assert.equal(addSize(["S", "M"], "38").status, "otherType");
  assert.equal(addSize(["38"], "M").status, "otherType");
  assert.equal(addSize(["S"], "Tək ölçü").status, "otherType");
  assert.equal(addSize(["Tək ölçü"], "S").status, "otherType");
  assert.equal(addSize([], "Tək ölçü").status, "ok");
  assert.equal(addSize(["S", "38"], "M").status, "ok");
  assert.equal(addSize(["S", "38"], "40").status, "ok");
});

test("order of sizes, V26 and the dots", () => {
  assert.deepEqual(sortSizes(["XL", "S", "2XL", "M"]), ["S", "M", "XL", "2XL"]);
  assert.deepEqual(sortSizes(["104", "98", "38"]), ["38", "98", "104"]);
  assert.equal(wrongForShoes(["S"], "Kişi ayaqqabısı"), true);
  assert.equal(wrongForShoes(["38"], "Kişi ayaqqabısı"), false);
  assert.equal(wrongForShoes(["S"], "Kişi geyimi"), false);
  for (const colour of suggestedVariantValues("Rəng")) assert.match(colourDot(colour) ?? "", /^#[0-9a-f]{6}$/, colour);
  assert.equal(colourDot("qirmizi"), colourDot("Qırmızı"));
  assert.equal(colourDot("Göy"), null);
});

const row = (colour: string | null, size: string | null, quantity: number | null, extra: Partial<OptionRow> = {}): OptionRow => ({ options: { ...(colour ? { Rəng: colour } : {}), ...(size ? { Ölçü: size } : {}) }, isActive: true, sku: null, price: null, discountPrice: null, quantity, lowStockThreshold: 5, images: [], ...extra });
const wrong = (rows: OptionRow[], input: Partial<Parameters<typeof optionProblems>[1]> = {}) => { const found = optionProblems(rows, { mainPrice: 25, needsSize: false, ...input }); return [found.text, ...found.fields.map((set) => [...set].join("+"))]; };

test("checks: the first reason and the red fields", () => {
  assert.deepEqual(wrong([row("Qara", "S", 0), row("Qara", "M", 3)]), [null, "", ""]);
  assert.deepEqual(wrong([row("Qara", "S", null), row("Qara", "M", 3)]), [T.stockNeeded, "quantity", ""]);
  assert.deepEqual(wrong([]), [OPTION_CHECK_TEXT.nothing]);
  assert.deepEqual(wrong([], { needsSize: true }), [T.sizeNeeded]);
  assert.deepEqual(wrong([row("Qara", null, 5)], { needsSize: true }), [T.sizeNeeded, ""]);
  assert.deepEqual(wrong([row("Qara", null, 5)]), [null, ""], "a saved product without a size can be edited");
  assert.deepEqual(wrong([row(null, "S", 1, { price: "1,250" })])[1], "price");
  assert.deepEqual(wrong([row(null, "S", 1, { discountPrice: 25 })]), [OPTION_CHECK_TEXT.discount, "discountPrice"]);
  assert.deepEqual(wrong([row(null, "S", 1, { price: 40, discountPrice: 30 })]), [null, ""]);
  assert.deepEqual(wrong([row(null, "S", 1, { sku: "A-1" }), row(null, "M", 1, { sku: "a-1 " })]), [OPTION_CHECK_TEXT.code, "sku", "sku"]);
  assert.deepEqual(wrong([row(null, "S", 1, { lowStockThreshold: null })]), [OPTION_CHECK_TEXT.threshold, "lowStockThreshold"]);
  assert.deepEqual(wrong([row(null, "S", 1), row(null, "M", null, { isActive: false, price: "x" })]), [null, "", ""], "a switched-off row goes back as it was saved");
});

test("summary V17 / V18 and the all-zero question", () => {
  const rows = ["Qara", "Ağ", "Mavi"].flatMap((colour) => ["S", "M", "L", "XL"].map((size) => row(colour, size, 10, { images: colour === "Mavi" ? [] : ["x"] })));
  assert.deepEqual(optionSummary(rows), { count: 12, parts: ["Qara, Ağ, Mavi", "S, M, L, XL"], total: 120, withoutPhoto: ["Mavi"] });
  assert.equal(summaryText(optionSummary(rows)), "12 seçim: Qara, Ağ, Mavi × S, M, L, XL · cəmi 120 ədəd. Şəkli yoxdur: Mavi");
  assert.equal(summaryText(optionSummary([])), "Hələ heç nə seçilməyib");
  assert.equal(optionSummary([row("Qara", "S", 5), row("Qara", "M", 5, { isActive: false })]).count, 1);
  assert.deepEqual(optionSummary([{ options: { Yaddaş: "64 GB", Rəng: "Qara" }, quantity: null }]).parts, ["Qara", "64 GB"]);
  assert.equal(allOptionsZero([row("Qara", "S", 0), row("Qara", "M", 0)]), true);
  assert.equal(allOptionsZero([row("Qara", "S", 0), row("Qara", "M", 1)]), false);
  assert.equal(allOptionsZero([row("Qara", "S", null)]), false);
  assert.equal(allOptionsZero([]), false);
});
