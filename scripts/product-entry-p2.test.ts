/**
 * PRODUCT-ENTRY-P2: import safety (seller AND admin where they share code).
 *   H1/H2 category paths, H3 "an empty cell keeps the value", hidden Excel rows refused, H4 "no photo = no publish",
 *   photo-ZIP reasons with the file name and the unmatched list, and the seller "undo this import" rules.
 *
 * Real files in scripts/fixtures/product-entry/ (made by Microsoft Excel 16 / Windows Explorer on a PC with the
 * Azerbaijani regional format; only the author in docProps/core.xml was replaced by "BAGATI"):
 *   hidden-rows.xlsx            the P1 typed template; rows 4 and 6 hidden by hand, row 8 hidden by a filter
 *   update-keep.xlsx            an update file typed in Excel; K-UPD-1 has only name / price / category filled
 *   update-no-description.xlsx  an update file with only code / name / price / category columns
 *   seller-own.xlsx             (from P1) a seller's own list: row 4 hidden, row 10 "Ayaqqabi", row 12 "Kişi > Ayaqqabi"
 *   zips/explorer-folder.zip    a folder zipped by Windows Explorer (Send to > Compressed folder): real JPG/PNG photos
 *                               inside "Sekiller/" plus Thumbs.db and desktop.ini
 *   zips/*.zip                  the PRODUCT-ENTRY-AUDIT-1 photo ZIPs (folder, Mac, .DS_Store, Thumbs.db, HEIC, 13th photo,
 *                               201 photos, unmatched names, same name twice)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { getProductPublicationBlockers, publishEligibleDraftProducts, type DraftProductCandidate } from "../lib/admin-store-product-publishing";
import { CatalogImageArchiveError, matchCatalogImagesToRows, parseCatalogImageArchive } from "../lib/catalog-image-archive";
import { readCatalogImportFile } from "../lib/catalog-import-file";
import { guessImportMapping } from "../lib/catalog-import-mapping";
import { persistCatalogImportChunk } from "../lib/catalog-import-persistence";
import { suggestImportCategory } from "../lib/catalog-import-values";
import { adminStoreDraftsHref, archiveFileErrorText, importBlockReason, unmatchedPhotosText } from "../lib/catalog-import-wizard";
import { decodeRowCells, encodeRowCells, prepareImportRows } from "../lib/import-cell-marks";
import { PRODUCT_ENTRY_P2_TEXT } from "../lib/product-entry-p2-text";
import { checkImportRows, importUpdateData, resolveImportCategory, type ImportCategory, type ImportExistingProduct } from "../lib/product-import";
import { publishChecklist, readProductForm } from "../lib/seller-panel-3";
import { checkVendorProductActivation } from "../lib/vendor-product-publication";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const fixture = (name: string) => readFileSync(join(process.cwd(), "scripts", "fixtures", "product-entry", name));
const bufferOf = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

/** The approved texts, exactly as in release-output/product-entry-audit-1-phase0.md section F (+ the hidden-row text). */
const APPROVED = {
  F3: "Boş xanalar mövcud məlumatı silmir.",
  F5a: "Uyğun gəlməyən şəkillər: {fayllar}",
  F5b: "Bir ZIP-də ən çox 200 şəkil ola bilər. Şəkilləri bir neçə ZIP-ə bölün.",
  F5c: "{fayl}: bu format qəbul edilmir. JPG, PNG və ya WebP istifadə edin.",
  F5d: "{fayl}: fayl adı məhsul kodu olmalıdır, məsələn K-1.jpg.",
  F5e: "{fayl}: bir məhsula ən çox 12 şəkil olar.",
  F5f: "{fayl}: şəkil 5 MB-dan böyükdür.",
  F6a: "Bu idxalın qaralamalarını sil",
  F6b: "{say} qaralama silinəcək. Aktiv və satılmış məhsullara toxunulmur. Davam edilsin?",
  F6c: "{say} qaralama silindi.",
  F7: "Mağazanın qaralamalarına bax",
  G4a: "Ən azı bir şəkil əlavə edin.",
  HIDDEN: "Bu sətir Excel-də gizlədilib. Sətri göstərin və ya silin.",
} as const;

/** The production gender tree (the same child name under several parents; the first got the plain slug). */
const CATEGORIES: ImportCategory[] = [
  { id: "t-qadin", name: "Qadın", slug: "qadin", parentId: null },
  { id: "t-kisi", name: "Kişi", slug: "kisi", parentId: null },
  { id: "t-usaq", name: "Uşaq", slug: "usaq", parentId: null },
  { id: "t-elek", name: "Elektronika", slug: "elektronika", parentId: null },
  { id: "c-qadin-ayaq", name: "Ayaqqabı", slug: "ayaqqabi", parentId: "t-qadin" },
  { id: "c-kisi-ayaq", name: "Ayaqqabı", slug: "kisi-ayaqqabi", parentId: "t-kisi" },
  { id: "c-usaq-ayaq", name: "Ayaqqabı", slug: "usaq-ayaqqabi", parentId: "t-usaq" },
  { id: "c-qadin-gey", name: "Geyim", slug: "qadin-geyim", parentId: "t-qadin" },
  { id: "c-kisi-gey", name: "Geyim", slug: "kisi-geyim", parentId: "t-kisi" },
  { id: "c-tel", name: "Telefonlar", slug: "telefonlar", parentId: "t-elek" },
  { id: "c-saat", name: "Saatlar", slug: "elektronika-saatlar", parentId: "t-elek" },
];
const BRANDS = [{ id: "b-yerli", name: "Yerli" }];

async function runFile(name: string, mode: "create" | "update" | "mixed" = "create", existing: ImportExistingProduct[] = []) {
  const bytes = fixture(name);
  const table = await readCatalogImportFile({ name, text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bufferOf(bytes) });
  const mapping = Object.fromEntries(Object.entries(guessImportMapping(table.headers)).filter(([, column]) => column));
  const sent = prepareImportRows(table.rows, table.cells, mapping);
  const checked = checkImportRows({ rows: sent, mapping, mode, categories: CATEGORIES, brands: BRANDS, existing });
  const byName = (productName: string) => {
    const row = checked.find((item) => item.product.name === productName);
    assert.ok(row, `row ${productName}`);
    return row;
  };
  return { table, mapping, sent, checked, byName };
}
const errorOf = (value: string) => { const result = resolveImportCategory(CATEGORIES, value); return "error" in result ? result.error : null; };
const idOf = (value: string) => resolveImportCategory(CATEGORIES, value).category?.id ?? null;

// ------------------------------------------------------------------ texts

test("the approved texts are used exactly (F3, F5a-f, F6a-c, F7, G4a, hidden row)", () => {
  const t = PRODUCT_ENTRY_P2_TEXT;
  assert.equal(t.emptyCellsKeep, APPROVED.F3);
  assert.equal(t.unmatchedPhotos("K-9.jpg, K-1 (2).jpg"), APPROVED.F5a.replace("{fayllar}", "K-9.jpg, K-1 (2).jpg"));
  assert.equal(t.tooManyPhotos, APPROVED.F5b);
  assert.equal(t.photoFormat("K-1.HEIC"), APPROVED.F5c.replace("{fayl}", "K-1.HEIC"));
  assert.equal(t.photoName("şəkil.jpg"), APPROVED.F5d.replace("{fayl}", "şəkil.jpg"));
  assert.equal(t.photoOrder("K-1__13.jpg"), APPROVED.F5e.replace("{fayl}", "K-1__13.jpg"));
  assert.equal(t.photoSize("K-1.jpg"), APPROVED.F5f.replace("{fayl}", "K-1.jpg"));
  assert.equal(t.undoButton, APPROVED.F6a);
  assert.equal(t.undoConfirm(12), APPROVED.F6b.replace("{say}", "12"));
  assert.equal(t.undoDone(12), APPROVED.F6c.replace("{say}", "12"));
  assert.equal(t.adminDraftsLink, APPROVED.F7);
  assert.equal(t.photoRequired, APPROVED.G4a);
  assert.equal(t.hiddenRow, APPROVED.HIDDEN);
  assert.deepEqual(Object.keys(t).length, 13, "no other text in the module");
});

// ------------------------------------------------------------------ H1 / H2 categories

test("H1: a single value never lands in a subcategory by its slug alone; exact names and full paths first", () => {
  // The audit case: "Ayaqqabi" (Latin i) was the slug of Qadın > Ayaqqabı and was silently accepted.
  assert.equal(idOf("Ayaqqabi"), null);
  assert.match(errorOf("Ayaqqabi") ?? "", /^Kateqoriya adı birmənalı deyil: Ayaqqabi \("Üst > Alt" yazın\)$/);
  assert.match(errorOf("ayaqqabi") ?? "", /birmənalı deyil/);
  assert.match(errorOf("Ayaqqabı") ?? "", /birmənalı deyil/, "the exact shared name stays ambiguous");
  // A subcategory slug whose name is unique: refused with the existing suggestion text and the full path.
  assert.equal(errorOf("elektronika-saatlar"), "Kateqoriya tapılmadı: elektronika-saatlar. Bəlkə: Elektronika > Saatlar?");
  // Kept: a unique subcategory NAME, a top-level slug or name, full paths by names or slugs.
  assert.equal(idOf("Telefonlar"), "c-tel");
  assert.equal(idOf("telefonlar"), "c-tel", "the slug equals the name here: matched by name");
  assert.equal(idOf("Saatlar"), "c-saat");
  assert.equal(idOf("qadin"), "t-qadin");
  assert.equal(idOf("Kişi"), "t-kisi");
  assert.equal(idOf("Qadın > Ayaqqabı"), "c-qadin-ayaq");
  assert.equal(idOf("Kişi > Ayaqqabı"), "c-kisi-ayaq");
  assert.equal(idOf("kisi > kisi-ayaqqabi"), "c-kisi-ayaq");
  assert.equal(idOf("Uşaq>Ayaqqabı"), "c-usaq-ayaq");
  // A path never lands under another parent: the plain slug "ayaqqabi" belongs to Qadın, not to Kişi.
  assert.equal(idOf("Kişi > ayaqqabi"), null);
});

test("H2: the suggestion stays inside the parent that was written", () => {
  assert.equal(errorOf("Kişi > Ayaqqabi"), "Kateqoriya tapılmadı: Kişi > Ayaqqabi. Bəlkə: Kişi > Ayaqqabı?");
  assert.equal(errorOf("Uşaq > Ayaqabı"), "Kateqoriya tapılmadı: Uşaq > Ayaqabı. Bəlkə: Uşaq > Ayaqqabı?");
  assert.equal(errorOf("kisi > Geyimm"), "Kateqoriya tapılmadı: kisi > Geyimm. Bəlkə: Kişi > Geyim?", "parent by slug");
  assert.equal(suggestImportCategory(CATEGORIES, "Kişi > Ayaqqabi"), "Kişi > Ayaqqabı");
  // No known parent: as before (all categories).
  assert.equal(suggestImportCategory(CATEGORIES, "Telefonlr"), "Elektronika > Telefonlar");
  assert.equal(suggestImportCategory(CATEGORIES, "Mebel > Telefonlr"), "Elektronika > Telefonlar");
});

test("H1/H2 on the real seller file: row 10 no longer goes to women's shoes, row 12 suggests the men's shoes", async () => {
  const { byName } = await runFile("seller-own.xlsx");
  const one = byName("Bir söz kateqoriya");
  assert.equal(one.status, "INVALID");
  assert.equal(one.product.categoryId, null);
  assert.deepEqual(one.errors, ["G10 xanası, “Kateqoriya”: Kateqoriya adı birmənalı deyil: Ayaqqabi (\"Üst > Alt\" yazın)"]);
  assert.deepEqual(byName("Səhv valideyn").errors, ["G12 xanası, “Kateqoriya”: Kateqoriya tapılmadı: Kişi > Ayaqqabi. Bəlkə: Kişi > Ayaqqabı?"]);
  assert.equal(byName("Qadın çəkməsi").product.categoryId, "c-qadin-ayaq");
  assert.equal(byName("Kişi köynəyi ğüşıöçə").product.categoryId, "c-kisi-gey");
});

// ------------------------------------------------------------------ hidden rows

test("hidden Excel rows (by hand or by a filter) are refused with the approved text; the others are unchanged", async () => {
  const { table, checked } = await runFile("hidden-rows.xlsx");
  assert.deepEqual(table.cells.hidden, [false, false, true, false, true, false, true, false], "rows 4, 6 (by hand) and 8 (filter)");
  const byRow = new Map(checked.map((row) => [row.excelRow, row]));
  for (const row of [4, 6, 8]) {
    assert.equal(byRow.get(row)?.status, "INVALID", `row ${row}`);
    assert.equal(byRow.get(row)?.errors[0], `A${row} xanası, “Məhsulun adı”: ${APPROVED.HIDDEN}`);
  }
  for (const row of [3, 5, 7, 9]) assert.equal(byRow.get(row)?.status, "VALID", `row ${row}`);
  // E8 (P1) is kept: the template's sample row is still refused.
  assert.match(byRow.get(2)?.errors[0] ?? "", /Bu nümunə sətirdir/);
  const seller = await runFile("seller-own.xlsx");
  assert.deepEqual(seller.byName("Gizli sətir").errors, [`B4 xanası, “Ad”: ${APPROVED.HIDDEN}`]);
});

test("hidden rows: the row marker round-trips; files without hidden rows and old clients are unchanged", async () => {
  assert.deepEqual(decodeRowCells(encodeRowCells({ row: 7, columns: { name: "A" }, hidden: true })), { row: 7, columns: { name: "A" }, hidden: true });
  assert.deepEqual(decodeRowCells(encodeRowCells({ row: 7, columns: { name: "A" } })), { row: 7, columns: { name: "A" } });
  assert.deepEqual(decodeRowCells(JSON.stringify({ row: 7, columns: {}, hidden: "yes" })), { row: 7, columns: {} }, "only true counts");
  const plain = await runFile("new-template-typed.xlsx");
  assert.equal(plain.table.cells.hidden, undefined, "no hidden row -> no key (P1 shape unchanged)");
  const old = checkImportRows({ rows: [{ Ad: "Köynək", Qiymət: "10", Kateqoriya: "Qadın > Geyim" }], mapping: { name: "Ad", price: "Qiymət", category: "Kateqoriya" }, mode: "create", categories: CATEGORIES, brands: [], existing: [] });
  assert.equal(old[0].status, "VALID");
});

// ------------------------------------------------------------------ H3 empty cells keep values

const EXISTING: ImportExistingProduct[] = [
  { id: "p-1", sku: "k-upd-1", name: "Köynək", discountPrice: "25.00", inventory: { quantity: 9, reserved: 0 } },
  { id: "p-2", sku: "k-upd-2", name: "Şalvar", discountPrice: null, inventory: { quantity: 3, reserved: 0 } },
  { id: "p-3", sku: "k-upd-3", name: "Ətək", discountPrice: "15.00", inventory: { quantity: 2, reserved: 0 } },
];

test("H3 (real Excel update file): empty cells plan NO change; only filled cells change; a kept discount must stay below the price", async () => {
  for (const mode of ["update", "mixed"] as const) {
    const { byName } = await runFile("update-keep.xlsx", mode, EXISTING);
    const keep = byName("Köynək yenilənmiş");
    assert.equal(keep.status, "VALID", mode);
    assert.equal(keep.action, "update");
    assert.deepEqual(
      { description: keep.product.description, discountPrice: keep.product.discountPrice, brandId: keep.product.brandId, quantity: keep.product.quantity, lowStockThreshold: keep.product.lowStockThreshold, images: keep.product.images },
      { description: null, discountPrice: null, brandId: null, quantity: null, lowStockThreshold: null, images: [] },
      "null / [] = keep",
    );
    assert.deepEqual(importUpdateData(keep.product), { name: "Köynək yenilənmiş", price: "30", categoryId: "c-qadin-gey" }, "only filled fields are written");
    const all = byName("Şalvar yenilənmiş");
    assert.equal(all.status, "VALID");
    assert.deepEqual(importUpdateData(all.product), { name: "Şalvar yenilənmiş", price: "40", description: "Yeni təsvir", discountPrice: "35.5", categoryId: "c-qadin-gey", brandId: "b-yerli" });
    // SMALL-FIXES-2 D (owner decision): the stock of an existing product is never taken from the file (null = kept).
    assert.deepEqual([all.product.quantity, all.product.lowStockThreshold], [null, 2]);
    const refused = byName("Ətək");
    assert.equal(refused.status, "INVALID");
    assert.deepEqual(refused.errors, ["D4 xanası, “Endirimli qiymət (AZN)”: Endirimli qiymət əsas qiymətdən aşağı olmalıdır"]);
  }
});

test("H3: a file without the description / discount / brand / stock columns keeps all of them", async () => {
  const { checked, mapping } = await runFile("update-no-description.xlsx", "update", EXISTING);
  assert.equal(mapping.description, undefined);
  assert.equal(checked[0].status, "VALID");
  assert.deepEqual(importUpdateData(checked[0].product), { name: "Köynək ikinci ad", price: "31", categoryId: "c-qadin-gey" });
  assert.equal(checked[0].product.lowStockThreshold, null);
  // New rows keep the old defaults (stock 0, low-stock level 5).
  const created = checkImportRows({ rows: [{ Ad: "Yeni", Qiymət: "5", Kateqoriya: "Qadın > Geyim" }], mapping: { name: "Ad", price: "Qiymət", category: "Kateqoriya" }, mode: "create", categories: CATEGORIES, brands: [], existing: [] });
  assert.deepEqual([created[0].product.quantity, created[0].product.lowStockThreshold], [0, 5]);
});

function persistFake(inventory: Array<{ id: string; productId: string; quantity: number; reserved: number; lowStockThreshold: number }>) {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const tx = {
    product: { createMany: async () => ({ count: 0 }) },
    productVariant: { createMany: async () => ({ count: 0 }) },
    inventory: { findMany: async () => inventory, createMany: async () => ({ count: 0 }) },
    inventoryAdjustment: { createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }) },
    $executeRaw: async (query: { sql: string; values: unknown[] }) => { statements.push(query); return query.sql.includes('"Product"') ? 1 : 1; },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, statements };
}

test("H3 seller job SQL: COALESCE keeps description, discount, brand, category; stock and low-stock level kept one by one", async () => {
  const { checked } = await runFile("update-keep.xlsx", "update", EXISTING);
  const keep = checked.find((row) => row.product.name === "Köynək yenilənmiş")!;
  const { tx, statements } = persistFake([{ id: "inv-1", productId: "p-1", quantity: 9, reserved: 0, lowStockThreshold: 3 }]);
  await persistCatalogImportChunk({ tx, storeId: "store-1", actorUserId: "seller-1", rows: [keep] });
  assert.equal(statements.length, 1, "stock and level both empty: the stock row is not written at all");
  const sql = statements[0].sql.replace(/\s+/g, " ");
  for (const column of ["description", "discountPrice", "categoryId", "brandId"]) {
    assert.ok(sql.includes(`"${column}" = COALESCE(incoming.${column === "description" ? "description" : `"${column}"`}, product."${column}")`), column);
  }
  // Only the level filled: the stock stays 9, the level changes; no stock history row (delta 0).
  const levelOnly = { ...keep, product: { ...keep.product, lowStockThreshold: 1 } };
  const second = persistFake([{ id: "inv-1", productId: "p-1", quantity: 9, reserved: 0, lowStockThreshold: 3 }]);
  await persistCatalogImportChunk({ tx: second.tx, storeId: "store-1", actorUserId: "seller-1", rows: [levelOnly] });
  assert.equal(second.statements.length, 2);
  assert.match(second.statements[1].sql, /UPDATE "Inventory"/);
  assert.deepEqual(second.statements[1].values, ["inv-1", 9, 1]);
  // Only the stock filled: the level stays 3.
  const stockOnly = { ...keep, product: { ...keep.product, quantity: 4 } };
  const third = persistFake([{ id: "inv-1", productId: "p-1", quantity: 9, reserved: 0, lowStockThreshold: 3 }]);
  await persistCatalogImportChunk({ tx: third.tx, storeId: "store-1", actorUserId: "seller-1", rows: [stockOnly] });
  assert.deepEqual(third.statements[1].values, ["inv-1", 4, 3]);
});

test("H3: the two one-request imports (admin, seller legacy) write importUpdateData and keep an empty low-stock level", () => {
  const admin = read("app/api/admin/stores/[storeId]/imports/route.ts");
  assert.match(admin, /data: importUpdateData\(value\),/);
  assert.doesNotMatch(admin, /data: \{\n\s+name: value\.name,\n\s+description: value\.description,/, "the old update (every field overwritten) is gone");
  assert.match(admin, /lowStockThreshold: value\.lowStockThreshold \?\? inventory\.lowStockThreshold/);
  assert.match(admin, /select: \{ id: true, sku: true, name: true, discountPrice: true \}/);
  const legacy = read("app/api/vendor/[storeId]/[section]/route.ts");
  assert.match(legacy, /await tx\.product\.updateMany\(\{where:\{id:row\.existingId,storeId\},data:importUpdateData\(value\)\}\);/);
  assert.match(legacy, /lowStockThreshold:value\.lowStockThreshold\?\?inv\.lowStockThreshold/);
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts"), /discountPrice: true,/);
  assert.match(read("components/vendor-import.tsx"), /\{mode !== "create" && <span className="text-xs text-slate-600">\{PRODUCT_ENTRY_P2_TEXT\.emptyCellsKeep\}<\/span>\}/, "F3 under the mode choice");
});

// ------------------------------------------------------------------ H4 photo required to publish

const candidate = (images: string[]): DraftProductCandidate => ({
  id: "p", name: "Köynək", description: null, price: "20.00", discountPrice: null, categoryId: "c", category: { isActive: true },
  images, inventory: [{ variantId: null, quantity: 3, reserved: 0 }], variants: [],
});

test("H4: no photo -> the G4a blocker (every publish path uses this function); a photo -> ready", () => {
  assert.deepEqual(getProductPublicationBlockers(candidate([])), [APPROVED.G4a]);
  assert.deepEqual(getProductPublicationBlockers(candidate(["  "])), [APPROVED.G4a], "an empty URL is not a photo");
  assert.deepEqual(getProductPublicationBlockers(candidate(["/uploads/vendors/s/a.jpg"])), []);
  assert.deepEqual(getProductPublicationBlockers(candidate([]), { requirePhoto: false }), [], "admin edit of an already active product only");
  // Seller activation (single "Aktiv et", bulk "Aktiv et" and the edit form) goes through checkVendorProductActivation.
  const store = { status: "ACTIVE", isActive: true, legalInfoApproved: true, adminManaged: false, vendorActive: true, cityActive: true, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Synthetic Seller", voen: "1234567890", legalAddress: null, subscriptionStatus: "ACTIVE", planSlug: "basic", planActive: true, periodStart: null, periodEnd: null, complimentary: null };
  assert.deepEqual(checkVendorProductActivation({ store, product: candidate([]), activeProductCount: 0 }), { ok: false, reason: "PRODUCT_NOT_READY", blockers: [APPROVED.G4a] });
  // The seller form checklist reads the uploader's hidden "images" field.
  const form = new Map([["name", "Köynək"], ["price", "20"], ["categoryId", "c"], ["quantity", "3"], ["images", ""]]);
  const state = readProductForm({ get: (key) => form.get(key) ?? null }, { categoryActive: () => true });
  assert.deepEqual(publishChecklist(state), [APPROVED.G4a]);
  form.set("images", "/uploads/vendors/s/a.jpg\n/uploads/vendors/s/b.jpg");
  assert.deepEqual(readProductForm({ get: (key) => form.get(key) ?? null }, { categoryActive: () => true }).images, ["/uploads/vendors/s/a.jpg", "/uploads/vendors/s/b.jpg"]);
  assert.deepEqual(publishChecklist(readProductForm({ get: (key) => form.get(key) ?? null }, { categoryActive: () => true })), []);
});

test("H4: admin publish-drafts / store activation / approval skip a photo-less draft with G4a and publish the rest", async () => {
  const drafts = [{ ...candidate([]), id: "a-no-photo", name: "Fotosuz", status: "DRAFT" }, { ...candidate(["/uploads/vendors/s/a.jpg"]), id: "b-photo", name: "Fotolu", status: "DRAFT" }];
  const updated: string[] = [];
  const tx = {
    $queryRaw: async () => [],
    product: {
      findMany: async () => drafts,
      count: async () => 0,
      updateMany: async ({ where }: { where: { id: string } }) => { updated.push(where.id); return { count: 1 }; },
    },
    auditLog: { create: async () => ({}) },
  };
  const result = await publishEligibleDraftProducts(tx as unknown as Prisma.TransactionClient, { storeId: "s", actorId: "admin", plan: "BASIC", storeBlockers: [] });
  assert.deepEqual(result.published.map((row) => row.id), ["b-photo"]);
  assert.deepEqual(result.skipped, [{ id: "a-no-photo", name: "Fotosuz", reasons: [APPROVED.G4a] }]);
  assert.deepEqual(updated, ["b-photo"]);
});

test("H4: every publish path loads the photos; the seller create-as-active refuses without one; the admin edit check does not", () => {
  assert.match(read("lib/store-product-create.ts"), /if \(!value\.images\.some\(\(url\) => url\.trim\(\)\)\) return NextResponse\.json\(\{ error: PRODUCT_ENTRY_P2_TEXT\.photoRequired \}, \{ status: 422 \}\);/);
  assert.match(read("lib/vendor-product-patch.ts"), /images: values\.images,\n\s+inventory: candidateInventory,/);
  assert.match(read("lib/admin-product-safety.ts"), /categoryId: true, status: true, images: true,/);
  // SIZE-1 S3 adds requireSize: false to the same call (same reason: an old active product stays editable).
  assert.match(read("lib/admin-product-safety.ts"), /return getProductPublicationBlockers\(product, \{ requirePhoto: false(, requireSize: false)?(, requireStock: false)? \}\);/);
  // The other paths read the whole product row (Prisma include = every scalar field, images too).
  assert.match(read("lib/admin-store-product-publishing.ts"), /const drafts = await tx\.product\.findMany\(\{\n\s+where: \{ storeId: input\.storeId, status: "DRAFT" \},\n\s+include: \{/);
  assert.match(read("lib/product-removal.ts"), /tx\.product\.findMany\(\{ where: \{ id: \{ in: foundIds \}, \.\.\.\(input\.storeId \? \{ storeId: input\.storeId \} : \{\}\) \}, include: productDetailInclude \}\)/);
  assert.match(read("app/api/admin/[...resource]/route.ts"), /const current = await tx\.product\.findUnique\(\{\n\s+where: \{ id \},\n\s+include: \{/);
});

// ------------------------------------------------------------------ photo ZIPs

async function zip(name: string) {
  const bytes = fixture(join("zips", name));
  return parseCatalogImageArchive(new File([bufferOf(bytes)], name, { type: "application/zip" }));
}
async function zipError(name: string): Promise<{ code: string; text: string | null }> {
  try { await zip(name); } catch (error) {
    assert.ok(error instanceof Error);
    return { code: error.message, text: archiveFileErrorText(error.message, error instanceof CatalogImageArchiveError ? error.filename : null) };
  }
  assert.fail(`${name} was accepted`);
}

test("ZIP made by Windows Explorer from a folder: the photos are read, Thumbs.db and desktop.ini are ignored", async () => {
  const entries = await zip("explorer-folder.zip");
  assert.deepEqual(entries.map((entry) => [entry.filename, entry.sku, entry.order, entry.file.type]), [
    ["K-1.jpg", "k-1", 1, "image/jpeg"], ["K-1__2.jpg", "k-1", 2, "image/jpeg"], ["K-2.png", "k-2", 1, "image/png"],
  ]);
  const jpeg = new Uint8Array(await entries[0].file.arrayBuffer());
  assert.deepEqual([...jpeg.slice(0, 3)], [0xff, 0xd8, 0xff], "a real JPEG");
});

test("ZIP: folder, Mac and Windows system files no longer refuse the whole ZIP", async () => {
  assert.deepEqual((await zip("folder.zip")).map((entry) => entry.filename), ["K-1.jpg"]);
  assert.deepEqual((await zip("macos.zip")).map((entry) => entry.filename), ["K-1.jpg"]);
  assert.deepEqual((await zip("ds-store.zip")).map((entry) => entry.filename), ["K-1.jpg"]);
  assert.deepEqual((await zip("thumbs-db.zip")).map((entry) => entry.filename), ["K-1.jpg"]);
  assert.equal((await zip("ok.zip")).length, 4);
});

test("ZIP: each refusal names its real reason and the photo (F5b-F5f)", async () => {
  assert.deepEqual(await zipError("heic.zip"), { code: "IMAGE_ARCHIVE_FORMAT_UNSUPPORTED", text: APPROVED.F5c.replace("{fayl}", "K-1.HEIC") });
  assert.deepEqual(await zipError("order-13.zip"), { code: "IMAGE_ARCHIVE_TOO_MANY_PRODUCT_IMAGES", text: APPROVED.F5e.replace("{fayl}", "K-1__13.jpg") });
  assert.deepEqual(await zipError("201-images.zip"), { code: "IMAGE_ARCHIVE_TOO_MANY_IMAGES", text: APPROVED.F5b });
  assert.deepEqual(await zipError("case-dup.zip"), { code: "IMAGE_ARCHIVE_DUPLICATE_FILENAME", text: null }, "kept: the earlier, already correct text");
  // > 5 MB: made here (a 6 MB fixture is too big for the repository), stored like the audit's big-6mb.zip.
  const big = storedZip([{ name: "K-7.jpg", data: new Uint8Array(6 * 1024 * 1024).fill(1) }]);
  await assert.rejects(parseCatalogImageArchive(new File([bufferOf(big)], "big.zip")), (error: unknown) => {
    assert.ok(error instanceof CatalogImageArchiveError);
    assert.equal(archiveFileErrorText(error.message, error.filename), APPROVED.F5f.replace("{fayl}", "K-7.jpg"));
    return true;
  });
  for (const name of ["Sekiller/K-1", "K-1__0.jpg"]) {
    const badName = storedZip([{ name, data: new Uint8Array([1, 2, 3]) }]);
    await assert.rejects(parseCatalogImageArchive(new File([bufferOf(badName)], "bad.zip")), (error: unknown) => {
      assert.ok(error instanceof CatalogImageArchiveError, name);
      assert.equal(archiveFileErrorText(error.message, error.filename), APPROVED.F5d.replace("{fayl}", name.split("/").pop()!));
      return true;
    });
  }
  // Still refused (correct reason: folders): two levels, two different folders, path tricks.
  for (const names of [["a/b/K-1.jpg"], ["A/K-1.jpg", "B/K-2.jpg"], ["../K-1.jpg"], ["a//K-1.jpg"]]) {
    await assert.rejects(parseCatalogImageArchive(new File([bufferOf(storedZip(names.map((name) => ({ name, data: new Uint8Array([1]) }))))], "x.zip")), /IMAGE_ARCHIVE_PATH_UNSAFE/, names.join());
  }
});

test("ZIP: the photos that match no product are listed by name (F5a) next to the count, also on the blocked button", async () => {
  const entries = await zip("unmatched.zip");
  const rows = [{ Kod: "K-1", Ad: "Köynək" }];
  const matched = matchCatalogImagesToRows(entries, rows, "Kod", "Ad");
  assert.deepEqual(matched.unmatched.sort(), ["K-1 (2).jpg", "K-9.jpg"]);
  const reason = importBlockReason({ validCount: 1, archiveCount: entries.length, unmatched: matched.unmatched.length, duplicates: 0, skuOrNameMapped: true, unmatchedNames: ["K-9.jpg", "K-1 (2).jpg"] });
  assert.equal(reason, `2 ZIP şəkli cədvəldəki məhsul kodu və ya adı ilə uyğunlaşmır. ${APPROVED.F5a.replace("{fayllar}", "K-9.jpg, K-1 (2).jpg")}`);
  assert.equal(unmatchedPhotosText(2), "2 ZIP şəkli cədvəldəki məhsul kodu və ya adı ilə uyğunlaşmır.", "without names: the earlier sentence alone");
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /\{imageMatches\.unmatched\.length > 0 && <p className="mt-1 break-words text-xs text-amber-800">\{PRODUCT_ENTRY_P2_TEXT\.unmatchedPhotos\(imageMatches\.unmatched\.join\(", "\)\)\}<\/p>\}/);
  assert.equal((wizard.match(/unmatchedPhotosText\(imageMatches\.unmatched\.length, imageMatches\.unmatched\)/g) ?? []).length, 2, "seller job and admin import");
});

// ------------------------------------------------------------------ F7 + undo

test("F7: the admin import result links to the store's drafts in the admin product list", () => {
  assert.equal(adminStoreDraftsHref("store 1"), "/admin/products?storeId=store%201&status=DRAFT");
  assert.match(read("components/vendor-import.tsx"), /\{!jobUrl && resultCounts\.created > 0 && <Link href=\{adminStoreDraftsHref\(storeId\)\} className="inline-block pt-1 font-semibold text-\[#173c40\] underline">\{PRODUCT_ENTRY_P2_TEXT\.adminDraftsLink\}<\/Link>\}/);
});

test("undo (seller only): only this import's untouched, never-ordered drafts, re-checked under the lock, deleted by product-removal", () => {
  const lib = read("lib/catalog-import-undo.ts").replace(/\s+/g, " ");
  for (const rule of [
    `jobRow."status" = 'CREATED'`,
    `job."storeId" = \${storeId}`,
    `product."storeId" = \${storeId}`,
    `product."status" = 'DRAFT'`,
    // Prisma's own timestamps only (processedAt is stored in the session time zone by the job route's raw SQL).
    `product."updatedAt" = product."createdAt"`,
    `const WRITE_WINDOW = Prisma.sql\`(product."createdAt" + interval '5 seconds')\``,
    `NOT EXISTS (SELECT 1 FROM "OrderItem" AS item WHERE item."productId" = product."id")`,
    `stock."updatedAt" > \${WRITE_WINDOW}`,
    `variant."updatedAt" > \${WRITE_WINDOW}`,
    `history."createdAt" > \${WRITE_WINDOW}`,
    `other."productId" = product."id" AND other."id" <> jobRow."id"`,
    `FOR UPDATE`,
    `LIMIT \${PRODUCT_ACTION_MAX}`,
    `action: "delete"`,
    `actor: { kind: "SELLER", userId: input.userId }`,
  ]) assert.ok(lib.includes(rule), rule);
  assert.ok(!/[<>=] jobRow\."processedAt"/.test(lib), "processedAt is never compared");
  // The 5 s window rests on the job transaction's default Prisma limit: it must stay without a longer timeout.
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/[jobId]/process/route.ts"), /\n    \}\);\n\n    if \(result\.error === "NOT_FOUND"\)/, "the job transaction has no options (default 5 s)");
  assert.ok(lib.indexOf(`SELECT "id" FROM "Product" WHERE "id" IN`) < lib.lastIndexOf("const eligible = await undoableIds"), "locked, then checked again");
  const route = read("app/api/vendor/[storeId]/imports/jobs/[jobId]/drafts/route.ts");
  assert.match(route, /const crossSite = csrfRejection\(request\);/);
  assert.match(route, /if \(!hasVendorProductStoreAccess\(access\)\) return NextResponse\.json\(\{ error: "Mağazaya giriş icazəsi yoxdur" \}, \{ status: 403 \}\);/);
  assert.match(route, /undoImportDraftsBatch\(tx, \{ storeId: access\.storeId, jobId, userId: access\.user\.id \}\)/);
  assert.match(read("app/api/vendor/[storeId]/imports/jobs/route.ts"), /undoableDrafts: undoable\.get\(job\.id\) \?\? 0/);
  const wizard = read("components/vendor-import.tsx");
  assert.match(wizard, /confirm\(\{ message: PRODUCT_ENTRY_P2_TEXT\.undoConfirm\(job\.undoableDrafts\), confirmLabel: PRODUCT_LIFECYCLE_TEXT\.remove, danger: true \}\)/);
  assert.match(wizard, /setUndoNotice\(PRODUCT_ENTRY_P2_TEXT\.undoDone\(deleted\)\);/);
  assert.match(wizard, /\(job\.undoableDrafts \?\? 0\) > 0 && <button type="button" disabled=\{busy\} onClick=\{\(\) => void undoImport\(job\)\}/);
  // The admin import has no job history (jobUrl is null there), so no undo button.
  assert.match(wizard, /const jobUrl = endpointUrl \? null : /);
});

// ------------------------------------------------------------------ helpers

/** A STORED (no compression) ZIP with UTF-8 names (flag 0x800), enough for the reader's checks. */
function storedZip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (bytes: Uint8Array) => { let crc = 0xffffffff; for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; };
  const locals: Uint8Array[] = [], centrals: Uint8Array[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const filename = encoder.encode(name), checksum = crc32(data);
    const local = new Uint8Array(30 + filename.length + data.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, filename.length, true);
    local.set(filename, 30); local.set(data, 30 + filename.length);
    const central = new Uint8Array(46 + filename.length), cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true); cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, filename.length, true); cv.setUint32(42, offset, true);
    central.set(filename, 46);
    locals.push(local); centrals.push(central); offset += local.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) { out.set(part, at); at += part.length; }
  return out;
}
