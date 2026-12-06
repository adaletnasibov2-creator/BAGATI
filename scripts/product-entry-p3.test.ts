/**
 * PRODUCT-ENTRY-P3: one product editor for seller AND admin, the approved labels (G1, G2), the photo uploader texts and
 * behaviour (G4b-e), "Yadda saxla və yenisini əlavə et" (G5) and text price inputs with the import's safe rules.
 * Also pins the admin and seller behaviour that worked before (routes, payloads, status handling, lifecycle buttons).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { adminProductPatchSchema } from "../lib/admin-product-management";
import { IMPORT_PRICE_FORMAT_ERROR } from "../lib/catalog-import-values";
import { isBadPriceText, parsePriceInput, PRICE_INPUT_ERROR, PRODUCT_ENTRY_P3_TEXT, uploadFailureMessage, variantPriceValue } from "../lib/product-entry-p3";
import { publishChecklist, type ProductFormState } from "../lib/seller-panel-3";
import { exceedsStoreImagePixelLimit, STORE_IMAGE_MAX_PIXELS, validateAndNormalizeStoreImage } from "../lib/storage/store-assets";
import { payloadRows, rowKey } from "../lib/variant-editor-state";
import { optionProblems } from "../lib/variant-form-check";

const BASE = "0360f73";
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const atBase = (path: string) => execFileSync("git", ["show", `${BASE}:${path}`], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).replace(/\r\n/g, "\n");

/** The approved texts, exactly as in release-output/product-entry-audit-1-phase0.md section F. */
const APPROVED = {
  G1: "Qiymət",
  G2: ["Məhsul kodu", "Qiymət (₼)", "Endirimli qiymət (₼)", "Stok", "Az stok həddi"],
  G4b: "Bir məhsula ən çox 12 şəkil əlavə etmək olar.",
  G4c: "{fayl} yüklənmədi: {səbəb}. Qalan şəkillər yükləndi.",
  G4d: "Şəkil çox böyükdür. Daha kiçik şəkil seçin.",
  G4e: "Şəkil yadda saxlanmadı. Bir az sonra yenidən cəhd edin.",
  G5: "Yadda saxla və yenisini əlavə et",
} as const;

test("the approved texts are used exactly (G1, G2, G4b-e, G5); the price error is the P1 text E7", () => {
  const t = PRODUCT_ENTRY_P3_TEXT;
  assert.equal(t.priceSection, APPROVED.G1);
  assert.deepEqual([t.sku, t.price, t.discountPrice, t.stock, t.lowStock], APPROVED.G2);
  assert.equal(t.photoLimit, APPROVED.G4b);
  assert.equal(t.photoFailed("a.jpg", "Şəkil 5 MB-dan kiçik olmalıdır"), APPROVED.G4c.replace("{fayl}", "a.jpg").replace("{səbəb}", "Şəkil 5 MB-dan kiçik olmalıdır"));
  assert.equal(t.photoTooBig, APPROVED.G4d);
  assert.equal(t.storageFailed, APPROVED.G4e);
  assert.equal(t.saveAndNew, APPROVED.G5);
  assert.equal(Object.keys(t).length, 11, "no other text in the module");
  assert.equal(PRICE_INPUT_ERROR, IMPORT_PRICE_FORMAT_ERROR);
  assert.equal(PRICE_INPUT_ERROR, "Qiyməti rəqəmlə yazın, məsələn 12,50 və ya 1250.");
});

// ------------------------------------------------------------------ prices

test("price inputs: 12,50 and 12.50 are the same; 1,250 and 1.250 alone are REFUSED (E7), never guessed", () => {
  for (const [text, value] of [["12,50", 12.5], ["12.50", 12.5], ["12,5", 12.5], ["1250", 1250], ["1 250,50", 1250.5], ["1.250,50", 1250.5], ["₼12", 12], ["12 AZN", 12], [" 42,90 ", 42.9]] as const) {
    assert.equal(parsePriceInput(text), value, text);
  }
  for (const text of ["1,250", "1.250", "1,250.50", "12,555", "abc", "-5", "12."]) {
    assert.ok(Number.isNaN(parsePriceInput(text) as number), text);
    assert.ok(isBadPriceText(text), text);
  }
  assert.equal(parsePriceInput(""), null);
  assert.equal(parsePriceInput("   "), null);
  assert.equal(parsePriceInput(undefined), null);
  // Variant rows: a readable text becomes a number, an empty one null, an unreadable one stays text (-> E7 in the form).
  assert.deepEqual([variantPriceValue("12,50"), variantPriceValue(""), variantPriceValue("1,250")], [12.5, null, "1,250"]);
  // VARIANTS-UX-1: the check of the option rows moved to lib/variant-form-check.ts (same text, and the field turns red).
  const row = { options: { Ölçü: "M" }, isActive: true, quantity: 1, lowStockThreshold: 5, price: 12.5 };
  assert.equal(optionProblems([{ ...row, discountPrice: null }], { mainPrice: 20, needsSize: false }).text, null);
  assert.equal(optionProblems([{ ...row, discountPrice: "1,250" }], { mainPrice: 20, needsSize: false }).text, PRICE_INPUT_ERROR);
});

test("variant editor JSON: '12,5' is 12.5 (before: NaN, sent as null = silently the product price)", () => {
  const row = { name: "Qırmızı / M", sku: null, options: { Rəng: "Qırmızı", Ölçü: "M" }, isActive: true, price: 30, discountPrice: null, images: [], quantity: 1, lowStockThreshold: 5 };
  const key = rowKey(row as never);
  assert.equal(payloadRows({ rows: [row], text: {} } as never)[0].price, 30, "untouched row keeps its stored price");
  const typed = (price: string, discountPrice = "") => payloadRows({ rows: [row], text: { [key]: { price, discountPrice } } } as never)[0];
  assert.deepEqual([typed("12,5").price, typed("12.50").price, typed("").price, typed("1,250").price, typed("40", "35,5").discountPrice], [12.5, 12.5, null, "1,250", 35.5]);
  assert.match(read("components/vendor-variant-editor.tsx"), /price: variantPriceValue\(row\.price\), discountPrice: variantPriceValue\(row\.discountPrice\),/);
  for (const path of ["components/vendor-variant-matrix-editor.tsx", "components/vendor-variant-editor.tsx"]) {
    assert.doesNotMatch(read(path), /type="number" min="0\.01"/, `${path}: no locale-dependent price input left`);
  }
});

test("all four product forms: text price inputs with the decimal keyboard; the same E7 check before sending", () => {
  for (const path of ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"]) {
    const source = read(path);
    assert.doesNotMatch(source, /type="number"[^>]*min="0\.01"/, `${path}: no type=number price`);
    assert.match(source, /name="price"[^>]*type="text"[^>]*inputMode="decimal"|name="price" type="text"[^>]*inputMode="decimal"/, path);
    assert.match(source, /name="discountPrice" type="text" inputMode="decimal"/, path);
    assert.match(source, /if \(price === null \|\| Number\.isNaN\(price\) \|\| \(discountPrice !== null && Number\.isNaN\(discountPrice\)\)\) \{ setError\(PRICE_INPUT_ERROR\); setErrorField\("price"\); setBusy\(false\); return; \}/, path);
    assert.match(source, /const problem = variantsEnabled \? optionProblems\(variants, \{ mainPrice: price, /, path);
  }
});

test("checklist: '12,50' counts as a price; '1,250' keeps the price item listed", () => {
  const ready: ProductFormState = { name: "Fincan", description: "", price: "12,50", discountPrice: "9,90", categoryId: "c1", categoryActive: true, quantity: "5", reserved: 0, images: ["/uploads/vendors/s1/a.jpg"], variantsEnabled: false, variants: [] };
  assert.deepEqual(publishChecklist(ready), []);
  assert.ok(publishChecklist({ ...ready, price: "1,250" }).includes("Məhsulun qiyməti etibarlı, müsbət məbləğ olmalıdır."));
  assert.ok(publishChecklist({ ...ready, discountPrice: "12,50" }).includes("Endirimli qiymət etibarlı olmalı və əsas qiymətdən aşağı qalmalıdır."));
});

// ------------------------------------------------------------------ labels G1 / G2

test("G1 / G2 labels in the editor (seller + admin), the create form (seller + admin) and the variant rows", () => {
  for (const path of ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"]) {
    const source = read(path);
    assert.ok(source.includes("title={P3.priceSection}"), `${path}: G1`);
    assert.ok(!source.includes("Qiymətləndirmə"), `${path}: old section title gone`);
    for (const label of ["{P3.price}<input", "{P3.discountPrice}<input", "<span>{P3.sku} <span className={vendorOptional}>(istəyə bağlı)</span></span>"]) assert.ok(source.includes(label), `${path}: ${label}`);
    for (const old of ["Endirimli qiymət (istəyə görə)", "İlkin stok miqdarı", "Az stok xəbərdarlığı həddi", ">Miqdar<"]) assert.ok(!source.includes(old), `${path}: ${old} gone`);
  }
  // VARIANTS-UX-1: the stock fields are in the block (V4, V13); the extra fields of an option keep the G2 labels.
  assert.ok(read("components/vendor-variant-matrix-editor.tsx").includes("{P3.lowStock}<input name=\"lowStockThreshold\""));
  const extras = read("components/vendor-variant-stock-grid.tsx");
  for (const label of ["field(P3.price,", "field(P3.discountPrice,", "field(P3.sku,", "field(P3.lowStock,", "(istəyə bağlı)"]) assert.ok(extras.includes(label), label);
  const detail = read("app/admin/_sections/product-detail.tsx");
  assert.ok(detail.includes("<p>Məhsul kodu: {product.sku||\"—\"}</p>") && detail.includes('{label:"Məhsul kodu",cell:r=>r.sku||"—"}'), "admin page: no 'SKU' label");
  assert.ok(!/>SKU[:<]|label:"SKU"/.test(detail));
});

// ------------------------------------------------------------------ photo uploader G4b / G4c and the routes G4d / G4e

test("uploader: one bad file no longer stops the others (G4c); G4b for the product gallery only", () => {
  assert.equal(uploadFailureMessage([], 3), null);
  assert.equal(uploadFailureMessage([{ file: "b.heic", reason: "Yalnız JPEG, PNG və WebP şəkilləri qəbul edilir" }], 2), "b.heic yüklənmədi: Yalnız JPEG, PNG və WebP şəkilləri qəbul edilir. Qalan şəkillər yükləndi.");
  assert.equal(uploadFailureMessage([{ file: "c.jpg", reason: "Şəkil çox böyükdür. Daha kiçik şəkil seçin." }], 1), "c.jpg yüklənmədi: Şəkil çox böyükdür. Daha kiçik şəkil seçin. Qalan şəkillər yükləndi.", "no double full stop");
  assert.equal(uploadFailureMessage([{ file: "x.jpg", reason: "Şəkil 5 MB-dan kiçik olmalıdır" }], 0), "x.jpg: Şəkil 5 MB-dan kiçik olmalıdır", "nothing uploaded: the earlier line");
  const uploader = read("components/vendor-image-uploader.tsx");
  assert.match(uploader, /if \(!response\.ok \|\| typeof result\?\.asset\?\.url !== "string"\) \{ failures\.push\(\{ file: file\.name, reason: result\?\.error \|\| "Yükləmə uğursuz oldu" \}\); continue; \}/);
  assert.match(uploader, /if \(added\.length\) update\(\[\.\.\.urls, \.\.\.added\]\);\n      setMessage\(uploadFailureMessage\(failures, added\.length\) \?\? `\$\{added\.length\} şəkil yadda saxlanıldı\.`\);/);
  assert.doesNotMatch(uploader, /throw new Error\(`\$\{file\.name\}/, "no early stop");
  for (const path of ["components/vendor-product-create-form.tsx", "components/vendor-product-editor.tsx"]) assert.match(read(path), /coverAction productPhotos onChange=/, path);
  assert.doesNotMatch(read("components/vendor-variant-matrix-editor.tsx"), /productPhotos/, "colour photos keep the variant sentence");
});

test("assets routes: a picture over 40 MP says G4d; a storage failure says G4e (seller and admin)", async () => {
  const seller = read("app/api/vendor/[storeId]/assets/route.ts");
  const admin = read("lib/admin-store-assets.ts");
  for (const [name, source] of [["seller", seller], ["admin", admin]] as const) {
    assert.match(source, /await exceedsStoreImagePixelLimit\([a-zA-Z]+\) \? PRODUCT_ENTRY_P3_TEXT\.photoTooBig : "Fayl etibarlı JPEG, PNG və ya WebP şəkli deyil"/, name);
    assert.match(source, /\? PRODUCT_ENTRY_P3_TEXT\.storageFailed\n\s+: "Şəkil yadda saxlanıla bilmədi\.?";/, name);
  }
  assert.ok(!seller.includes("Davamlı S3 yaddaşı"), "the technical S3 sentence is gone");
  assert.equal(STORE_IMAGE_MAX_PIXELS, 40_000_000);
  // A real 42-megapixel PNG (7000 x 6000) is refused by the validator AND recognised as too big; a small one is not.
  const sharp = (await import("sharp")).default;
  const big = new Uint8Array(await sharp({ create: { width: 7000, height: 6000, channels: 3, background: "#ffffff" } }).png({ compressionLevel: 9 }).toBuffer());
  assert.equal(await validateAndNormalizeStoreImage(big, "image/png", 5 * 1024 * 1024), null);
  assert.equal(await exceedsStoreImagePixelLimit(big), true);
  const small = new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000000" } }).png().toBuffer());
  assert.equal(await exceedsStoreImagePixelLimit(small), false);
  assert.equal(await exceedsStoreImagePixelLimit(new Uint8Array([1, 2, 3])), false, "not an image: not 'too big'");
});

// ------------------------------------------------------------------ G5

test("G5: 'Yadda saxla və yenisini əlavə et' saves a draft (seller and admin) and opens a fresh form", () => {
  const form = read("components/vendor-product-create-form.tsx");
  const bar = form.slice(form.indexOf("<VendorStickyActions"), form.indexOf("</VendorStickyActions>"));
  assert.match(bar, /<button type="submit" name="intent" value="draft-new" disabled=\{busy \|\| options\.uploading\} onClick=\{\(\) => setPublish\(false\)\} className=\{buttonClass\(\{ variant: "secondary", size: "sm" \}\)\}>\{P3\.saveAndNew\}<\/button>/);
  assert.doesNotMatch(bar.slice(bar.indexOf('value="draft-new"') - 20, bar.indexOf('value="draft-new"')), /!admin/, "shown for the admin too");
  assert.match(form, /const saveAndNew = submitter\?\.value === "draft-new";/);
  assert.match(form, /status: shouldPublish && !admin \? "ACTIVE" : "DRAFT",/, "G5 never publishes");
  assert.match(form, /if \(saveAndNew\) \{ onSavedAndNew\("Məhsul qaralama kimi saxlanıldı\."\); return; \}/);
  assert.match(form, /<CreateForm key=\{`\$\{prefill \? "copy" : "new"\}:\$\{round\}`\}/, "a new key = an empty form");
  assert.match(form, /const savedAndNew = \(text: string\) => \{ setPrefill\(null\); setSavedNotice\(text\); setRound\(\(value\) => value \+ 1\); window\.scrollTo\(\{ top: 0 \}\); \};/);
});

// ------------------------------------------------------------------ admin = the seller editor

test("admin product page: the shared editor in admin mode; the older admin form is gone; status form and lifecycle stay", () => {
  assert.equal(existsSync("components/admin-product-edit-form.tsx"), false);
  const detail = read("app/admin/_sections/product-detail.tsx");
  assert.match(detail, /import VendorProductEditor from "@\/components\/vendor-product-editor";/);
  assert.match(detail, /const editor=\{loadUrl:`\/api\/admin\/products\/\$\{pid\}`,saveUrl:`\/api\/admin\/products\/\$\{pid\}`,assetsUrl:`\/api\/admin\/stores\/\$\{sid\}\/assets`,duplicateHref:`\/admin\/stores\/\$\{sid\}\/products\/new\?copy=\$\{pid\}`\};/);
  assert.match(detail, /<VendorProductEditor storeId=\{product\.storeId\} productId=\{product\.id\} admin=\{editor\}\/>/);
  // Kept exactly: the status form and the Arxivlə / Aktiv et / Sil buttons on the admin page.
  assert.ok(detail.includes('<StatusForm resource="products" id={product.id} status={product.status} options={productStatuses} button="Statusu yenilə" confirm="Məhsul statusunu dəyişmək istəyirsiniz?"/>'));
  assert.ok(detail.includes('<ProductRowActions className="mt-4" actionsUrl="/api/admin/products/actions" product={{id:product.id,status:product.status,orderCount:product._count.orderItems}} deletedHref={`/admin/products?storeId=${encodeURIComponent(product.storeId)}`}/>'));
  for (const kept of ["Son rəylər", "Variant yoxdur.", "Rəy yoxdur."]) assert.ok(detail.includes(kept), kept);
});

test("editor admin mode: admin routes, never the status, only the fields the strict admin PATCH accepts", () => {
  const editor = read("components/vendor-product-editor.tsx");
  assert.match(editor, /const loadUrl = admin\?\.loadUrl \?\? url;/);
  assert.match(editor, /fetch\(admin\?\.saveUrl \?\? url, \{ method: "PATCH"/);
  assert.match(editor, /endpointUrl=\{admin\?\.assetsUrl\}/);
  // SIZE-1 S4 adds requiresSize after assetsUrl on the variant editor.
  // VARIANTS-UX-1: isNew={false} after it (the edit form never re-opens the block by itself); no plan line for the admin.
  assert.match(editor, /assetsUrl=\{admin\?\.assetsUrl\} requiresSize=\{[^}]+\} isNew=\{false\} [^\n]*plan=\{admin \? null : options\.plan\}/);
  // Hidden in admin mode (the admin page has its own): status select, archive, lifecycle buttons, plan meter, terms card.
  for (const pin of ['{!admin && <label className={vendorLabel}>Status<select name="status"', "{!admin && <VendorPlanMeter storeId={storeId} onOptions={options.setPlan}/>}", "{!admin&&product.status!==\"ARCHIVED\"&&<button", "{!admin&&<ProductRowActions actionsUrl={`/api/vendor/${storeId}/products/actions`}", "{termsRequired&&!admin&&<SellerTermsCard"]) assert.ok(editor.includes(pin), pin);
  // The admin payload: these keys only, and they pass the strict admin schema (no status).
  const keys = /\? \{ (name: String[^}]*?), \.\.\.stock \}/.exec(editor)?.[1].split(/, (?=[a-zA-Z]+[:,]|[a-zA-Z]+$)/).map((part) => part.split(":")[0].trim()) ?? [];
  assert.deepEqual(keys, ["name", "description", "sku", "price", "discountPrice", "categoryId", "categoryParentId", "brandId", "images", "variantsEnabled", "variants"]);
  const sample = { name: "Köynək", description: null, sku: null, price: 12.5, discountPrice: null, categoryId: "c1", categoryParentId: null, brandId: null, images: [], variantsEnabled: false, variants: [], quantity: 3, lowStockThreshold: 5 };
  assert.equal(adminProductPatchSchema.safeParse(sample).success, true);
  assert.equal(adminProductPatchSchema.safeParse({ ...sample, status: "ACTIVE" }).success, false, "status would be refused: it is never sent");
  // Blocked active product: the admin route's `reasons` show in the checklist like the seller's `blockers`.
  assert.match(editor, /const reasons = Array\.isArray\(result\.blockers\) \? result\.blockers : Array\.isArray\(result\.reasons\) \? result\.reasons : null;/);
  // After an admin save: reload the editor and the server page (header, status, tables).
  assert.match(editor, /if \(admin\) \{ setReloadKey\(\(key\) => key \+ 1\); router\.refresh\(\); \}/);
  // Seller mode unchanged: own GET / PATCH / DELETE URL, status select, archive, lifecycle buttons, plan meter.
  assert.match(editor, /const url = `\/api\/vendor\/\$\{storeId\}\/products\/\$\{productId\}`;/);
  // SELLER-SAVE-1 + VARIANTS-UX-1 commit 2: the form fields without the two stock texts (only a changed stock is sent, in `stock`).
  assert.match(editor, /\{ \.\.\.withoutStockFields\(form\), sku: String\(form\.sku \|\| ""\)\.trim\(\) \|\| null, price, discountPrice, categoryId: form\.categoryId \|\| null, brandId: form\.brandId \|\| null, images, variantsEnabled, variants, \.\.\.stock \}/);
});

test("admin GET for the editor: admin only, no-store, the seller GET's shape; admin PATCH logic untouched", () => {
  const route = read("app/api/admin/products/[productId]/route.ts");
  const get = route.slice(route.indexOf("export async function GET"), route.indexOf("export async function PATCH"));
  assert.ok(get.indexOf('requireRole("ADMIN")') < get.indexOf("prisma.product.findUnique"), "admin check first");
  assert.match(get, /status: 403, headers: NO_STORE/);
  assert.match(get, /include: \{ category: true, brand: true, variants: \{ include: \{ inventory: true \} \}, inventory: true, _count: \{ select: \{ orderItems: true \} \} \}/);
  assert.match(get, /return NextResponse\.json\(\{ product, categories: categoriesWithOtherLast\(categories\), brands \}, \{ headers: NO_STORE \}\);/);
  const seller = read("app/api/vendor/[storeId]/products/[productId]/route.ts");
  assert.ok(seller.includes("include: { category: true, brand: true, variants: { include: { inventory: true } }, inventory: true, _count: { select: { orderItems: true } } }"), "same include as the seller GET");
  // The PATCH and its logic (no status change, audit ADMIN_PRODUCT_UPDATE, stock reasons, blockers) are not changed.
  assert.equal(route.slice(route.indexOf("export async function PATCH")), atBase("app/api/admin/products/[productId]/route.ts").slice(atBase("app/api/admin/products/[productId]/route.ts").indexOf("export async function PATCH")));
  // Pinned to this task's own commit (SIZE-1 S3 later changed the category selects of some of these files).
  for (const path of ["lib/admin-product-update.ts", "lib/admin-product-management.ts", "lib/vendor-product-patch.ts", "lib/store-product-create.ts", "app/api/admin/stores/[storeId]/products/route.ts", "app/api/vendor/[storeId]/products/[productId]/route.ts"]) {
    assert.equal(execFileSync("git", ["show", `3cadbd6:${path}`], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).replace(/\r\n/g, "\n"), atBase(path), `${path} unchanged`);
  }
});

test("admin create: the same form (G1/G2/G5, text prices), drafts only, and 'Surətini yarat' from the admin page", () => {
  const page = read("app/admin/_sections/store-product-new.tsx");
  assert.match(page, /const copyFrom = typeof sp\.copy === "string" && STORE_ID_PATTERN\.test\(sp\.copy\) \? sp\.copy : null;/);
  assert.match(page, /copyFrom=\{copyFrom\}/);
  assert.match(page, /admin=\{\{ submitUrl: `\/api\/admin\/stores\/\$\{id\}\/products`, assetsUrl: `\/api\/admin\/stores\/\$\{id\}\/assets`, savedUrlPrefix: "\/admin\/products\/", copyUrlPrefix: "\/api\/admin\/products\/" \}\}/);
  const form = read("components/vendor-product-create-form.tsx");
  assert.match(form, /\{!admin && <button type="submit" name="intent" value="publish"/, "admin still cannot publish from the create form");
  assert.match(form, /\{!admin && <VendorPlanMeter storeId=\{storeId\} onOptions=\{options\.setPlan\}\/>\}/);
});
