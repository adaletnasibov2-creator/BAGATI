import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolveSubscriptionPlanSlug, type EntitlementPlan } from "@/lib/subscription-plans";

export type { EntitlementPlan } from "@/lib/subscription-plans";

export const subscriptionFeatures = [
  "BULK_IMPORT", "ADVANCED_ANALYTICS", "REPORT_EXPORT", "STAFF_ACCOUNTS",
  "ADVANCED_CAMPAIGNS", "STOREFRONT_CUSTOMIZATION", "API_ACCESS",
  "POS_INTEGRATION", "ERP_INTEGRATION", "PRIORITY_SUPPORT", "PRO_BADGE",
] as const;
export type SubscriptionFeature = (typeof subscriptionFeatures)[number];

export const planEntitlements: Record<EntitlementPlan, {
  activeProducts: number; activeVariants: number; staffAccounts: number;
  features: ReadonlySet<SubscriptionFeature>;
}> = {
  BASIC: { activeProducts: 1_000, activeVariants: 3_000, staffAccounts: 0, features: new Set(["BULK_IMPORT"]) },
  PRO: { activeProducts: 3_000, activeVariants: 10_000, staffAccounts: 5, features: new Set(subscriptionFeatures) },
};

/**
 * The store's unrevoked admin complimentary (free) grant, or null.
 * Required (not optional) on purpose: every caller must load it, so a missed caller fails to compile.
 * The SQL twin of this rule is `publicStoreEligibilityBaseWhere` in lib/seller-legal-policy.ts.
 */
export type ComplimentaryEntitlementState = { tier: EntitlementPlan; endsAt: Date | null } | null;

/** Prisma relation select for the unrevoked grant (at most one exists: partial unique index). */
export const activeComplimentaryEntitlementSelect = {
  where: { revokedAt: null },
  orderBy: { grantedAt: "desc" },
  take: 1,
  select: { tier: true, endsAt: true },
} as const;

/** Maps the rows loaded with `activeComplimentaryEntitlementSelect` to the rule input. */
export function complimentaryFromRows(rows: ReadonlyArray<{ tier: string; endsAt: Date | null }> | null | undefined): ComplimentaryEntitlementState {
  const row = rows?.[0];
  if (!row || (row.tier !== "BASIC" && row.tier !== "PRO")) return null;
  return { tier: row.tier, endsAt: row.endsAt };
}

export function isComplimentaryCurrent(complimentary: ComplimentaryEntitlementState, now = new Date()) {
  return Boolean(complimentary && (!complimentary.endsAt || complimentary.endsAt > now));
}

export type StoreEntitlementState = {
  adminManaged: boolean;
  storeStatus: string;
  storeActive: boolean;
  vendorActive: boolean;
  cityActive: boolean;
  subscriptionStatus: string | null;
  planSlug: string | null;
  planActive: boolean;
  periodStart?: Date | null;
  periodEnd: Date | null;
  complimentary: ComplimentaryEntitlementState;
};

/** An ACTIVE subscription to an active Basic / Pro plan inside its period. */
export function hasCurrentPaidPlan(state: Pick<StoreEntitlementState, "subscriptionStatus" | "planSlug" | "planActive" | "periodStart" | "periodEnd">, now = new Date()): boolean {
  return state.subscriptionStatus === "ACTIVE" && state.planActive && Boolean(resolveSubscriptionPlanSlug(state.planSlug))
    && (!state.periodStart || state.periodStart <= now) && (!state.periodEnd || state.periodEnd > now);
}

/** FIRST-DAY-1: the store has not passed the admin's review yet (never sent, waiting, or sent back). */
export function isAwaitingApproval(storeStatus: string): boolean {
  return storeStatus === "DRAFT" || storeStatus === "PENDING_REVIEW" || storeStatus === "REJECTED";
}

/**
 * FIRST-DAY-1: WORDING only, never a permission. The seller sees no plan, price or "upgrade" words while the store waits
 * for approval or sells with the admin's free (complimentary) grant. A seller with a current paid plan, and an approved
 * store without any plan or grant, see everything as before.
 */
export function hidesPlanWording(state: StoreEntitlementState, now = new Date()): boolean {
  if (hasCurrentPaidPlan(state, now)) return false;
  return isAwaitingApproval(state.storeStatus) || isComplimentaryCurrent(state.complimentary, now);
}

/**
 * Sell rule. A store sells when its base checks pass AND it is admin-managed, has a current paid
 * subscription, or has a current admin complimentary grant. Plan precedence: paid subscription,
 * then the complimentary tier, then BASIC for admin-managed stores.
 */
export function resolveStoreEntitlements(state: StoreEntitlementState, now = new Date()) {
  const plan = resolveSubscriptionPlanSlug(state.planSlug);
  const baseEligible = state.storeActive && state.storeStatus === "ACTIVE" && state.vendorActive && state.cityActive;
  const subscriptionEligible = hasCurrentPaidPlan(state, now);
  const complimentaryEligible = isComplimentaryCurrent(state.complimentary, now);
  const eligible = baseEligible && (state.adminManaged || subscriptionEligible || complimentaryEligible);
  const resolvedPlan: EntitlementPlan | null = !eligible ? null
    : subscriptionEligible ? plan
      : complimentaryEligible && state.complimentary ? state.complimentary.tier
        : state.adminManaged ? "BASIC" : null;
  return { eligible, plan: resolvedPlan, limits: resolvedPlan ? planEntitlements[resolvedPlan] : null };
}

export function isProBadgeEligible(state: StoreEntitlementState, now = new Date()) {
  return resolveStoreEntitlements(state, now).plan === "PRO";
}

export async function getStoreEntitlements(storeId: string, client: any = prisma, now = new Date()) {
  const store = await client.store.findUnique({
    where: { id: storeId },
    select: { id: true, status: true, isActive: true, adminManaged: true, city: { select: { isActive: true } }, vendor: { select: { user: { select: { isActive: true } } } }, subscription: { select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, plan: { select: { slug: true, isActive: true } } } }, complimentaryEntitlements: activeComplimentaryEntitlementSelect },
  });
  if (!store) return { exists: false as const, eligible: false, plan: null, limits: null };
  const resolved = resolveStoreEntitlements({
    adminManaged: store.adminManaged,
    storeStatus: store.status, storeActive: store.isActive, cityActive: store.city.isActive,
    vendorActive: store.vendor.user.isActive, subscriptionStatus: store.subscription?.status ?? null,
    planSlug: store.subscription?.plan.slug ?? null, planActive: store.subscription?.plan.isActive ?? false,
    periodStart: store.subscription?.currentPeriodStart ?? null,
    periodEnd: store.subscription?.currentPeriodEnd ?? null,
    complimentary: complimentaryFromRows(store.complimentaryEntitlements),
  }, now);
  return { exists: true as const, ...resolved };
}

export class EntitlementError extends Error {
  constructor(readonly code: string, readonly plan: EntitlementPlan | null, readonly current?: number, readonly limit?: number) {
    super(code);
    this.name = "EntitlementError";
  }
}

export function exceedsEntitlementLimit(current: number, addition: number, limit: number) {
  return current + addition > limit;
}

export function exceedsVariantLimit(currentStoreActive: number, currentProductActive: number, incomingProductActive: number, limit: number) {
  return exceedsEntitlementLimit(currentStoreActive - currentProductActive, incomingProductActive, limit);
}

/** The existing active-product limit sentence (also shown by the seller's plan meter, SELLER-PANEL-3). */
export function productLimitReachedMessage(plan: EntitlementPlan | null | undefined): string {
  return plan === "PRO" ? "PRO paketində maksimum 3 000 aktiv məhsul yerləşdirə bilərsiniz." : "BASIC paketində maksimum 1 000 aktiv məhsul yerləşdirə bilərsiniz. Daha çox məhsul üçün PRO paketinə keçin.";
}

export function entitlementErrorResponse(error: EntitlementError) {
  const status = error.code === "SUBSCRIPTION_REQUIRED" ? 409 : 403;
  return Response.json({ error: entitlementErrorMessage(error), code: error.code, ...(error.current !== undefined ? { current: error.current } : {}), ...(error.limit !== undefined ? { limit: error.limit } : {}), plan: error.plan, upgradeTarget: error.plan === "BASIC" ? "PRO" : null, subscriptionUrl: "/vendor/subscription" }, { status });
}

/** The text of an entitlement refusal (also used per product by lib/product-removal.ts, PRODUCT-LIFECYCLE-1). */
export function entitlementErrorMessage(error: EntitlementError): string {
  const messages: Record<string, string> = {
    SUBSCRIPTION_REQUIRED: "Bu əməliyyat üçün aktiv mağaza və abunəlik tələb olunur.",
    BULK_IMPORT_PRO_ONLY: "Toplu məhsul idxalı yalnız PRO paketində mövcuddur.",
    ADVANCED_ANALYTICS_PRO_ONLY: "Ətraflı analitika yalnız PRO paketində mövcuddur.",
    REPORT_EXPORT_PRO_ONLY: "Hesabat ixracı yalnız PRO paketində mövcuddur.",
    PRODUCT_LIMIT_REACHED: productLimitReachedMessage(error.plan),
    VARIANT_LIMIT_REACHED: error.plan === "PRO" ? "PRO paketində maksimum 10 000 aktiv variant mümkündür." : "BASIC paketində maksimum 3 000 aktiv variant mümkündür. Daha çox variant üçün PRO paketinə keçin.",
  };
  return messages[error.code] ?? "Abunəlik imkanları bu əməliyyata icazə vermir.";
}

export function hasFeature(entitlement: { eligible: boolean; plan: EntitlementPlan | null }, feature: SubscriptionFeature) {
  return Boolean(entitlement.eligible && entitlement.plan && planEntitlements[entitlement.plan].features.has(feature));
}

export function assertFeature(entitlement: { eligible: boolean; plan: EntitlementPlan | null }, feature: SubscriptionFeature) {
  if (!entitlement.eligible || !entitlement.plan) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null);
  if (!hasFeature(entitlement, feature)) throw new EntitlementError(`${feature}_PRO_ONLY`, entitlement.plan);
}

/** Serializes entitlement count-and-write operations per store to prevent concurrent limit bypasses. */
export async function lockStoreEntitlement(tx: Prisma.TransactionClient | any, storeId: string) {
  const rows = await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
  if (!rows.length) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null);
  return getStoreEntitlements(storeId, tx);
}

export async function assertProductLimit(tx: any, storeId: string, plan: EntitlementPlan) {
  const limit = planEntitlements[plan].activeProducts;
  const current = await tx.product.count({ where: { storeId, status: "ACTIVE" } });
  if (exceedsEntitlementLimit(current, 1, limit)) throw new EntitlementError("PRODUCT_LIMIT_REACHED", plan, current, limit);
}

/** The variants counted toward the plan's active-variant limit (PRODUCT-LIFECYCLE-1 G3); also the seller meter. */
export function activeVariantLimitWhere(storeId: string) {
  return { isActive: true, product: { storeId, status: { not: "ARCHIVED" as const } } };
}

export async function assertVariantLimit(tx: any, storeId: string, plan: EntitlementPlan, productId: string, incomingActive: number) {
  const limit = planEntitlements[plan].activeVariants;
  // PRODUCT-LIFECYCLE-1 (G3, owner decision): active variants count only on products that are NOT archived (drafts
  // still count), so archiving a product frees its variant slots. Leaving the archive is checked by the callers.
  const [current, currentProduct] = await Promise.all([
    tx.productVariant.count({ where: activeVariantLimitWhere(storeId) }),
    tx.productVariant.count({ where: { isActive: true, productId, product: { status: { not: "ARCHIVED" } } } }),
  ]);
  if (exceedsVariantLimit(current, currentProduct, incomingActive, limit)) throw new EntitlementError("VARIANT_LIMIT_REACHED", plan, current, limit);
}
