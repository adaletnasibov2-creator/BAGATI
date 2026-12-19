import { missingSellerLegalFields, type SellerLegalRequirement } from "@/lib/seller-legal-policy";

type StoreSubmissionState = {
  status: string;
  legalInfoApproved: boolean;
  adminManaged: boolean;
  hasSubscription: boolean;
  sellerType: string | null;
  legalName: string | null;
  voen: string | null;
  legalAddress: string | null;
  /** STORE-CITY-CHECK-1: the store's city is switched on in the admin panel (Store.city.isActive). */
  cityActive: boolean;
};

/** The seller profile save uses the same sentence when a city that is switched off is chosen. */
export const STORE_CITY_REQUIRED_TEXT = "Aktiv şəhər seçin";

export type StoreSubmissionResult =
  | { ok: true }
  // "SUBSCRIPTION_REQUIRED" is no longer returned (PILOT-FREE-ONBOARDING-1); kept in the type so the existing route
  // handling still compiles.
  | { ok: false; reason: "INVALID_STATUS" | "LEGAL_INFORMATION_INCOMPLETE" | "CITY_INACTIVE" | "SUBSCRIPTION_REQUIRED"; missingFields: SellerLegalRequirement[] };

/**
 * May the seller send the store for admin review? Status, legal fields and a city that is switched on (every store has a
 * city: Store.cityId is NOT NULL; one whose city is off could not open for sale after the approval).
 * PILOT-FREE-ONBOARDING-1: a plan is no longer required to submit. Selling is still gated at approval and in public
 * visibility by the entitlement rule (free grant, paid ACTIVE subscription, or admin-managed), so submitting without a
 * plan cannot make a store sellable (lib/admin-store-product-publishing.ts getStorePublicationBlockers).
 * `adminManaged` / `hasSubscription` stay in the input for the existing caller; they no longer change the result.
 */
export function checkStoreSubmission(state: StoreSubmissionState): StoreSubmissionResult {
  const canSubmit = state.status === "DRAFT"
    || state.status === "REJECTED"
    || (state.status === "ACTIVE" && !state.legalInfoApproved);
  if (!canSubmit) return { ok: false, reason: "INVALID_STATUS", missingFields: [] };

  const missingFields = missingSellerLegalFields(state);
  if (missingFields.length) return { ok: false, reason: "LEGAL_INFORMATION_INCOMPLETE", missingFields };
  if (!state.cityActive) return { ok: false, reason: "CITY_INACTIVE", missingFields: [] };
  return { ok: true };
}
