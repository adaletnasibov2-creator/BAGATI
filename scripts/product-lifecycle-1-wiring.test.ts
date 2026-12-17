/**
 * PRODUCT-LIFECYCLE-1: wiring pins (the lib itself is tested in scripts/product-lifecycle-1.test.ts).
 * Routes (own store only for the seller, any store for the admin, CSRF, flood cap, capped body), the checkout lock order
 * (cart products locked before the cart is read), the UI (lists, product pages, store link, stock page), G3 / G8 wiring.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

test("PRODUCT-LIFECYCLE-1: routes - seller own store only, admin any store; CSRF, limiter, capped body", () => {
  const seller = read("app/api/vendor/[storeId]/products/actions/route.ts");
  assert.match(seller, /const access = await requireStoreAccess\(storeId\);\n\s+return hasVendorProductStoreAccess\(access\) \? \{ actor: \{ kind: "SELLER", userId: access\.user\.id \}, storeId: access\.storeId \} : null;/);
  assert.match(seller, /csrf: \(\) => csrfRejection\(request\)/);
  assert.match(seller, /allow: \(userId\) => allowSellerProductActions\(userId, request\.headers\)/);
  assert.match(seller, /readJsonCapped\(request, JSON_BODY_LIMITS\.medium\)/);
  const admin = read("app/api/admin/products/actions/route.ts");
  assert.match(admin, /const admin = await requireStaff\("products", "change"\);\n\s+owner = admin\?\.access\.level === "OWNER";\n\s+return admin \? \{ actor: \{ kind: "ADMIN", userId: admin\.id \} \} : null;/);
  assert.match(admin, /allowAdminRequest\("admin-product-actions", adminId, request\.headers, PRODUCT_ACTIONS_RATE_LIMIT\)/);
  assert.match(admin, /csrf: \(\) => csrfRejection\(request\)/);
  assert.match(read("lib/admin-request-limit.ts"), /"admin-product-actions"/);
  // The old seller DELETE keeps its meaning (archive only) and now writes the audit row through the lib.
  assert.match(read("app/api/vendor/[storeId]/products/[productId]/route.ts"), /runProductAction\(productActionRuntime, \{ actor: \{ kind: "SELLER", userId: access\.user\.id \}, action: "archive", ids: \[productId\], storeId: access\.storeId \}\)/);
});

test("PRODUCT-LIFECYCLE-1: checkout locks the cart's stores FOR KEY SHARE + products FOR SHARE before reading the cart", () => {
  const route = read("app/api/orders/route.ts");
  const cartLock = route.indexOf(`'SELECT "id" FROM "Cart" WHERE "userId" = $1 FOR UPDATE'`);
  const ids = route.indexOf(`'SELECT DISTINCT ci."productId", p."storeId" FROM "CartItem" ci JOIN "Cart" c ON c."id" = ci."cartId" LEFT JOIN "Product" p ON p."id" = ci."productId" WHERE c."userId" = $1'`);
  const firstLock = route.indexOf("const lockedProductIds=await lockCartProducts(tx,cartRows);");
  const cartRead = route.indexOf("const cart=await tx.cart.findUnique({where:{userId:user.id},include:{items:");
  const lateLines = route.indexOf("await lockCartProducts(tx,items.filter((item)=>!lockedProductIds.has(item.product.id))");
  const eligibility = route.indexOf("const eligibleProductIds=await resolvePublicProductEligibility");
  const inventoryLock = route.indexOf(`'SELECT "id" FROM "Inventory" WHERE "id" = $1 FOR UPDATE'`);
  assert.ok(cartLock > 0 && cartLock < ids && ids < firstLock && firstLock < cartRead && cartRead < lateLines && lateLines < eligibility && eligibility < inventoryLock, "Cart -> ids -> Store/Product locks -> cart read -> Inventory");
  assert.match(route, /\}\}\}\}\}\}\}\}\)\.catch\(cartReadRace\);/);
  const helper = route.slice(route.indexOf("async function lockCartProducts("));
  const keyShare = helper.indexOf(`'SELECT "id" FROM "Store" WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR KEY SHARE'`);
  const share = helper.indexOf(`'SELECT "id", "status"::text AS "status" FROM "Product" WHERE "id" = ANY($1::text[]) ORDER BY "id" FOR SHARE'`);
  assert.ok(keyShare > 0 && keyShare < share, "stores before products, both sorted");
  assert.match(helper, /if\(lockedProducts\.length!==productIds\.length\|\|lockedProducts\.some\(\(row\)=>row\.status!=="ACTIVE"\)\)throw new Error\("PRODUCT_UNAVAILABLE"\);/);
  assert.match(helper, /if\(error instanceof Error&&error\.message\.includes\("Inconsistent query result"\)\)throw new Error\("PRODUCT_UNAVAILABLE"\);\n throw error;/);
  assert.match(route, /PRODUCT_UNAVAILABLE:"Məhsul artıq satışda deyil\. Səbəti yeniləyin\."/);
});

test("PRODUCT-LIFECYCLE-1: UI wiring - lists, product pages, store link, stock page filter", () => {
  const sellerList = read("components/vendor-section.tsx");
  assert.match(sellerList, /<ProductBulkBar group="seller-products" actionsUrl=\{`\/api\/vendor\/\$\{storeId\}\/products\/actions`\}/);
  assert.match(sellerList, /<ProductSelectBox group="seller-products" id=\{p\.id\} name=\{p\.name\} orderCount=\{p\._count\?\.orderItems\?\?0\}\/>/);
  assert.match(sellerList, /<ProductRowActions actionsUrl=\{`\/api\/vendor\/\$\{storeId\}\/products\/actions`\}/);
  const editor = read("components/vendor-product-editor.tsx");
  assert.match(editor, /labels=\{\{ activate: PRODUCT_LIFECYCLE_TEXT\.reactivate, remove: PRODUCT_LIFECYCLE_TEXT\.removeProduct \}\} hideArchive showActivate=\{product\.status === "ARCHIVED"\}/);
  assert.match(editor, /onOutcome=\{\(outcome\) => \{/, "the editor shows the result line itself (its form remounts after the reload)");
  const adminList = read("app/admin/_sections/products.tsx");
  assert.match(adminList, /<ProductBulkBar group="admin-products" actionsUrl="\/api\/admin\/products\/actions"/);
  assert.doesNotMatch(adminList, /r\.status!=="ARCHIVED"&&<StatusForm/, "un-archive (G2): the status form shows for every status");
  const adminDetail = read("app/admin/_sections/product-detail.tsx");
  assert.doesNotMatch(adminDetail, /product\.status!=="ARCHIVED"&&<StatusForm/);
  assert.match(adminDetail, /deletedHref=\{`\/admin\/products\?storeId=\$\{encodeURIComponent\(product\.storeId\)\}`\}/);
  assert.match(read("app/admin/_sections/store-detail.tsx"), /<Link href=\{productLinks\.products\} data-store-products-manage="" [^>]*>\{PRODUCT_LIFECYCLE_TEXT\.storeProductsLink\}<\/Link>/);
  const stock = read("components/vendor-inventory-panel.tsx");
  assert.match(stock, /showArchived \? rows : rows\.filter\(\(row\) => row\.product\.status !== "ARCHIVED"\)/);
  assert.match(stock, /\{PRODUCT_LIFECYCLE_TEXT\.showArchived\}/);
  assert.match(read("app/api/vendor/[storeId]/[section]/route.ts"), /product:\{select:\{name:true,sku:true,status:true\}\}/);
  const component = read("components/product-actions.tsx");
  assert.match(component, /useConfirmDialog/);
  assert.match(component, /productActionConfirmText\(action, counts\)/);
});

test("PRODUCT-LIFECYCLE-1 (G3 / G8): admin status route, seller meter and the archived-code text are wired", () => {
  const route = read("app/api/admin/[...resource]/route.ts");
  assert.match(route, /parsed\.data\.status !== "ARCHIVED"\n\s+\? await lockStoreEntitlement\(tx, productStore\.storeId\)/);
  assert.match(route, /if \(current\.status === "ARCHIVED" && entitlement\?\.eligible && entitlement\.plan\) \{\n\s+const comingBack = current\.variants\.filter\(\(variant\) => variant\.isActive\)\.length;\n\s+if \(comingBack > 0\) await assertVariantLimit\(tx, current\.storeId, entitlement\.plan, id, comingBack\);/);
  assert.match(read("app/api/vendor/[storeId]/[section]/route.ts"), /db\.productVariant\.count\(\{where:activeVariantLimitWhere\(storeId\)\}\)/);
  for (const path of ["app/api/vendor/[storeId]/products/[productId]/route.ts", "lib/admin-product-update.ts", "lib/store-product-create.ts"]) assert.match(read(path), /PRODUCT_LIFECYCLE_TEXT\.skuArchived/, path);
});
