/**
 * ADMIN-PRODUCTS-1 (task b0 of release-output/admin-products-audit-1-report.md): the seller's product rules applied
 * when the admin edits or imports products for a store. No new texts: callers answer with the existing
 * entitlementErrorResponse / publication blocker messages.
 */
import { getProductPublicationBlockers, type DraftProductCandidate } from "@/lib/admin-store-product-publishing";
import { assertVariantLimit, EntitlementError, lockStoreEntitlement } from "@/lib/subscription-entitlements";
import { sizeCategorySelect } from "@/lib/size-requirement";

/**
 * Admin product edit: when more variants are active than before, the store's variant limit applies, exactly like the
 * seller edit (lib/vendor-product-patch.ts): lock the store, require a selling plan, then assertVariantLimit.
 * Turning variants off or keeping the same number never needs a plan.
 */
export async function assertAdminVariantActivation(
  tx: unknown,
  input: { storeId: string; productId: string; existingActive: number; incomingActive: number },
) {
  if (input.incomingActive <= input.existingActive) return;
  const entitlement = await lockStoreEntitlement(tx, input.storeId);
  if (!entitlement.eligible || !entitlement.plan) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null);
  await assertVariantLimit(tx, input.storeId, entitlement.plan, input.productId, input.incomingActive);
}

/**
 * Admin import: new variants are created active, so the rows' variants count against the store's variant limit, like
 * the seller's create (app/api/vendor/[storeId]/products/route.ts: productId "" = no existing product). Rows without
 * variants never need a plan. Called inside the import transaction, before any product is written; an error rolls the
 * whole file back (all-or-nothing as before).
 */
export async function assertAdminImportVariantLimit(tx: unknown, storeId: string, newActiveVariants: number) {
  if (newActiveVariants <= 0) return;
  const entitlement = await lockStoreEntitlement(tx, storeId);
  if (!entitlement.eligible || !entitlement.plan) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null);
  await assertVariantLimit(tx, storeId, entitlement.plan, "", newActiveVariants);
}

/** Thrown inside the admin edit transaction to roll it back; the route answers with the existing blocker texts. */
export class AdminActiveProductBlockedError extends Error {
  constructor(readonly reasons: string[]) {
    super("ADMIN_ACTIVE_PRODUCT_BLOCKED");
    this.name = "AdminActiveProductBlockedError";
  }
}

/** Same shape the admin status route loads for its publication check (app/api/admin/[...resource]/route.ts). */
export const productPublicationSelect = {
  id: true, name: true, description: true, price: true, discountPrice: true, categoryId: true, status: true, images: true,
  category: { select: { isActive: true, ...sizeCategorySelect } },
  inventory: { select: { variantId: true, quantity: true, reserved: true } },
  variants: {
    select: {
      id: true, name: true, options: true, isActive: true, price: true, discountPrice: true,
      inventory: { select: { variantId: true, quantity: true, reserved: true } },
    },
  },
} as const;

/**
 * Admin edit of an ACTIVE product: after the changes are written (same transaction), the product must still pass the
 * publication checks, so it cannot be left with nothing to buy. Returns the existing blocker texts ([] = fine; a
 * product that is not ACTIVE is never checked here).
 */
export async function activeProductBlockersAfterEdit(
  tx: { product: { findUnique(args: { where: { id: string }; select: typeof productPublicationSelect }): Promise<(DraftProductCandidate & { status: string }) | null> } },
  productId: string,
): Promise<string[]> {
  const product = await tx.product.findUnique({ where: { id: productId }, select: productPublicationSelect });
  if (!product || product.status !== "ACTIVE") return [];
  // PRODUCT-ENTRY-P2 H4: this edit publishes nothing, so the photo rule is not applied here (an active product that
  // has no photo from before must stay editable by the admin). SIZE-1 S3: the size rule likewise (owner Q5: old live
  // products only get a badge, never blocked from editing). VARIANTS-FIX-3 D: a sold-out live product stays editable too.
  return getProductPublicationBlockers(product, { requirePhoto: false, requireSize: false, requireStock: false });
}
