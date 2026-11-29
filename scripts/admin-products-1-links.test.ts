/**
 * ADMIN-PRODUCTS-1 commit 1 (task a of release-output/admin-products-audit-1-report.md): shortcuts from the admin store
 * page, the import store pre-selected from ?storeId=<id>, and the seller-only pieces of the import wizard hidden in
 * admin mode. Owner-approved texts: "Bütün məhsullar", "Məhsul idxal et". Nothing else visible changes.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ADMIN_IMPORT_STORE_ID_PATTERN, adminStoreProductLinks, findAdminImportStore } from "../lib/admin-import-store";
import { BASE, changedFiles, commitOf, showAt, visibleDiff } from "./admin-products-1-scan";

const TASK = commitOf("ADMIN-PRODUCTS-1 links:");
const at = (path: string) => showAt(TASK, path);

const STORE_PAGE = "app/admin/_sections/store-detail.tsx";
const IMPORTS_PAGE = "app/admin/_sections/imports.tsx";
const IMPORT_UI = "components/admin-product-import.tsx";
const WIZARD = "components/vendor-import.tsx";
const STORES_API = "app/api/admin/imports/stores/route.ts";
const LIB = "lib/admin-import-store.ts";

test("links: the two shortcuts point to the store's product list and the import with the store id", () => {
  assert.deepEqual(adminStoreProductLinks("store_1-A"), { products: "/admin/products?storeId=store_1-A", imports: "/admin/imports?storeId=store_1-A" });
  assert.deepEqual(adminStoreProductLinks("a/b c"), { products: "/admin/products?storeId=a%2Fb%20c", imports: "/admin/imports?storeId=a%2Fb%20c" });
  const page = at(STORE_PAGE);
  assert.ok(page.includes("const productLinks=adminStoreProductLinks(store.id);"));
  assert.ok(page.includes('<h2 className="text-lg font-semibold">Məhsullar</h2><div className="flex flex-wrap gap-2"><Link href={productLinks.products} className={buttonClass("secondary")}>Bütün məhsullar</Link><Link href={productLinks.imports} className={buttonClass("secondary")}>Məhsul idxal et</Link></div>'));
  // The products list already filters by ?storeId= (unchanged).
  assert.ok(at("app/admin/_sections/products.tsx").includes("...(sp.storeId?{storeId:sp.storeId}:{})"));
});

test("pre-select: a valid known id gives the store option; invalid ids are ignored without a look-up; unknown -> null", async () => {
  const calls: string[] = [];
  const db = { store: { findUnique: async ({ where }: { where: { id: string } }) => { calls.push(where.id); return where.id === "store-1" ? { id: "store-1", name: "Test mağaza", status: "ACTIVE", vendor: { displayName: "Test satıcı" } } : null; } } };
  assert.deepEqual(await findAdminImportStore(db, "store-1"), { id: "store-1", name: "Test mağaza", status: "ACTIVE", vendorName: "Test satıcı" });
  assert.equal(await findAdminImportStore(db, "store-404"), null);
  for (const bad of [undefined, "", "a b", "../x", "x".repeat(65), "id;drop", "ünvan"]) assert.equal(await findAdminImportStore(db, bad), null, String(bad));
  assert.deepEqual(calls, ["store-1", "store-404"], "invalid ids never reach the database");
  assert.ok(ADMIN_IMPORT_STORE_ID_PATTERN.test("x".repeat(64)) && !ADMIN_IMPORT_STORE_ID_PATTERN.test("x".repeat(65)));
});

test("pre-select: the page passes the store; without ?storeId= the import box starts exactly as before", () => {
  const page = at(IMPORTS_PAGE);
  assert.ok(page.includes("findAdminImportStore(prisma, sp.storeId),"));
  assert.ok(page.includes("<AdminProductImport initialStore={initialStore}/>"));
  const ui = at(IMPORT_UI);
  assert.ok(ui.includes("export default function AdminProductImport({ initialStore = null }: { initialStore?: StoreOption | null })"));
  assert.ok(ui.includes("useState<StoreOption[]>(initialStore ? [initialStore] : [])"), "no store: empty list, as before");
  assert.ok(ui.includes("useState<StoreOption | null>(initialStore)"), "no store: nothing selected, as before");
  // The search API returns the same shape through the shared mapper (admin only, unchanged).
  const api = at(STORES_API);
  assert.ok(api.includes('const admin = await requireRole("ADMIN");') && api.includes("items: items.map(toAdminImportStoreOption),"));
  assert.ok(at(LIB).includes("export const adminImportStoreSelect = { id: true, name: true, status: true, vendor: { select: { displayName: true } } } as const;"));
});

test("admin mode hides the seller-only pieces; seller screens keep them", () => {
  const wizard = at(WIZARD), base = showAt(BASE, WIZARD);
  // Admin mode = endpointUrl given (only components/admin-product-import.tsx does that) -> jobUrl is null.
  assert.ok(wizard.includes("const jobUrl = endpointUrl ? null : `/api/vendor/${encodeURIComponent(storeId)}/imports/jobs`;"));
  assert.ok(wizard.includes('{jobUrl && resultCounts.created > 0 && <p className="text-slate-600">{IMPORT_PUBLISH_HINT}</p>}'), "publish tip: seller only");
  assert.ok(/\{jobUrl && resultCounts\.created > 0 && <Link href=\{`\/vendor\/[^`]+`\}[^>]*>Məhsullarım bölməsinə keç<\/Link>\}/.test(wizard), "link: seller only (unchanged)");
  assert.ok(wizard.includes("{step === 3 && completedJobId && jobUrl && <button"), "error report: seller only (unchanged)");
  // The only change in the wizard is the jobUrl guard on the tip.
  assert.equal(wizard.replace("{jobUrl && resultCounts.created > 0 && <p", "{resultCounts.created > 0 && <p"), base);
});

const SOURCES = [STORE_PAGE, IMPORTS_PAGE, STORES_API, IMPORT_UI, WIZARD, LIB];

test("scanner: the only new visible texts are the two approved link labels; nothing removed", () => {
  const { removed, added } = visibleDiff(BASE, TASK, SOURCES);
  assert.deepEqual(removed, []);
  assert.deepEqual(added, [`${STORE_PAGE}: Bütün məhsullar`, `${STORE_PAGE}: Məhsul idxal et`]);
});

test("scope: exact files; no customer, seller, legal, prisma or package file", () => {
  const expected = [...SOURCES, "scripts/admin-products-1-links.test.ts", "scripts/admin-products-1-scan.ts", "scripts/import-fix-1.test.ts"].sort();
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(BASE, TASK, "app/(customer)", "app/vendor", "app/api/vendor", "lib/legal-versions.ts", "prisma", "package.json", "package-lock.json"), []);
});
