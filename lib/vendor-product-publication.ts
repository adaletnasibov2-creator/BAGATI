import {
  getProductPublicationBlockers,
  getStorePublicationBlockers,
  type DraftProductCandidate,
  type StorePublicationState,
} from "@/lib/admin-store-product-publishing";
import { hidesPlanWording, planEntitlements, resolveStoreEntitlements, type EntitlementPlan } from "@/lib/subscription-entitlements";
import { STORE_BLOCKER_TEXT } from "@/lib/store-blocker-text";

export type VendorProductActivationResult =
  | { ok: true; plan: EntitlementPlan }
  | { ok: false; reason: "STORE_NOT_ELIGIBLE"; blockers: string[] }
  | { ok: false; reason: "PRODUCT_NOT_READY"; blockers: string[] }
  | { ok: false; reason: "PRODUCT_LIMIT_REACHED"; plan: EntitlementPlan; current: number; limit: number; hidePlanWording?: boolean };

const NOT_ELIGIBLE = "Mağaza satış üçün uyğun deyil.";

export function isVendorProductActivation(currentStatus: string, nextStatus: string | undefined): boolean {
  return nextStatus === "ACTIVE" && currentStatus !== "ACTIVE";
}

export function checkVendorProductActivation(input: {
  store: StorePublicationState;
  product: DraftProductCandidate;
  activeProductCount: number;
  now?: Date;
}): VendorProductActivationResult {
  const now = input.now ?? new Date();
  const state = {
    adminManaged: input.store.adminManaged,
    storeStatus: input.store.status,
    storeActive: input.store.isActive,
    vendorActive: input.store.vendorActive,
    cityActive: input.store.cityActive,
    subscriptionStatus: input.store.subscriptionStatus,
    planSlug: input.store.planSlug,
    planActive: input.store.planActive,
    periodStart: input.store.periodStart,
    periodEnd: input.store.periodEnd,
    complimentary: input.store.complimentary,
  };
  const hidePlanWording = hidesPlanWording(state, now);
  const storeBlockers = getStorePublicationBlockers(input.store, now);
  // FIRST-DAY-1: the decision uses every blocker; only the plan sentence is left out of what this seller reads.
  if (storeBlockers.length) {
    const readable = hidePlanWording ? storeBlockers.filter((blocker) => blocker !== STORE_BLOCKER_TEXT.planRequired) : storeBlockers;
    return { ok: false, reason: "STORE_NOT_ELIGIBLE", blockers: readable.length ? readable : [NOT_ELIGIBLE] };
  }

  const productBlockers = getProductPublicationBlockers(input.product);
  if (productBlockers.length) return { ok: false, reason: "PRODUCT_NOT_READY", blockers: productBlockers };

  const entitlement = resolveStoreEntitlements(state, now);
  if (!entitlement.eligible || !entitlement.plan) {
    return { ok: false, reason: "STORE_NOT_ELIGIBLE", blockers: [NOT_ELIGIBLE] };
  }

  const limit = planEntitlements[entitlement.plan].activeProducts;
  if (input.activeProductCount >= limit) {
    return { ok: false, reason: "PRODUCT_LIMIT_REACHED", plan: entitlement.plan, current: input.activeProductCount, limit, ...(hidePlanWording ? { hidePlanWording } : {}) };
  }
  return { ok: true, plan: entitlement.plan };
}
