/**
 * IMPORT-EASY-1: a seller's own Excel/CSV file is understood with as little work as possible. Realistic odd files
 * (scripts/fixtures/import-easy, invented data) with the expected columns and rows, the name lists, header row, separator
 * and encodings, the category choice, the wizard, and the hard rule that what the import writes is untouched. No database.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { decodeCatalogCsv, LEGACY_ENCODING_MESSAGE, parseCatalogCsv, readCatalogImportFile } from "../lib/catalog-import-file";
import { duplicateMappedColumn, guessImportMapping, IMPORT_FIELD_KEYS, type ImportFieldKey } from "../lib/catalog-import-mapping";
import { categoryTexts, CATEGORY_TEXTS_PER_REQUEST, withCategoryChoices } from "../lib/import-category-choice";
import { CATEGORY_MATCH_MAX_TEXTS, unknownCategories } from "../lib/import-category-match";
import { markDate, MERGED_MARK, prepareImportRows } from "../lib/import-cell-marks";
import { IMPORT_EASY_TEXT as T } from "../lib/import-easy-text";
import { aliasRank, foldHeader, IMPORT_HEADER_ALIASES } from "../lib/import-header-aliases";
import { groupImportRows, hasGroupColumns, serverImportMapping } from "../lib/import-variant-groups";
import { checkImportRows } from "../lib/product-import";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const open = (name: string) => {
  const bytes = readFileSync(join(root, "scripts/fixtures/import-easy", name));
  return readCatalogImportFile({ name, text: async () => bytes.toString("utf8"), arrayBuffer: async () => new Uint8Array(bytes).buffer as ArrayBuffer });
};
const chosen = (headers: readonly string[]) => Object.fromEntries(Object.entries(guessImportMapping(headers)).filter(([, column]) => column));

// ---- Realistic files -------------------------------------------------------------------------------------------------

const EXPECTED: Record<string, { mapping: Partial<Record<ImportFieldKey, string>>; unused: string[]; rows: number; first: Record<string, string>; firstRow: number }> = {
  "ru-1c-windows1251.csv": {
    mapping: { sku: "Номенклатура.Артикул", name: "Номенклатура", category: "Группа товаров", price: "Розничная цена, ман.", quantity: "Кол-во", description: "Описание товара" },
    unused: ["№", "Закупочная цена"], rows: 2, first: { "Номенклатура": "Ваза стеклянная", "Розничная цена, ман.": "25,50" }, firstRow: 4,
  },
  "tr-shop-windows1254-tab.csv": {
    mapping: { sku: "Barkod", groupCode: "Model Kodu", brand: "Marka", category: "Kategori", name: "Ürün Adı", description: "Ürün Açıklaması", price: "Piyasa Satış Fiyatı (KDV Dahil)", quantity: "Ürün Stok Adedi", colour: "Ürün Rengi", size: "Beden" },
    unused: ["Görsel 1"], rows: 2, first: { "Ürün Adı": "Pamuklu gömlek", Beden: "S" }, firstRow: 2,
  },
  "en-shop-comma-bom.csv": {
    mapping: { name: "productName", sku: "ITEM_CODE", price: "Retail-Price", discountPrice: "Sale price", quantity: "qty on hand", category: "Product Category", description: "Long Description" },
    unused: ["Vendor"], rows: 1, first: { productName: "Ceramic mug, blue" }, firstRow: 2,
  },
  "az-no-diacritics-semicolon.csv": {
    mapping: { name: "MEHSUL ADI", sku: "KODU", price: "SATIS QIYMETI (AZN)", quantity: "ANBAR QALIGI", category: "BOLME" },
    unused: ["ALIS QIYMETI"], rows: 1, first: { "MEHSUL ADI": "Fincan desti" }, firstRow: 3,
  },
  "az-wrong-price-names.csv": {
    mapping: { category: "Kateqoriya", sku: "Barkod", name: "Ad", price: "Qiymət", quantity: "Qalıq" },
    unused: ["Kateqoriya kodu", "Köhnə qiymət", "Alış qiyməti", "Endirim %", "Satılan miqdar"], rows: 1, first: { Qiymət: "9,50" }, firstRow: 2,
  },
  "az-title-empty-rows-columns.xlsx": {
    mapping: { name: "Malın adı", sku: "Artikul", price: "Satış qiyməti, AZN", quantity: "Qalıq", category: "Bölmə" },
    unused: [], rows: 2, first: { "Malın adı": "Vaza ağ", "Satış qiyməti, AZN": "25.5" }, firstRow: 6,
  },
  "az-column-without-name.xlsx": {
    mapping: { name: "Məhsul", price: "Qiyməti", category: "Kateqoriya", quantity: "Sayı" },
    unused: ["A"], rows: 2, first: { A: "1", "Məhsul": "Dəftər" }, firstRow: 2,
  },
};

for (const [name, expected] of Object.entries(EXPECTED)) {
  test(`file ${name}: columns, unused columns, rows`, async () => {
    const table = await open(name);
    const mapping = chosen(table.headers);
    assert.deepEqual(mapping, expected.mapping);
    assert.deepEqual(table.headers.filter((header) => !Object.values(mapping).includes(header)), expected.unused);
    assert.equal(table.rows.length, expected.rows);
    for (const [column, value] of Object.entries(expected.first)) assert.equal(table.rows[0][column], value);
    assert.equal(table.cells.rowNumbers[0], expected.firstRow, "the row number the seller sees in Excel");
  });
}

test("ANSI file: lost letters in product names are refused; lost letters only in the column names are no problem", async () => {
  await assert.rejects(open("az-ansi-lost-letters.csv"), { message: LEGACY_ENCODING_MESSAGE });
  const table = await open("az-ansi-only-headers-damaged.csv");
  assert.deepEqual(table.headers, ["M?hsulun adı", "Qiym?t", "Anbar qalığı", "Kateqoriya"]);
  assert.deepEqual(chosen(table.headers), { name: "M?hsulun adı", price: "Qiym?t", quantity: "Anbar qalığı", category: "Kateqoriya" });
  assert.deepEqual(table.rows.map((row) => row["M?hsulun adı"]), ["Çanta qırmızı", "Kitab \"Nağıllar\""]);
});

test("encodings: valid UTF-8 always wins; a question mark or a link in a normal file is nothing special", () => {
  assert.deepEqual(decodeCatalogCsv(new TextEncoder().encode("Ad;Təsvir\nKəmər;Ölçü?\n")), { text: "Ad;Təsvir\nKəmər;Ölçü?\n", ansi: false });
  assert.equal(parseCatalogCsv("Ad;Qiymət;Təsvir\nKitab;10;Nə?yi https://a.az/b?id=5\n").rows.length, 1);
  assert.equal(decodeCatalogCsv(Uint8Array.from([0x41, 0xfe, 0x61, 0xf0, 0x61])).text, "Aşağa", "single letters among Latin ones: Windows-1254");
});

test("header row: title rows, a row without a price column, and the first 10 rows only", () => {
  assert.deepEqual(parseCatalogCsv("Hesabat\n\nAd;Kateqoriya;Qalıq\nKitab;Kitablar;5\n").headers, ["Ad", "Kateqoriya", "Qalıq"], "no price column: the row with the most known names");
  assert.deepEqual(parseCatalogCsv("Hesabat, dekabr\nKod;Ad;Qiymət\nA;Kitab;5\n").headers, ["Kod", "Ad", "Qiymət"], "a comma in the title does not decide the separator");
  assert.throws(() => parseCatalogCsv(`${"x;y\n".repeat(10)}Ad;Qiymət;Kod\nKitab;5;A;z\n`).headers.includes("Ad") || (() => { throw new Error("not found"); })(), /not found/);
});

// ---- Names -----------------------------------------------------------------------------------------------------------

test("names: every listed name is recognised for its field, whatever the case, spaces, punctuation and diacritics", () => {
  for (const field of IMPORT_FIELD_KEYS) {
    for (const alias of IMPORT_HEADER_ALIASES[field] ?? []) {
      const extra = field === "groupCode" ? ["Beden"] : [];
      for (const written of [alias, alias.toUpperCase(), `  ${alias.replaceAll(" ", "_")} : `, foldHeader(alias)]) {
        const mapping = chosen([written, ...extra]);
        assert.equal(mapping[field], written, `${field}: ${written} -> ${JSON.stringify(mapping)}`);
      }
    }
  }
});

test("names: one name never belongs to two fields; a header is never used twice", () => {
  const seen = new Map<string, string>();
  for (const field of IMPORT_FIELD_KEYS) for (const alias of new Set((IMPORT_HEADER_ALIASES[field] ?? []).map((item) => foldHeader(item).replaceAll(" ", "")))) {
    assert.equal(seen.get(alias), undefined, `${alias}: ${seen.get(alias)} and ${field}`);
    seen.set(alias, field);
  }
  const all = Object.values(IMPORT_HEADER_ALIASES).flat();
  assert.equal(duplicateMappedColumn(guessImportMapping(all)), null);
});

test("names: owner decision: no new brand or photo names; units and notes in brackets do not matter", () => {
  assert.equal(IMPORT_HEADER_ALIASES.brand, undefined);
  assert.equal(IMPORT_HEADER_ALIASES.images, undefined);
  assert.deepEqual(chosen(["Бренд", "Производитель", "Фото", "Изображение", "Resim", "Görsel"]), {});
  assert.equal(aliasRank("price", "Цена (ман.)"), aliasRank("price", "Цена"));
  assert.equal(aliasRank("quantity", "Остаток, шт."), aliasRank("quantity", "Остаток"));
  assert.equal(aliasRank("quantity", "Ədəd") !== null, true, "a name that is itself a unit");
});

test("names: a price the buyer must not see, percents, sums and other codes are never chosen", () => {
  for (const header of ["Alış qiyməti", "Maya dəyəri", "Закупочная цена", "Оптовая цена", "Старая цена", "Cost price", "Purchase price", "Alış fiyatı", "Eski fiyat", "Endirim %", "Endirim faizi", "Скидка", "Скидка %", "Сумма", "Qalıq məbləği", "Kateqoriya kodu", "Brend kodu", "Поставщик", "Mağaza adı", "Vahid", "Ед. изм."]) {
    assert.deepEqual(chosen([header]), {}, header);
  }
  // Another currency: 25 roubles must never become 25 manats by itself.
  for (const header of ["Цена, руб.", "Розничная цена (руб)", "Fiyat (TL)", "Satış fiyatı ₺", "Price USD", "Price, $", "Qiymət (EUR)", "Sale price €", "Qiymət, dollar"]) assert.deepEqual(chosen([header]), {}, header);
  for (const header of ["Qiymət (AZN)", "Qiymət, ₼", "Satış qiyməti manat", "Цена, ман."]) assert.deepEqual(Object.keys(chosen([header])), ["price"], header);
  // A model code repeats for every size: it is the product code only when there is no other code, the group code only with sizes.
  assert.equal(chosen(["Model kodu", "Barkod", "Ad"]).sku, "Barkod");
  assert.equal(chosen(["Model kodu", "Ad"]).sku, "Model kodu");
  assert.equal(chosen(["Model kodu", "Barkod", "Ad"]).groupCode, undefined);
  assert.equal(chosen(["Model kodu", "Barkod", "Ölçü"]).groupCode, "Model kodu");
});

// ---- Rows with problems ----------------------------------------------------------------------------------------------

const categories = [
  { id: "qadin", name: "Qadın", slug: "qadin" }, { id: "qa", name: "Ayaqqabı", slug: "qadin-ayaqqabi", parentId: "qadin" }, { id: "qc", name: "Çantalar", slug: "cantalar", parentId: "qadin" },
  { id: "kisi", name: "Kişi", slug: "kisi" }, { id: "ka", name: "Ayaqqabı", slug: "kisi-ayaqqabi", parentId: "kisi" },
  { id: "ev", name: "Ev və dekor", slug: "ev" }, { id: "vaza", name: "Vazalar", slug: "vazalar", parentId: "ev" },
  { id: "kitab", name: "Kitablar", slug: "kitablar" },
];
/** What the wizard sends, and the server's own check. */
function check(table: { headers: string[]; rows: Record<string, string>[]; cells: Parameters<typeof prepareImportRows>[1] }, choices: Record<string, string> = {}) {
  const mapping = guessImportMapping(table.headers) as Record<string, string>;
  const prepared = withCategoryChoices(prepareImportRows(table.rows, table.cells, chosen(table.headers)), mapping.category, choices);
  const sent = hasGroupColumns(mapping) ? groupImportRows(prepared, mapping) : { rows: prepared, mapping: serverImportMapping(mapping) };
  return checkImportRows({ rows: sent.rows, mapping: sent.mapping, mode: "create", categories, brands: [], existing: [] });
}

test("a bad row never stops the good ones; each bad row has its own reason", () => {
  const rows = parseCatalogCsv("Ad;Qiymət;Kateqoriya;Qalıq\nYaxşı 1;10;Kitablar;1\n;10;Kitablar;1\nPis qiymət;abc;Kitablar;1\nPis stok;10;Kitablar;1,5\nYaxşı 2;12,50;Kitablar;0\n");
  const result = check({ ...rows, cells: null });
  assert.deepEqual(result.map((row) => row.status === "INVALID"), [false, true, true, true, false]);
  assert.ok(result.filter((row) => row.status === "INVALID").every((row) => row.errors.length === 1 && row.errors[0].length > 10));
});

// ---- Categories ------------------------------------------------------------------------------------------------------

test("categories: recognised ones are left out, the others get the closest existing categories, nothing is invented", () => {
  const match = (...texts: string[]) => Object.fromEntries(unknownCategories(categories, texts).map((item) => [item.text, item.suggestions]));
  assert.deepEqual(match("Kitablar", "Qadın > Ayaqqabı", "çantalar", "  "), {}, "what the import accepts is not asked about");
  assert.deepEqual(match("Qadın ayaqqabıları", "Qadın/Çantalar", "Kişi - ayaqqabı", "Vaza", "Kitabbar"), {
    "Qadın ayaqqabıları": ["Qadın > Ayaqqabı"], "Qadın/Çantalar": ["Qadın > Çantalar"], "Kişi - ayaqqabı": ["Kişi > Ayaqqabı"], Vaza: ["Ev və dekor > Vazalar"], Kitabbar: ["Kitablar"],
  });
  assert.deepEqual(match("Ayaqqabı"), { "Ayaqqabı": ["Qadın > Ayaqqabı", "Kişi > Ayaqqabı"] }, "two fit: both are shown, none is preferred");
  assert.deepEqual(match("Вазы", "Elektronika"), { "Вазы": [], Elektronika: [] }, "no guess: the seller takes it from the list");
});

test("categories: only a confirmed choice changes the sent text; the seller's rows stay as they are", async () => {
  const table = await open("az-title-empty-rows-columns.xlsx");
  const rows = table.rows.map((row) => ({ ...row, "Bölmə": "Güldan" }));
  const before = structuredClone(rows);
  const column = "Bölmə";
  assert.deepEqual([...categoryTexts(rows, column)], [["Güldan", 2]]);
  assert.deepEqual(check({ ...table, rows }).map((row) => row.status), ["INVALID", "INVALID"], "without a choice: refused as today, never applied silently");
  const result = check({ ...table, rows }, { "Güldan": "Ev və dekor > Vazalar" });
  assert.deepEqual(result.map((row) => [row.status, row.product.categoryId]), [["VALID", "vaza"], ["VALID", "vaza"]]);
  assert.deepEqual(rows, before);
  const marked = [{ K: MERGED_MARK }, { K: markDate("12.05.2026") }, { K: "x" }, { K: "constructor" }];
  assert.deepEqual(withCategoryChoices(marked, "K", { x: "Kitablar" }), [marked[0], marked[1], { K: "Kitablar" }, marked[3]]);
  assert.equal(withCategoryChoices(marked, "K", {}), marked, "no choice: exactly the same rows");
});

test("categories: the check is for sellers and admins, read-only and limited", () => {
  const route = read("app/api/catalog-import/categories/route.ts");
  const post = route.slice(route.indexOf("export async function POST"));
  assert.ok(post.indexOf('requireRole("VENDOR") ?? await requireStaff("products", "change")') > 0 && post.indexOf('requireRole("VENDOR") ?? await requireStaff("products", "change")') < post.indexOf("readJsonCapped("));
  assert.doesNotMatch(route, /\.(create|update|delete|upsert)\w*\(|\$execute/);
  assert.equal(CATEGORY_TEXTS_PER_REQUEST, CATEGORY_MATCH_MAX_TEXTS);
});

// ---- Wizard ----------------------------------------------------------------------------------------------------------

test("texts: D1-D13 exactly as approved", () => {
  assert.deepEqual([T.recognisedSome(4), T.recognisedAll, T.recognised, T.unused("A, B"), T.categoriesTitle, T.categoriesHelp, T.categoryRows("Vaza", 3), T.maybe, T.otherCategory, T.choose, T.acceptAll, T.chosen("Qadın > Ayaqqabı"), T.change, T.notChosen], [
    "Tanınan sütunlar: 4. Qalanlarını siyahıdan seçin.", "Lazım olan bütün sütunlar tanındı.", "Tanındı", "Faylda istifadə olunmayan sütunlar: A, B",
    "Kateqoriyaları seçin", "Fayldakı bu kateqoriyalar saytda yoxdur. Hər biri üçün uyğun olanı seçin.", "“Vaza” · 3 sətir", "Bəlkə bu:", "Başqa kateqoriya", "Seçin",
    "Bütün təklifləri qəbul et", "Seçildi: Qadın > Ayaqqabı", "Dəyiş", "Seçim etməsəniz, bu sətirlər əlavə olunmayacaq.",
  ]);
  for (const path of ["components/import-category-choices.tsx", "lib/import-category-choice.ts", "lib/import-category-match.ts"]) {
    assert.doesNotMatch(read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""), /[əƏıİşŞğĞçÇöÖüÜ]/, `${path}: no text of its own`);
  }
});

test("wizard: recognised columns are pre-selected and marked; every request sends the confirmed categories; a new file forgets them", () => {
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /const isRecognised = \(key: string\) => Boolean\(mapping\[key\]\) && mapping\[key\] === recognised\[key\];/);
  assert.match(wizard, /setRecognised\(\{ \.\.\.guessImportMapping\(parsed\.headers\) \}\); setCategoryChoices\(\{\}\);/);
  assert.match(wizard, /const preparedRows = useCallback\(\(\) => withCategoryChoices\(prepareImportRows\(/);
  assert.match(wizard, /setRecognised\(\{\}\); setCategoryChoices\(\{\}\); setFileCategory\(""\); setMode\("create"\)/);
  assert.match(wizard, /useState<ImportMode>\("create"\)/, "the default stays \"Yalnız yeni məhsullar\"");
  const panel = read("components/import-category-choices.tsx");
  assert.equal(panel.match(/onChoices\(/g)?.length, 2, "only the two press handlers choose");
  assert.doesNotMatch(panel.slice(panel.indexOf("useEffect("), panel.indexOf("}, [counts]);")), /onChoices|choose\(/, "never chosen by itself");
});

// ---- Hard rule -------------------------------------------------------------------------------------------------------

test("hard rule: everything that checks, limits or writes the import is byte for byte the old file", () => {
  const BASE = "398458d";
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  let end = "";
  try { git("cat-file", "-e", `${BASE}^{commit}`); end = git("log", "-1", "--format=%H", "--grep=^IMPORT-EASY-1", `${BASE}..HEAD`).trim(); } catch { return; }
  // The working files until the first commit; afterwards this task's own commits, so a later task never fails it.
  const changed = git("diff", "--name-status", "--no-renames", ...(end ? [BASE, end] : [BASE])).split("\n").filter(Boolean).map((line) => line.split("\t")).filter(([status]) => status !== "A").map(([, path]) => path).filter((path) => !path.startsWith("scripts/")).sort();
  assert.deepEqual(changed, [".gitattributes", "app/api/catalog-import/categories/route.ts", "components/vendor-import.tsx", "lib/catalog-import-file.ts", "lib/catalog-import-mapping.ts"]);
  // Named for the reader: none of these is in the list above.
  for (const path of ["lib/product-import.ts", "lib/catalog-import-persistence.ts", "lib/catalog-import-jobs.ts", "lib/catalog-import-job-route.ts", "lib/catalog-import-values.ts", "lib/catalog-import-undo.ts", "lib/catalog-import-template.ts",
    "lib/catalog-image-archive.ts", "lib/import-variant-groups.ts", "lib/import-variant-limit.ts", "lib/import-cell-marks.ts", "lib/subscription-entitlements.ts", "lib/vendor-legacy-import.ts", "app/api/vendor/[storeId]/[section]/route.ts",
    "app/api/vendor/[storeId]/imports/jobs/route.ts", "app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts", "app/api/vendor/[storeId]/imports/jobs/[jobId]/rows/route.ts", "app/api/admin/stores/[storeId]/imports/route.ts",
    "lib/seller-api-stock-price-write.ts", "lib/stock-price-file.ts", "prisma/schema.prisma", "package.json"]) {
    assert.ok(!changed.includes(path), path);
    assert.ok(read(path).length > 0, path);
  }
});
