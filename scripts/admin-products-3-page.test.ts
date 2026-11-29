/**
 * ADMIN-PRODUCTS-3 commit 3: "Yeni məhsul" page (/admin/stores/:id/products/new) with the seller create form in admin
 * mode, and the link on the admin store page. The seller form and variant editor are unchanged without the new props
 * (byte comparison after undoing the admin-mode edits); only "Yeni məhsul" is new visible text.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { changedFiles, git, showAt, visibleStrings } from "./admin-products-1-scan";

const BASE = "4705093";
const commitOf = (prefix: string) => git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const ROUTE_COMMIT = commitOf("ADMIN-PRODUCTS-3 route:");
const TASK = commitOf("ADMIN-PRODUCTS-3 page:");
const at = (path: string) => showAt(TASK, path);
const FROM = ROUTE_COMMIT ?? BASE;

const FORM = "components/vendor-product-create-form.tsx";
const VARIANTS = "components/vendor-variant-editor.tsx";
const PAGE = "app/admin/_sections/store-product-new.tsx";
const INDEX = "app/admin/_sections/index.ts";
const STORE = "app/admin/_sections/store-detail.tsx";

test("seller form: without `admin` it is the BASE form (undoing the admin-mode edits gives the same bytes)", () => {
  const now = at(FORM);
  const undone = now
    .replace(/\/\*\*\n \* ADMIN-PRODUCTS-3: admin mode[\s\S]*?\*\/\ntype AdminMode = \{ submitUrl: string; assetsUrl: string; savedUrlPrefix: string \};\n/, "")
    .replace("copyFrom, admin }: { storeId: string; categories: PickerCategory[]; brands: Option[]; canSell: boolean; copyFrom?: string | null; admin?: AdminMode })", "copyFrom }: { storeId: string; categories: PickerCategory[]; brands: Option[]; canSell: boolean; copyFrom?: string | null })")
    .replace(" prefill={prefill} admin={admin}/>", " prefill={prefill}/>")
    .replace("canSell, prefill, admin }: { storeId: string; categories: PickerCategory[]; brands: Option[]; canSell: boolean; prefill: DuplicateDraft | null; admin?: AdminMode })", "canSell, prefill }: { storeId: string; categories: PickerCategory[]; brands: Option[]; canSell: boolean; prefill: DuplicateDraft | null })")
    .replace('status: shouldPublish && !admin ? "ACTIVE" : "DRAFT",', 'status: shouldPublish ? "ACTIVE" : "DRAFT",')
    .replace("fetch(admin?.submitUrl ?? `/api/vendor/${storeId}/products`,", "fetch(`/api/vendor/${storeId}/products`,")
    .replace("router.replace(admin ? `${admin.savedUrlPrefix}${encodeURIComponent(result.product.id)}` : `/vendor/${storeId}/products/${result.product.id}`);", "router.replace(`/vendor/${storeId}/products/${result.product.id}`);")
    .replace("{!admin && <VendorPlanMeter storeId={storeId}/>}", "<VendorPlanMeter storeId={storeId}/>")
    .replace(" onChange={() => onEdit()} endpointUrl={admin?.assetsUrl}/>", " onChange={() => onEdit()}/>")
    .replace("{!categories.length && !admin && <p", "{!categories.length && <p")
    .replace(' error={inlineError("variants")} assetsUrl={admin?.assetsUrl}/>', ' error={inlineError("variants")}/>')
    .replace("{!canSell && !admin && <p", "{!canSell && <p")
    .replace("{termsRequired && !admin && <SellerTermsCard", "{termsRequired && <SellerTermsCard")
    .replace(/\{!admin && (<button type="submit" name="intent" value="publish"[^\n]*?<\/button>)\}/, "$1");
  assert.equal(undone, showAt(BASE, FORM));
});

test("variant editor: without `assetsUrl` its photo uploads go to the seller route as before", () => {
  const undone = at(VARIANTS)
    .replace("// ADMIN-PRODUCTS-3: assetsUrl (admin create form) routes the option-photo uploads to the admin store assets route.\n", "")
    .replace("categoryName = \"\", error, assetsUrl }: { initial: any[]; storeId: string; name?: string; categoryName?: string; error?: ReactNode; assetsUrl?: string })", "categoryName = \"\", error }: { initial: any[]; storeId: string; name?: string; categoryName?: string; error?: ReactNode })")
    .replace(" onChange={images => patch(index, { images })} endpointUrl={assetsUrl}/>", " onChange={images => patch(index, { images })}/>");
  assert.equal(undone, showAt(BASE, VARIANTS));
});

test("admin mode hides the seller-only parts and always saves a draft on the admin route", () => {
  const form = at(FORM);
  for (const part of [
    "{!admin && <VendorPlanMeter storeId={storeId}/>}",
    "{!canSell && !admin && <p className={vendorNotice}>",
    "{termsRequired && !admin && <SellerTermsCard",
    "{!categories.length && !admin && <p",
    '{!admin && <button type="submit" name="intent" value="publish"',
    'status: shouldPublish && !admin ? "ACTIVE" : "DRAFT",',
  ]) assert.ok(form.includes(part), part);
  // The draft button and its texts stay ("Qaralama saxla", "Məhsul qaralama kimi saxlanıldı.").
  assert.ok(form.includes('{busy && !publish ? "Saxlanılır…" : "Qaralama saxla"}'));
  assert.ok(form.includes('setMessage(shouldPublish ? "Məhsul yayımlandı." : "Məhsul qaralama kimi saxlanıldı.");'));
});

test("page: admin section for stores/:id/products/new; admin endpoints; same category/brand reads as the seller API", () => {
  const index = at(INDEX);
  assert.ok(index.includes('{ match: ({ parts }) => parts[0]==="stores"&&parts.length===4&&parts[2]==="products"&&parts[3]==="new", render: renderStoreProductNew },'));
  assert.ok(index.indexOf("render: renderStoreDetail") < index.indexOf("render: renderStoreProductNew"), "store detail (2 parts) still matches first; no overlap");
  const page = at(PAGE);
  assert.ok(page.includes('admin={{ submitUrl: `/api/admin/stores/${id}/products`, assetsUrl: `/api/admin/stores/${id}/assets`, savedUrlPrefix: "/admin/products/" }}'));
  assert.ok(page.includes('<AdminDetailHeader back={ADMIN_BACK_LINKS.stores} title="Yeni məhsul"'));
  assert.ok(page.includes("if (!STORE_ID_PATTERN.test(storeId)) notFound();") && page.includes("if (!store) notFound();"));
  const sellerApi = showAt(BASE, "app/api/vendor/[storeId]/products/route.ts");
  assert.ok(sellerApi.includes("db.category.findMany({ where: { isActive: true }, select: { id: true, name: true, slug: true, parentId: true, sortOrder: true, iconKey: true, imageUrl: true }, orderBy: [{ sortOrder: \"asc\" }, { name: \"asc\" }] })"));
  assert.ok(page.includes("prisma.category.findMany({ where: { isActive: true }, select: { id: true, name: true, slug: true, parentId: true, sortOrder: true, iconKey: true, imageUrl: true }, orderBy: [{ sortOrder: \"asc\" }, { name: \"asc\" }] })"));
  // The admin layout / [...section] page only renders sections for an admin (unchanged).
  assert.ok(showAt(BASE, "app/admin/[...section]/page.tsx").includes("for (const section of ADMIN_SECTIONS) if (section.match({ route, parts })) return section.render(ctx);"));
});

test("store page: 'Yeni məhsul' next to the other two links, to the new page", () => {
  assert.ok(at(STORE).includes('Məhsul idxal et</Link><Link href={`/admin/stores/${encodeURIComponent(store.id)}/products/new`} className={buttonClass("secondary")}>Yeni məhsul</Link>'));
});

const SOURCES = [FORM, VARIANTS, PAGE, INDEX, STORE];
// + current-tree registries: admin section file count (admin-nav) and design-polish-2's admin diff, re-pinned to its commit.
const PINS = ["scripts/seller-design-2.test.ts", "scripts/seller-panel-3.test.ts", "scripts/admin-nav.test.ts", "scripts/design-polish-2.test.ts"];

test("visible texts: only 'Yeni məhsul' (page title + link) is new; nothing removed; exact files", () => {
  const count = new Map<string, number>();
  for (const path of SOURCES) {
    for (const text of visibleStrings(showAt(FROM, path))) count.set(text, (count.get(text) ?? 0) - 1);
    for (const text of visibleStrings(at(path))) count.set(text, (count.get(text) ?? 0) + 1);
  }
  assert.deepEqual([...count].filter(([, n]) => n < 0), []);
  assert.deepEqual([...count].filter(([, n]) => n > 0), [["Yeni məhsul", 2]]);
  const expected = [...SOURCES, ...PINS, "scripts/admin-products-3-page.test.ts"].sort();
  const files = changedFiles(FROM, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(FROM, TASK, "app/vendor", "app/(customer)", "app/api", "lib", "prisma", "package.json", "package-lock.json"), []);
});
