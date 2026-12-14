/**
 * SELLER-UPLOAD-CHECK-1 S2: the import wizard's automatic column choice, and the "same column twice" check (text N3).
 * Pure (no React), shared by the seller and the admin wizard (components/vendor-import.tsx).
 *
 * Before, each field took the FIRST header matching a loose pattern (`/name|məhsul|ad/` …), so with the seller's own
 * header order "Məhsul kodu, Məhsul adı, Endirimli qiymət, Qiymət" the name became the code column and the price the
 * discount column, and one column could fill two fields. Now:
 *   1. a header equal to the template's header (case and spaces ignored) wins;
 *   2. otherwise the header's WORDS decide, in a fixed field order (code, discount and stock warning before name, price
 *      and stock), with exclusions (a "kod" header is never the name, an "endirim" header never the price);
 *   3. IMPORT-EASY-1: the fields and headers still free: the larger name lists (lib/import-header-aliases.ts: Russian,
 *      Turkish, English, shop programs). The word rules of step 2 no longer take misleading headers (purchase price, "%");
 *   4. a header is never pre-selected for two fields.
 */
import { CATALOG_TEMPLATE_HEADERS } from "@/lib/catalog-import-template";
import { aliasRank, isModelCode, misleadingHeader } from "@/lib/import-header-aliases";

export const IMPORT_FIELD_KEYS = ["name", "sku", "description", "price", "discountPrice", "category", "groupCode", "colour", "size", "brand", "quantity", "lowStockThreshold", "images"] as const;
/** SIZE-2 S7a-3: fields of the wizard only; it turns them into the server's `variants` (lib/import-variant-groups.ts). */
export const IMPORT_GROUP_FIELDS = ["groupCode", "colour", "size"] as const satisfies readonly (typeof IMPORT_FIELD_KEYS)[number][];
export type ImportFieldKey = (typeof IMPORT_FIELD_KEYS)[number];

/** The template header of each field (same order as CATALOG_TEMPLATE_HEADERS); also the wizard's field labels. */
export const IMPORT_FIELD_HEADERS = Object.fromEntries(IMPORT_FIELD_KEYS.map((key, index) => [key, CATALOG_TEMPLATE_HEADERS[index]])) as Record<ImportFieldKey, string>;

/** N3 */
export const duplicateColumnMessage = (column: string) => `Eyni sütun iki sahə üçün seçilib: ${column}. Hər sahəyə ayrı sütun seçin.`;

const normalised = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("az-AZ").replace(/\s+/g, " ");
const words = (header: string) => new Set(normalised(header).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
const any = (set: Set<string>, list: readonly string[]) => list.some((word) => set.has(word));

const CODE = ["sku", "kod", "kodu", "artikul", "barkod", "code"];
const DISCOUNT = ["endirim", "endirimli", "discount", "sale"];
const THRESHOLD = ["xəbərdarlıq", "xəbərdarlığı", "hədd", "həddi", "threshold", "minimum"];
const PRICE = ["qiymət", "qiyməti", "price"];
const BRAND = ["brend", "brendi", "brand", "marka"];
const CATEGORY = ["kateqoriya", "kateqoriyası", "category", "bölmə"];
const NAME = ["ad", "adı", "name", "title", "başlıq"];
const PRODUCT = ["məhsul", "məhsulun", "product"];
const STOCK = ["stok", "anbar", "miqdar", "miqdarı", "qalıq", "qalığı", "say", "quantity", "stock", "qty"];
const DESCRIPTION = ["təsvir", "təsviri", "açıqlama", "description"];
const IMAGES = ["şəkil", "şəkli", "şəkillər", "şəkilləri", "foto", "image", "images", "photo", "photos"];

// SIZE-2 S7a-3: guessed only when the header says nothing else. "Ölçü vahidi" (unit of measure), "Ölçü cədvəli" and
// "Məhsul qrupu" are common in sellers' own files and must never become a size or a group.
const OPTIONAL = ["istəyə", "bağlı"];
const only = (set: Set<string>, required: readonly string[], allowed: readonly string[] = []) => any(set, required) && [...set].every((word) => required.includes(word) || allowed.includes(word) || OPTIONAL.includes(word));
const GROUP = ["qrup", "group"];
const GROUP_CODE = ["kod", "kodu", "code"];
const COLOUR = ["rəng", "rəngi", "color", "colour"];
const SIZE = ["ölçü", "ölçüsü", "size"];

/** Word rules per field, in the order they claim headers. */
const RULES: ReadonlyArray<[ImportFieldKey, (w: Set<string>) => boolean]> = [
  ["groupCode", (w) => any(w, GROUP_CODE) && only(w, GROUP, GROUP_CODE)],
  ["sku", (w) => any(w, CODE)],
  ["discountPrice", (w) => any(w, DISCOUNT)],
  ["lowStockThreshold", (w) => any(w, THRESHOLD)],
  ["price", (w) => any(w, PRICE) && !any(w, DISCOUNT)],
  ["category", (w) => any(w, CATEGORY)],
  ["brand", (w) => any(w, BRAND)],
  ["name", (w) => (any(w, NAME) || (any(w, PRODUCT) && w.size === 1)) && !any(w, [...CODE, ...BRAND, ...CATEGORY, ...PRICE, ...DESCRIPTION, ...IMAGES])],
  ["quantity", (w) => any(w, STOCK) && !any(w, THRESHOLD)],
  ["description", (w) => any(w, DESCRIPTION)],
  ["images", (w) => any(w, IMAGES)],
  ["colour", (w) => only(w, COLOUR)],
  ["size", (w) => only(w, SIZE, ["ayaqqabı", "geyim"])],
];

/** The automatic choice: field -> header ("" = not chosen). Every header is used at most once. */
export function guessImportMapping(headers: readonly string[]): Record<ImportFieldKey, string> {
  const mapping = Object.fromEntries(IMPORT_FIELD_KEYS.map((key) => [key, ""])) as Record<ImportFieldKey, string>;
  const used = new Set<string>();
  for (const key of IMPORT_FIELD_KEYS) {
    const exact = headers.find((header) => !used.has(header) && normalised(header) === normalised(IMPORT_FIELD_HEADERS[key]));
    if (exact) { mapping[key] = exact; used.add(exact); }
  }
  // IMPORT-EASY-1: a model code is the product code only without another code and without a colour or size column.
  const otherCodeOrSizes = headers.some((header) => (!isModelCode(header) && aliasRank("sku", header) !== null) || aliasRank("colour", header) !== null || aliasRank("size", header) !== null);
  for (const [key, rule] of RULES) {
    if (mapping[key]) continue;
    const fits = headers.filter((candidate) => !used.has(candidate) && candidate.trim() && rule(words(candidate)) && !misleadingHeader(key, candidate));
    const header = key === "sku" ? fits.find((candidate) => !isModelCode(candidate)) ?? (otherCodeOrSizes ? undefined : fits[0]) : fits[0];
    if (header) { mapping[key] = header; used.add(header); }
  }
  // IMPORT-EASY-1. The group code comes last: it needs a colour or size column in the same file.
  for (const key of [...IMPORT_FIELD_KEYS.filter((field) => field !== "groupCode"), "groupCode"] as const) {
    if (mapping[key] || (key === "groupCode" && !mapping.colour && !mapping.size)) continue;
    const named = headers.flatMap((header) => { const rank = used.has(header) ? null : aliasRank(key, header); return rank === null ? [] : [{ header, rank }]; });
    const best = named.sort((left, right) => left.rank - right.rank)[0];
    if (best) { mapping[key] = best.header; used.add(best.header); }
  }
  return mapping;
}

/** The first column chosen for two or more fields, or null. */
export function duplicateMappedColumn(mapping: Readonly<Record<string, string>>): string | null {
  const seen = new Set<string>();
  for (const key of IMPORT_FIELD_KEYS) {
    const column = mapping[key];
    if (!column) continue;
    if (seen.has(column)) return column;
    seen.add(column);
  }
  return null;
}

/**
 * IMPORT-STEP2-SIMPLE-1: true when every chosen column is the file's own copy of that field's template header (case
 * and spaces ignored, the same comparison as the guess's first pass), no column is chosen twice, and name, price and
 * category are chosen. Optional fields may be left out. The wizard then shows the column step collapsed.
 */
export function mappingIsExact(headers: readonly string[], mapping: Readonly<Record<string, string>>): boolean {
  if (!mapping.name || !mapping.price || !mapping.category) return false;
  if (duplicateMappedColumn(mapping)) return false;
  return IMPORT_FIELD_KEYS.every((key) => {
    const column = mapping[key];
    return !column || (headers.includes(column) && normalised(column) === normalised(IMPORT_FIELD_HEADERS[key]));
  });
}

/** IMPORT-EASY-1: how many fields the headers of a row name (used to find the header row). */
export function recognisedFieldCount(headers: readonly string[]): number {
  const mapping = guessImportMapping(headers);
  return IMPORT_FIELD_KEYS.filter((key) => mapping[key]).length;
}

/** True when the automatic choice found no field at all (the first row is probably not the header row; text N9). */
export function nothingGuessed(mapping: Readonly<Record<string, string>>): boolean {
  return IMPORT_FIELD_KEYS.every((key) => !mapping[key]);
}
