/**
 * SIZE-2 S7a-3 fixture: import files as sellers had them BEFORE the group / colour / size columns, and the check input.
 * scripts/size-2-s7a-3.test.ts compares the request the wizard sends and the server's answer with hashes recorded from
 * the code before S7a-3 (commit 5372d45). Never change a case or a hash to make that test pass.
 */
import { CELL_MARK } from "@/lib/import-cell-marks";
import type { ImportTableCells } from "@/lib/catalog-import-file";
import type { ImportMode } from "@/lib/product-import";

const OLD_HEADERS = ["Məhsulun adı", "Məhsul kodu (istəyə bağlı)", "Məhsulun təsviri", "Qiymət (AZN)", "Endirimli qiymət (AZN)", "Kateqoriya", "Brend", "Anbar qalığı", "Az stok xəbərdarlığı", "Şəkil ünvanları"];
const table = (headers: readonly string[], rows: readonly (readonly string[])[]) => rows.map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""])));

/** The first template's rows: good, no stock, discount, every kind of error, sample row, update rows, repeated names. */
const templateRows = table(OLD_HEADERS, [
  ["Köynək", "K-1", "Pambıq", "20,50", "", "Geyim > Kişi", "Zara", "5", "2", ""],
  ["Şalvar", "", "", "35", "30", "Geyim > Kişi", "", "", "", "https://cdn.example.com/a.jpg"],
  ["", "K-3", "", "10", "", "Geyim > Kişi", "", "1", "", ""],
  ["Papaq", "K-4", "", "1,250", "", "Naməlum", "YoxBrend", "-1", "x", "ftp://x"],
  ["Nümunə məhsul", "", "Məhsul haqqında qısa məlumat", "10", "", "Geyim > Kişi", "", "0", "5", ""],
  ["Kitab", "OLD-1", "", "12", "", "Kitablar", "", "", "", ""],
  ["Kitab", "OLD-2", "", "8", "", "Kitablar", "", "1", "", ""],
  ["Köynək", "", "", "22", "", "Geyim", "", "3", "", ""],
  ["Təkrar", "k-1", "", "5", "", "Kitablar", "", "0", "0", ""],
]);

/** A seller's own headers: other order, an extra column, a code column that is not called like the template's. */
const OWN_HEADERS = ["Artikul", "Ad", "Endirimli qiymət", "Qiymət", "Bölmə", "Qalıq", "Qeyd", "Ölçü vahidi", "Məhsul qrupu"];
const ownRows = table(OWN_HEADERS, [
  ["A-1", "Fincan", "", "7.40", "Kitablar", "12", "rəf 3", "ədəd", "Mətbəx"],
  ["A-2", "Boşqab", "6", "9,90", "Kitablar", "0", "", "ədəd", "Mətbəx"],
]);

/** Excel facts of the template file: a date price, number cells, a merged name, a hidden row. */
const templateCells: ImportTableCells = {
  rowNumbers: templateRows.map((_, index) => index + 2),
  letters: Object.fromEntries(OLD_HEADERS.map((header, index) => [header, String.fromCharCode(65 + index)])),
  dates: templateRows.map((_, index) => (index === 6 ? { "Qiymət (AZN)": "08.05.2026" } : {}) as Record<string, string>),
  numeric: templateRows.map((_, index) => (index === 1 ? ["Qiymət (AZN)", "Endirimli qiymət (AZN)"] : [])),
  merged: templateRows.map((_, index) => (index === 2 ? ["Məhsulun adı"] : [])),
  hidden: templateRows.map((_, index) => index === 7),
};

export const OLD_IMPORT_FILES: ReadonlyArray<{ name: string; headers: string[]; rows: Record<string, string>[]; cells: ImportTableCells | null }> = [
  { name: "template-without-cells", headers: OLD_HEADERS, rows: templateRows, cells: null },
  { name: "template-with-cells", headers: OLD_HEADERS, rows: templateRows, cells: templateCells },
  { name: "own-headers", headers: OWN_HEADERS, rows: ownRows, cells: null },
];
export const OLD_IMPORT_MODES: readonly ImportMode[] = ["create", "update", "mixed"];
export const OLD_IMPORT_CHECK = {
  categories: [
    { id: "c1", name: "Geyim", slug: "geyim", parentId: null, requiresSize: true },
    { id: "c2", name: "Kişi", slug: "kisi", parentId: "c1", requiresSize: false },
    { id: "c3", name: "Kitablar", slug: "kitablar", parentId: null, requiresSize: false },
  ],
  brands: [{ id: "b1", name: "Zara" }],
  existing: [
    { id: "p1", sku: "OLD-1", name: "Kitab", discountPrice: 11, inventory: { quantity: 3, reserved: 1 } },
    { id: "p2", sku: "A-2", name: "Boşqab", discountPrice: null, inventory: { quantity: 2, reserved: 2 } },
  ],
};
/** The private-use mark must survive in the recorded request (guards the fixture itself). */
export const FIXTURE_MARK = CELL_MARK;
