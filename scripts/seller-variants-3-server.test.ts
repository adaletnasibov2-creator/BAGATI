/**
 * SELLER-VARIANTS-3 commit 1: the admin product edit goes through the seller edit logic with an ADMIN actor
 * (lib/admin-product-update.ts -> lib/vendor-product-patch.ts). DB-free handler tests (scripts/product-patch-fake.ts).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ADMIN_STOCK_REASONS, handleAdminProductUpdate, type AdminProductUpdateDeps } from "../lib/admin-product-update";
import { SELLER_STOCK_REASONS } from "../lib/vendor-product-patch";
import { changedFiles, git, showAt, visibleStrings } from "./admin-products-1-scan";
import { adminBody, patchWorld } from "./product-patch-fake";

const BASE = "f1d6a04";
const TASK = git("log", "--format=%H", "--grep=^SELLER-VARIANTS-3 server:", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const at = (path: string) => showAt(TASK, path);
const PATCH_LIB = "lib/vendor-product-patch.ts";
const HANDLER = "lib/admin-product-update.ts";
const ROUTE = "app/api/admin/products/[productId]/route.ts";
const SCHEMA = "lib/admin-product-management.ts";

const own = (n: number, store = "store-1") => `/uploads/vendors/${store}/0f3c2a1b-1111-4222-8333-${String(n).padStart(12, "0")}.png`;
const isOwnedImage = (storeId: string, url: string) => url.startsWith(`/uploads/vendors/${storeId}/`);
function world(opts: { status?: string; plan?: "basic" | null; activeVariantsElsewhere?: number } = {}) {
  return patchWorld({
    stores: [{ id: "store-1", plan: opts.plan === undefined ? "basic" : opts.plan, activeVariantsElsewhere: opts.activeVariantsElsewhere }, { id: "store-2", plan: "basic" }],
    products: [{ id: "p1", storeId: "store-1", status: opts.status ?? "DRAFT" }, { id: "p2", storeId: "store-2", status: "DRAFT" }],
    variants: [
      { id: "q-s", productId: "p1", colour: "Qara", size: "S", images: [own(1)] }, { id: "q-m", productId: "p1", colour: "Qara", size: "M", images: [own(1)] },
      { id: "a-s", productId: "p1", colour: "Ağ", size: "S", images: [own(2)] }, { id: "a-m", productId: "p1", colour: "Ağ", size: "M", images: [own(2)] },
      { id: "x-1", productId: "p2", colour: "Qara", size: "S" },
    ],
  });
}
async function call(w: ReturnType<typeof patchWorld>, body: unknown, over: Partial<AdminProductUpdateDeps> = {}, productId = "p1") {
  const log = { saved: 0 };
  const response = await handleAdminProductUpdate(productId, { requireAdmin: async () => ({ id: "admin-1" }), csrf: () => null, readBody: async () => ({ body }), db: w.db, isOwnedImage, onSaved: () => { log.saved += 1; }, ...over });
  return { status: response.status, json: await response.json().catch(() => ({})) as Record<string, any>, log }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const variant = (colour: string, size: string, images: string[] = [], quantity = 2) => ({ name: `${colour} / ${size}`, sku: null, options: { Rəng: colour, Ölçü: size }, isActive: true, price: null, discountPrice: null, images, quantity, lowStockThreshold: 5 });

test("add a colour: new variants created with the admin's stock history; one audit row with the counts", async () => {
  const w = world();
  const { status, json, log } = await call(w, adminBody(w, "p1", (rows) => [...rows, variant("Mavi", "S", [own(3)]), variant("Mavi", "M", [own(3)])]));
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.message, "Məhsul məlumatları yadda saxlanıldı.");
  assert.deepEqual(w.state.variants.filter((v) => v.productId === "p1").map((v) => [v.name, v.isActive]), [["Qara / S", true], ["Qara / M", true], ["Ağ / S", true], ["Ağ / M", true], ["Mavi / S", true], ["Mavi / M", true]]);
  assert.deepEqual(w.state.adjustments.map((a) => [a.actorUserId, a.delta, a.reason]), [["admin-1", 2, "Admin variant stoku ilkin təyin edildi"], ["admin-1", 2, "Admin variant stoku ilkin təyin edildi"]]);
  assert.equal(w.state.audits.length, 1);
  assert.deepEqual({ ...w.state.audits[0], metadata: { ...w.state.audits[0].metadata, changedFields: "…" } }, {
    actorId: "admin-1", action: "ADMIN_PRODUCT_UPDATE", entityType: "Product", entityId: "p1",
    metadata: { storeId: "store-1", changedFields: "…", variantCount: 6, variantsAdded: 2, variantsSwitchedOff: 0 },
  });
  assert.equal(log.saved, 1);
  assert.deepEqual(w.calls.isolation, [{ isolationLevel: "Serializable" }], "same isolation as the seller edit");
});

test("remove a colour: its variants are switched off, not deleted; adding it back switches them on", async () => {
  const w = world();
  const off = await call(w, adminBody(w, "p1", (rows) => rows.filter((row) => row.options.Rəng !== "Ağ")));
  assert.equal(off.status, 200, JSON.stringify(off.json));
  assert.deepEqual(w.state.variants.filter((v) => v.productId === "p1").map((v) => [v.id, v.isActive]), [["q-s", true], ["q-m", true], ["a-s", false], ["a-m", false]]);
  assert.equal(w.state.audits[0].metadata.variantsSwitchedOff, 2);
  const on = await call(w, adminBody(w, "p1", (rows) => rows.map((row) => ({ ...row, isActive: true }))));
  assert.equal(on.status, 200);
  assert.ok(w.state.variants.filter((v) => v.productId === "p1").every((v) => v.isActive));
  assert.equal(w.state.variants.filter((v) => v.productId === "p2").length, 1, "other products untouched");
});

test("variant limit: turning variants on beyond the plan -> the existing answer, nothing saved", async () => {
  const w = world({ activeVariantsElsewhere: 2996 }); // 2 996 + 4 here = 3 000 (BASIC); one more is too many
  const { status, json } = await call(w, adminBody(w, "p1", (rows) => [...rows, variant("Mavi", "S")]));
  assert.deepEqual([status, json.code], [403, "VARIANT_LIMIT_REACHED"]);
  assert.equal(w.state.variants.length, 5);
  assert.deepEqual([w.state.adjustments.length, w.state.audits.length], [0, 0]);
  const noPlan = world({ plan: null });
  assert.deepEqual([(await call(noPlan, adminBody(noPlan, "p1", (rows) => [...rows, variant("Mavi", "S")]))).json.code], ["SUBSCRIPTION_REQUIRED"]);
});

test("photos: another store's photo on a variant is refused with the admin text; nothing saved", async () => {
  const w = world();
  const { status, json } = await call(w, adminBody(w, "p1", (rows) => [...rows, variant("Mavi", "S", [own(9, "store-2")])]));
  assert.deepEqual([status, json.error], [422, "Məhsul şəkilləri həmin mağazanın yüklənmiş resurslarından seçilməlidir"]);
  assert.equal(w.state.variants.length, 5);
  const product = await call(w, adminBody(w, "p1", (rows) => rows, { images: ["https://example.com/a.jpg"] }));
  assert.deepEqual([product.status, product.json.error], [422, "Məhsul şəkilləri həmin mağazanın yüklənmiş resurslarından seçilməlidir"]);
});

test("an ACTIVE product left with nothing to buy is refused (blockers re-check), nothing saved", async () => {
  const w = world({ status: "ACTIVE" });
  const { status, json } = await call(w, adminBody(w, "p1", (rows) => rows.map((row) => ({ ...row, isActive: false }))));
  assert.deepEqual([status, json.error], [422, "Məhsul yayımlanmaq üçün hazır deyil."]);
  assert.ok(Array.isArray(json.reasons) && json.reasons.length > 0);
  assert.ok(w.state.variants.every((v) => v.isActive), "rolled back");
  assert.equal(w.state.audits.length, 0);
});

test("no seller-terms check for the admin; status is never changed here (and can't be sent)", async () => {
  const w = world();
  await call(w, adminBody(w, "p1"));
  assert.equal(w.calls.legalLookups, 0);
  assert.equal(w.state.products[0].status, "DRAFT");
  const withStatus = await call(w, { ...adminBody(w, "p1"), status: "ACTIVE" });
  assert.deepEqual([withStatus.status, withStatus.json.error], [422, "Məhsul məlumatlarını yoxlayın"]);
  assert.equal(w.state.products[0].status, "DRAFT");
});

test("other answers keep the admin texts: not admin, CSRF, body error, unknown product, foreign variant id, duplicate codes, stock below reserved", async () => {
  const w = world();
  assert.equal((await call(w, {}, { requireAdmin: async () => null })).status, 403);
  const rejected = new Response("{}", { status: 403 });
  assert.equal((await call(w, {}, { csrf: () => rejected })).status, 403);
  assert.equal((await call(w, {}, { readBody: async () => ({ response: new Response("{}", { status: 413 }) }) })).status, 413);
  assert.deepEqual(Object.values(await call(w, adminBody(w, "p1"), {}, "p-404")).slice(0, 1), [404]);
  const foreign = await call(w, adminBody(w, "p1", (rows) => [...rows, { ...variant("Qara", "L"), id: "x-1" }]));
  assert.deepEqual([foreign.status, foreign.json.error], [409, "Variant siyahısı dəyişdirilib; yenidən yükləyin və mövcud variantları saxlayın"]);
  const dupes = await call(w, adminBody(w, "p1", (rows) => [...rows, { ...variant("Mavi", "S"), sku: "z1" }, { ...variant("Mavi", "M"), sku: "Z1" }]));
  assert.deepEqual([dupes.status, dupes.json.error], [409, "Variant SKU-ləri təkrarlana bilməz"]);
  const reserved = world();
  reserved.state.inventory.find((i) => i.variantId === "q-s")!.reserved = 2;
  const below = await call(reserved, adminBody(reserved, "p1", (rows) => rows.map((row) => (row.id === "q-s" ? { ...row, quantity: 1 } : row))));
  assert.deepEqual([below.status, below.json.error], [422, "Stok rezerv edilmiş saydan aşağı ola bilməz"]);
  assert.equal(w.state.audits.length + reserved.state.audits.length, 0);
});

test("seller behaviour unchanged: default stock reasons and the terms gate stay; the patch lib changes only by the actor/reasons wiring", () => {
  assert.deepEqual(SELLER_STOCK_REASONS, { variantChanged: "Məhsul redaktəsində stok yeniləndi", variantInitial: "İlkin stok təyin edildi", standardChanged: "Standart məhsul stoku təyin edildi", standardInitial: "İlkin stok təyin edildi" });
  assert.deepEqual(ADMIN_STOCK_REASONS, { variantChanged: "Admin məhsul redaktəsi", variantInitial: "Admin variant stoku ilkin təyin edildi", standardChanged: "Admin məhsul redaktəsi", standardInitial: "Admin məhsul stoku ilkin təyin edildi" });
  const base = showAt(BASE, ROUTE);
  for (const text of Object.values(ADMIN_STOCK_REASONS)) assert.ok(base.includes(`"${text}"`), `existing admin reason: ${text}`);
  const now = at(PATCH_LIB);
  const undone = now
    .replace(/\/\*\* Stock history reasons\. SELLER-VARIANTS-3[\s\S]*?\n};\n\n(export class VendorProductPatchError)/, "$1")
    .replace('    /** SELLER-VARIANTS-3: "ADMIN" = the admin edit (no seller-terms check; owner decision). Default: the seller. */\n    actor?: "SELLER" | "ADMIN";\n    stockReasons?: StockReasons;\n', "")
    .replace("  const reasons = input.stockReasons ?? SELLER_STOCK_REASONS;\n", "")
    .replace('if (activating && input.actor !== "ADMIN" && !await', "if (activating && !await")
    .replace("reason: reasons.variantChanged", 'reason: "Məhsul redaktəsində stok yeniləndi"')
    .replace("reason: reasons.variantInitial", 'reason: "İlkin stok təyin edildi"')
    .replace("reason: reasons.standardChanged", 'reason: "Standart məhsul stoku təyin edildi"')
    .replace("reason: reasons.standardInitial", 'reason: "İlkin stok təyin edildi"');
  assert.equal(undone, showAt(BASE, PATCH_LIB));
  // The seller route still calls the same function without an actor (default SELLER).
  assert.equal(at("app/api/vendor/[storeId]/products/[productId]/route.ts"), showAt(BASE, "app/api/vendor/[storeId]/products/[productId]/route.ts"));
});

test("no new visible text: every admin answer already existed; the variant-specific reserved text is no longer needed", () => {
  const count = new Map<string, number>();
  for (const path of [ROUTE, HANDLER, PATCH_LIB, SCHEMA]) {
    for (const text of visibleStrings(showAt(BASE, path))) count.set(text, (count.get(text) ?? 0) - 1);
    for (const text of visibleStrings(at(path))) count.set(text, (count.get(text) ?? 0) + 1);
  }
  const added = [...count].filter(([, n]) => n > 0).map(([text]) => text);
  const removed = [...count].filter(([, n]) => n < 0).map(([text]) => text);
  // Extra copies of texts that already existed at BASE (admin route / admin schema), plus code words.
  assert.deepEqual(added.sort(), ["Admin məhsul redaktəsi", "Endirim qiyməti əsas qiymətdən aşağı olmalıdır", "Məhsul məlumatlarını yoxlayın", "Məhsul tapılmadı", "Məhsul şəkilləri həmin mağazanın yüklənmiş resurslarından seçilməlidir", "Promise", "Serializable", "Variant endirimi əsas qiymətdən aşağı olmalıdır"].sort());
  const before = [ROUTE, SCHEMA].map((path) => showAt(BASE, path)).join("\n");
  for (const text of added.filter((item) => !["Promise", "Serializable"].includes(item))) assert.ok(before.includes(`"${text}"`), `existed at BASE: ${text}`);
  assert.deepEqual(removed, ["Variant stoku rezerv edilmiş saydan aşağı ola bilməz"]);
});

test("scope: exact files; no UI, schema, package or database change", () => {
  const expected = [ROUTE, HANDLER, PATCH_LIB, SCHEMA, "scripts/product-patch-fake.ts", "scripts/seller-variants-3-server.test.ts",
    "scripts/admin-product-management.test.ts", "scripts/cleanup-1.test.ts", "scripts/legal-acceptance-b.test.ts", "scripts/product-category-choice.test.ts", "scripts/sec-fix-2.test.ts"].sort();
  const files = changedFiles(BASE, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(BASE, TASK, "components", "app/admin", "app/vendor", "app/(customer)", "prisma", "package.json", "package-lock.json"), []);
});
