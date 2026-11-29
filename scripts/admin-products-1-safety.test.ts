/**
 * ADMIN-PRODUCTS-1 commit 2 (task b0): admin safety gaps.
 * (a) admin edit turning variants on -> store lock + variant limit, like the seller edit;
 * (b) admin import -> new (active) variants count against the variant limit, checked before any write;
 * (c) admin edit of an ACTIVE product re-checks the publication blockers (existing texts);
 * (d) storeId in the ADMIN_PRODUCT_UPDATE audit metadata; (e) no new visible text; (f) scope.
 * In-memory fake transactions only (no database).
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  activeProductBlockersAfterEdit,
  AdminActiveProductBlockedError,
  assertAdminImportVariantLimit,
  assertAdminVariantActivation,
} from "../lib/admin-product-safety";
import { EntitlementError, entitlementErrorResponse } from "../lib/subscription-entitlements";
import { BASE, changedFiles, commitOf, showAt, visibleDiff } from "./admin-products-1-scan";

const LINKS = commitOf("ADMIN-PRODUCTS-1 links:");
const TASK = commitOf("ADMIN-PRODUCTS-1 safety:");
const at = (path: string) => showAt(TASK, path);
const FROM = LINKS ?? BASE;

const EDIT_ROUTE = "app/api/admin/products/[productId]/route.ts";
const IMPORT_ROUTE = "app/api/admin/stores/[storeId]/imports/route.ts";
const LIB = "lib/admin-product-safety.ts";

// ---- in-memory fake transaction: only the calls lockStoreEntitlement / assertVariantLimit make ----
function fakeTx(opts: { plan: "basic" | "professional" | null; storeActiveVariants: number; productActiveVariants?: number }) {
  const calls: string[] = [];
  const tx = {
    $queryRaw: async () => { calls.push("lock"); return [{ id: "store-1" }]; },
    store: {
      findUnique: async () => ({
        id: "store-1", status: "ACTIVE", isActive: true, adminManaged: false,
        city: { isActive: true }, vendor: { user: { isActive: true } },
        subscription: opts.plan ? { status: "ACTIVE", currentPeriodStart: null, currentPeriodEnd: null, plan: { slug: opts.plan, isActive: true } } : null,
        complimentaryEntitlements: [],
      }),
    },
    productVariant: {
      count: async (args: { where: { productId?: string; product?: { storeId: string } } }) => {
        calls.push(args.where.productId !== undefined ? `count:product:${args.where.productId}` : "count:store");
        return args.where.productId !== undefined ? (args.where.productId ? opts.productActiveVariants ?? 0 : 0) : opts.storeActiveVariants;
      },
    },
  };
  return { tx, calls };
}
const limitError = (code: string) => (error: unknown) => error instanceof EntitlementError && error.code === code;

test("(a) admin edit: same or fewer active variants never needs a plan or a lock", async () => {
  const { tx, calls } = fakeTx({ plan: null, storeActiveVariants: 99999 });
  await assertAdminVariantActivation(tx, { storeId: "store-1", productId: "p-1", existingActive: 3, incomingActive: 3 });
  await assertAdminVariantActivation(tx, { storeId: "store-1", productId: "p-1", existingActive: 3, incomingActive: 0 });
  assert.deepEqual(calls, []);
});

test("(a) admin edit: turning variants on locks the store and applies the BASIC 3 000 variant limit", async () => {
  // Store has 2 999 active variants, 1 of them on this product; going to 2 on this product -> 2 998 + 2 = 3 000: allowed.
  const ok = fakeTx({ plan: "basic", storeActiveVariants: 2999, productActiveVariants: 1 });
  await assertAdminVariantActivation(ok.tx, { storeId: "store-1", productId: "p-1", existingActive: 1, incomingActive: 2 });
  assert.equal(ok.calls[0], "lock", "the store row is locked first");
  // Store already at 3 000 (1 on this product): going to 2 -> 3 001 -> refused with the existing message.
  const over = fakeTx({ plan: "basic", storeActiveVariants: 3000, productActiveVariants: 1 });
  await assert.rejects(assertAdminVariantActivation(over.tx, { storeId: "store-1", productId: "p-1", existingActive: 1, incomingActive: 2 }), limitError("VARIANT_LIMIT_REACHED"));
  // PRO keeps 10 000.
  const pro = fakeTx({ plan: "professional", storeActiveVariants: 9999, productActiveVariants: 0 });
  await assertAdminVariantActivation(pro.tx, { storeId: "store-1", productId: "p-1", existingActive: 0, incomingActive: 1 });
  const proOver = fakeTx({ plan: "professional", storeActiveVariants: 10000, productActiveVariants: 0 });
  await assert.rejects(assertAdminVariantActivation(proOver.tx, { storeId: "store-1", productId: "p-1", existingActive: 0, incomingActive: 1 }), limitError("VARIANT_LIMIT_REACHED"));
  // No selling plan -> the existing SUBSCRIPTION_REQUIRED answer (like the seller).
  const none = fakeTx({ plan: null, storeActiveVariants: 0 });
  await assert.rejects(assertAdminVariantActivation(none.tx, { storeId: "store-1", productId: "p-1", existingActive: 0, incomingActive: 1 }), limitError("SUBSCRIPTION_REQUIRED"));
});

test("(a)/(b) the answers reuse the existing entitlement texts", async () => {
  const body = await entitlementErrorResponse(new EntitlementError("VARIANT_LIMIT_REACHED", "BASIC", 3000, 3000)).json() as { error: string };
  assert.equal(body.error, "BASIC paketində maksimum 3 000 aktiv variant mümkündür. Daha çox variant üçün PRO paketinə keçin.");
  const none = await entitlementErrorResponse(new EntitlementError("SUBSCRIPTION_REQUIRED", null)).json() as { error: string };
  assert.equal(none.error, "Bu əməliyyat üçün aktiv mağaza və abunəlik tələb olunur.");
});

test("(b) admin import: rows without variants need nothing; new variants count against the limit", async () => {
  const none = fakeTx({ plan: null, storeActiveVariants: 0 });
  await assertAdminImportVariantLimit(none.tx, "store-1", 0);
  assert.deepEqual(none.calls, [], "no variants: no plan, no lock (drafts without variants import as before)");
  const ok = fakeTx({ plan: "basic", storeActiveVariants: 2990 });
  await assertAdminImportVariantLimit(ok.tx, "store-1", 10);
  assert.deepEqual(ok.calls, ["lock", "count:store", "count:product:"], "locked, store-wide count, no existing product");
  const over = fakeTx({ plan: "basic", storeActiveVariants: 2990 });
  await assert.rejects(assertAdminImportVariantLimit(over.tx, "store-1", 11), limitError("VARIANT_LIMIT_REACHED"));
  const noPlan = fakeTx({ plan: null, storeActiveVariants: 0 });
  await assert.rejects(assertAdminImportVariantLimit(noPlan.tx, "store-1", 1), limitError("SUBSCRIPTION_REQUIRED"));
});

test("(b) import route: the check runs first in the transaction; failure marks the import FAILED and answers with the existing texts", () => {
  const route = at(IMPORT_ROUTE);
  assert.ok(route.includes("const result = await prisma.$transaction(async (tx) => {\n      // ADMIN-PRODUCTS-1: new variants are created active -> the store's variant limit, checked before any write.\n      await assertAdminImportVariantLimit(tx, storeId, validRows.reduce((sum, row) => sum + (row.action === \"update\" && row.existingId ? 0 : row.product.variants.length), 0));\n      let created = 0;"));
  const catchBlock = route.slice(route.indexOf("  } catch (error) {"));
  assert.ok(catchBlock.indexOf('status: "FAILED"') < catchBlock.indexOf("if (error instanceof EntitlementError) return entitlementErrorResponse(error);"), "history row is marked FAILED first");
  assert.ok(route.includes('status: "DRAFT",'), "imported products stay drafts");
  assert.ok(route.includes("}, { maxWait: 10_000, timeout: 60_000 });"), "one transaction for the whole file");
});

function candidate(over: Record<string, unknown>) {
  return {
    id: "p-1", name: "Köynək", description: null, price: "10.00", discountPrice: null, categoryId: "c-1", status: "ACTIVE",
    category: { isActive: true }, inventory: [{ variantId: null, quantity: 1, reserved: 0 }], variants: [], ...over,
  };
}
const productTx = (row: unknown) => ({ product: { findUnique: async () => row } }) as unknown as Parameters<typeof activeProductBlockersAfterEdit>[0];

test("(c) ACTIVE product after the edit: blockers are re-checked with the existing texts; drafts are not checked", async () => {
  assert.deepEqual(await activeProductBlockersAfterEdit(productTx(candidate({})), "p-1"), []);
  const allOff = candidate({
    inventory: [],
    variants: [{ id: "v-1", name: "M", options: { size: "M" }, isActive: false, price: null, discountPrice: null, inventory: [{ variantId: "v-1", quantity: 3, reserved: 0 }] }],
  });
  assert.deepEqual(await activeProductBlockersAfterEdit(productTx(allOff), "p-1"), ["Satış üçün stok qeydi mövcud deyil."], "nothing left to buy");
  assert.deepEqual(await activeProductBlockersAfterEdit(productTx({ ...allOff, status: "DRAFT" }), "p-1"), [], "drafts are not checked");
  assert.deepEqual(await activeProductBlockersAfterEdit(productTx(null), "p-1"), []);
  const error = new AdminActiveProductBlockedError(["x"]);
  assert.deepEqual(error.reasons, ["x"]);
});

test("(a)/(c)/(d) edit route wiring: limit before writes, blockers before the audit row, storeId in the audit metadata", () => {
  const route = at(EDIT_ROUTE);
  const limitAt = route.indexOf("await assertAdminVariantActivation(tx, {");
  assert.ok(limitAt > 0 && limitAt < route.indexOf("const saved = await tx.product.update("), "variant limit before any write");
  assert.ok(route.includes("existingActive: product.variants.filter((variant) => variant.isActive).length,"));
  assert.ok(route.includes("incomingActive: values.variants.filter((variant) => variant.isActive).length,"));
  const blockersAt = route.indexOf("const blockers = await activeProductBlockersAfterEdit(tx, product.id);");
  assert.ok(blockersAt > route.indexOf("for (const variant of values.variants) {") && blockersAt < route.indexOf("await tx.auditLog.create({"));
  assert.ok(route.includes("if (blockers.length) throw new AdminActiveProductBlockedError(blockers);"));
  assert.ok(route.includes("metadata: { storeId: product.storeId, changedFields: Object.keys(values), variantCount: values.variants.length },"));
  assert.ok(route.includes("if (error instanceof EntitlementError) return entitlementErrorResponse(error);"));
  assert.ok(route.includes('if (error instanceof AdminActiveProductBlockedError) return NextResponse.json({ error: "Məhsul yayımlanmaq üçün hazır deyil.", reasons: error.reasons }, { status: 422 });'));
  // That sentence is the existing admin status-route text (reused, not new).
  assert.ok(showAt(BASE, "app/api/admin/[...resource]/route.ts").includes('"Məhsul yayımlanmaq üçün hazır deyil."'));
});

test("(e) scanner: no new visible text (only the reused blocker sentence and code names)", () => {
  const { removed, added } = visibleDiff(FROM, TASK, [EDIT_ROUTE, IMPORT_ROUTE, LIB]);
  assert.deepEqual(removed, []);
  assert.deepEqual(added, [
    `${EDIT_ROUTE}: Məhsul yayımlanmaq üçün hazır deyil.`,
    `${LIB}: AdminActiveProductBlockedError`,
  ]);
});

test("(f) scope: exact files after commit 1; no UI, customer, seller, legal, prisma or package file", () => {
  const expected = [EDIT_ROUTE, IMPORT_ROUTE, LIB, "scripts/admin-products-1-safety.test.ts"].sort();
  const files = changedFiles(FROM, TASK);
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  assert.deepEqual(changedFiles(FROM, TASK, "components", "app/admin", "app/(customer)", "app/vendor", "app/api/vendor", "lib/legal-versions.ts", "prisma", "package.json", "package-lock.json"), []);
});
