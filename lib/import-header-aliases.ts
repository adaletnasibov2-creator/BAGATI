/**
 * IMPORT-EASY-1: more accepted column names for the bulk import, used by lib/catalog-import-mapping.ts AFTER the template
 * headers and the older word rules, only for fields and columns that are still free. Only the header text decides, never a
 * value in the column.
 *
 * A name matches when it is the same after foldHeader: letter case, spaces, punctuation and diacritics do not matter
 * ("Кол-во", "КОЛ ВО"; "QIYMET", "Qiymət"; "productName", "Product name"), a lost "ə" of an ANSI file ("Qiym?t") counts
 * as "e", and units ("AZN", "шт.") or a note in brackets ("(KDV dahil)") are left out.
 *
 * A price in another currency ("Цена, руб.", "Fiyat (TL)", "Price USD") is never chosen: BAGATI prices are manats.
 *
 * Brand and photo columns have NO new names (owner decision 2026-12-14): an unknown brand or a photo link to another site
 * refuses the whole row, so such a column is never chosen for the seller.
 */
import type { ImportFieldKey } from "@/lib/catalog-import-mapping";

/** In each list the earlier name wins when a file has several of them. */
export const IMPORT_HEADER_ALIASES: Readonly<Partial<Record<ImportFieldKey, readonly string[]>>> = {
  sku: [
    "Məhsul kodu", "Məhsulun kodu", "Malın kodu", "Mal kodu", "Artikul", "Artikulu", "Kod", "Kodu", "Barkod", "Barkodu", "Ştrix kod", "Ştrixkod",
    "SKU", "SKU code", "Item code", "Product code", "Article", "Article number", "Item number", "Item no", "Code", "Barcode", "EAN", "EAN13", "UPC", "GTIN",
    "Артикул", "Артикул товара", "Код", "Код товара", "Код номенклатуры", "Номенклатура.Артикул", "Номенклатура.Код", "Штрихкод", "Штрих-код", "Баркод",
    "Stok kodu", "Ürün kodu", "Ürün barkodu", "Malzeme kodu",
  ],
  name: [
    "Məhsulun adı", "Məhsul adı", "Malın adı", "Mal adı", "Malın adı və növü", "Əmtəənin adı", "Ad", "Adı", "Məhsul", "Mal", "Nomenklatura", "Başlıq",
    "Product name", "Item name", "Name", "Title", "Product title", "Product", "Item",
    "Наименование", "Наименование товара", "Название", "Название товара", "Номенклатура", "Номенклатура.Наименование", "Товар", "Имя товара",
    "Ürün adı", "Ürün ismi", "Ürün", "Stok adı", "Malzeme adı", "Başlık",
  ],
  price: [
    "Satış qiyməti", "Pərakəndə qiymət", "Pərakəndə satış qiyməti", "Qiymət", "Qiyməti", "Məhsulun qiyməti", "Son qiymət",
    "Price", "Sales price", "Selling price", "Retail price", "Unit price", "Regular price",
    "Цена", "Цена продажи", "Розничная цена", "Цена розничная", "Цена за единицу", "Цена за шт", "Стоимость",
    "Satış fiyatı", "Fiyat", "Fiyatı", "Birim fiyat", "Birim fiyatı", "Perakende fiyat", "Perakende satış fiyatı", "Piyasa satış fiyatı", "Liste fiyatı",
  ],
  discountPrice: [
    "Endirimli qiymət", "Endirimli satış qiyməti", "Endirimdən sonrakı qiymət", "Aksiya qiyməti", "Kampaniya qiyməti",
    "Discount price", "Discounted price", "Sale price", "Special price", "Promo price",
    "Цена со скидкой", "Акционная цена", "Цена по акции", "Цена акции",
    "İndirimli fiyat", "İndirimli fiyatı", "İndirimli satış fiyatı", "Kampanya fiyatı", "Kampanyalı fiyat",
  ],
  category: [
    "Kateqoriya", "Kateqoriyası", "Məhsulun kateqoriyası", "Məhsul kateqoriyası", "Bölmə", "Bölməsi", "Məhsul qrupu", "Mal qrupu",
    "Category", "Category name", "Product category", "Product type", "Department",
    "Категория", "Категория товара", "Раздел", "Группа", "Группа товаров", "Группа товара", "Товарная группа", "Номенклатурная группа", "Вид товара",
    "Kategori", "Kategori adı", "Kategorisi", "Ürün kategorisi", "Ürün grubu", "Reyon",
  ],
  quantity: [
    "Anbar qalığı", "Qalıq", "Qalığı", "Stok", "Stok sayı", "Stok miqdarı", "Stokda", "Miqdar", "Miqdarı", "Say", "Sayı", "Ədəd", "Anbarda", "Cari qalıq",
    "Stock", "Stock quantity", "Quantity", "Qty", "In stock", "On hand", "Quantity on hand", "Available", "Available quantity", "Inventory", "Balance",
    "Остаток", "Остатки", "Остаток на складе", "Конечный остаток", "Количество", "Количество на складе", "Кол-во", "Наличие", "В наличии",
    "Stok adedi", "Stok miktarı", "Ürün stok adedi", "Miktar", "Adet", "Mevcut stok", "Kalan miktar",
  ],
  lowStockThreshold: [
    "Az stok xəbərdarlığı", "Az stok həddi", "Minimum qalıq", "Minimal qalıq", "Minimum stok", "Minimal stok",
    "Low stock", "Low stock threshold", "Minimum stock", "Min stock", "Reorder level", "Reorder point",
    "Минимальный остаток", "Мин. остаток", "Неснижаемый остаток",
    "Minimum stok seviyesi", "Kritik stok", "Kritik stok seviyesi", "Asgari stok",
  ],
  description: [
    "Təsvir", "Təsviri", "Məhsulun təsviri", "Məhsul təsviri", "Ətraflı məlumat", "Məhsul haqqında", "Açıqlama", "İzah",
    "Description", "Product description", "Long description", "Details",
    "Описание", "Описание товара", "Полное описание", "Подробное описание",
    "Açıklama", "Ürün açıklaması", "Ürün detayı", "Detay",
  ],
  colour: ["Rəng", "Rəngi", "Məhsulun rəngi", "Colour", "Color", "Цвет", "Цвет товара", "Renk", "Rengi", "Ürün rengi"],
  size: ["Ölçü", "Ölçüsü", "Geyim ölçüsü", "Razmer", "Size", "Размер", "Размер одежды", "Размер обуви", "Beden", "Beden ölçüsü", "Ayakkabı numarası"],
  // Only with a colour or size column in the same file (see the mapping): one code for all sizes of a model.
  groupCode: ["Qrup kodu", "Model kodu", "Group code", "Model code", "Parent SKU", "Код модели", "Код группы размеров", "Grup kodu"],
};

const UNITS: readonly string[] = ["azn", "man", "manat", "ман", "eded", "шт", "штук", "pcs", "adet"];
const LETTERS: Record<string, string> = { ə: "e", ı: "i", ё: "е" };

/** Lower case without diacritics; a "?" touching a letter is a lost "ə"; everything else that is no letter or digit = space. */
export function foldHeader(header: string): string {
  return header.normalize("NFKC").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/[İI]/g, "i").toLowerCase()
    .replace(/(?<=\p{L})\?|\?(?=\p{L})/gu, "e")
    .replace(/[əıё]/g, (letter) => LETTERS[letter]).normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** The comparable forms of a file header: whole, and without brackets; units dropped, unless nothing would be left. */
function headerForms(header: string): string[] {
  const form = (text: string) => {
    const words = foldHeader(text).split(" ").filter(Boolean);
    const named = words.filter((word) => !UNITS.includes(word));
    return (named.length ? named : words).join("");
  };
  return [...new Set([form(header), form(header.replace(/\([^)]*\)|\[[^\]]*\]/g, " "))])].filter(Boolean);
}

const FOREIGN_MONEY = ["rub", "rubl", "руб", "рубль", "рублей", "р", "tl", "try", "lira", "usd", "dollar", "eur", "euro", "avro", "доллар", "евро", "gel"];
const inForeignMoney = (header: string) => /[$€₽₺£]/.test(header) || foldHeader(header).split(" ").some((word) => FOREIGN_MONEY.includes(word));

/** Place of the header in the field's list (0 = best), or null when it is none of its names. */
export function aliasRank(field: ImportFieldKey, header: string): number | null {
  if ((field === "price" || field === "discountPrice") && inForeignMoney(header)) return null;
  const forms = headerForms(header);
  const index = (IMPORT_HEADER_ALIASES[field] ?? []).findIndex((alias) => forms.includes(headerForms(alias)[0]));
  return index < 0 ? null : index;
}

const has = (header: string, list: readonly string[]) => { const words = new Set(foldHeader(header).split(" ")); return list.some((word) => words.has(word)); };
const PERCENT = ["faiz", "faizi", "percent", "процент", "yuzde", "orani"];
const AMOUNT = ["mebleg", "meblegi", "cemi", "total", "amount", "сумма", "итого", "tutar", "toplam"];
/** What the shop paid, wholesale and old prices: never the price a buyer should see. */
const OTHER_PRICE = ["alis", "maya", "topdan", "kohne", "evvelki", "cost", "purchase", "wholesale", "old", "закупочная", "закупки", "оптовая", "старая", "себестоимость", "maliyet", "toptan", "eski"];
const OTHER_STOCK = ["satilan", "satilib", "sold", "rezerv", "reserved", "qiymet", "qiymeti"];
/** Names of something else than the product. */
const OTHER_NAME = ["magaza", "magazanin", "satici", "saticinin", "musteri", "firma", "sirket", "vahid", "anbar", "depo", "istehsalci", "store", "vendor", "supplier", "customer", "company"];
const OTHER_CODE = ["kateqoriya", "kateqoriyasi", "category", "brend", "brendi", "brand", "marka"];

/**
 * True when the older word rules must NOT take this header for the field, although one of their words is in it: "Alış
 * qiyməti" (purchase price) was taken as the selling price, "Endirim %" as the discounted price, "Kateqoriya kodu" as the
 * code. The seller can still choose such a column by hand.
 */
export function misleadingHeader(field: ImportFieldKey, header: string): boolean {
  if ((field === "price" || field === "discountPrice") && inForeignMoney(header)) return true;
  // The whole header is a known name of another field: "Stok adı" (Turkish: the product's name) is no stock number.
  if (aliasRank(field, header) === null && Object.keys(IMPORT_HEADER_ALIASES).some((other) => other !== field && other !== "groupCode" && aliasRank(other as ImportFieldKey, header) !== null)) return true;
  if (field === "name") return has(header, OTHER_NAME);
  if (field === "price") return has(header, [...OTHER_PRICE, ...AMOUNT, ...PERCENT]) || header.includes("%");
  if (field === "discountPrice") return has(header, [...AMOUNT, ...PERCENT]) || header.includes("%");
  if (field === "quantity") return has(header, [...AMOUNT, ...OTHER_STOCK]);
  if (field === "sku") return has(header, OTHER_CODE);
  if (field === "category" || field === "brand") return has(header, ["kod", "kodu", "code", "id"]);
  return false;
}
/** A model code repeats for every size, so it is the product code only when the file has no other code. */
export const isModelCode = (header: string) => aliasRank("groupCode", header) !== null || has(header, ["model", "modelin"]);
