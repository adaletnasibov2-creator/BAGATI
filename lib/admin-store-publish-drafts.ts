/**
 * ADMIN-PRODUCTS-1 (task e of release-output/admin-products-audit-1-report.md): "Hazır qaralamaları yayımla" on
 * /admin/stores/<id>. Publishes the store's ready drafts with the SAME function store activation and review use
 * (publishEligibleDraftProducts): product limit, publication blockers, store eligibility and conflict handling are
 * identical. The store's visibility is NOT changed. No seller-terms check (owner decision 2026-11-29, unchanged).
 * One audit row per click (actor = admin, entity = the store, counts in metadata).
 */
import {
  getStorePublicationBlockers,
  publishEligibleDraftProducts,
  type ProductPublicationResult,
  type StorePublicationState,
} from "@/lib/admin-store-product-publishing";
import { activeComplimentaryEntitlementSelect, complimentaryFromRows, resolveStoreEntitlements } from "@/lib/subscription-entitlements";
import { NextResponse } from "next/server";
import { rateLimitedResponse } from "@/lib/rate-limit-response";

export const ADMIN_STORE_PUBLISH_DRAFTS_ACTION = "ADMIN_STORE_PUBLISH_DRAFTS";
/** Per admin (and trusted IP) in this process; each click can run a long transaction. */
export const ADMIN_STORE_PUBLISH_DRAFTS_RATE_LIMIT = { limit: 5, windowMs: 60_000 } as const;

const storeSelect = {
  id: true, status: true, isActive: true, legalInfoApproved: true, adminManaged: true,
  vendor: { select: { sellerType: true, legalName: true, voen: true, legalAddress: true, user: { select: { isActive: true } } } },
  city: { select: { isActive: true } },
  subscription: { select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, plan: { select: { slug: true, isActive: true } } } },
  complimentaryEntitlements: activeComplimentaryEntitlementSelect,
} as const;

type StoreRow = {
  id: string; status: string; isActive: boolean; legalInfoApproved: boolean; adminManaged: boolean;
  vendor: { sellerType: string | null; legalName: string | null; voen: string | null; legalAddress: string | null; user: { isActive: boolean } };
  city: { isActive: boolean };
  subscription: { status: string; currentPeriodStart: Date | null; currentPeriodEnd: Date | null; plan: { slug: string; isActive: boolean } } | null;
  complimentaryEntitlements: Array<{ tier: string; endsAt: Date | null }>;
};

/** The same state store activation builds (app/api/admin/stores/[storeId]/activation/route.ts), visibility unchanged. */
export function storePublicationStateFromRow(store: StoreRow): StorePublicationState {
  return {
    status: store.status,
    isActive: store.isActive,
    legalInfoApproved: store.legalInfoApproved,
    adminManaged: store.adminManaged,
    vendorActive: store.vendor.user.isActive,
    cityActive: store.city.isActive,
    sellerType: store.vendor.sellerType,
    legalName: store.vendor.legalName,
    voen: store.vendor.voen,
    legalAddress: store.vendor.legalAddress,
    subscriptionStatus: store.subscription?.status ?? null,
    planSlug: store.subscription?.plan.slug ?? null,
    planActive: store.subscription?.plan.isActive ?? false,
    periodStart: store.subscription?.currentPeriodStart ?? null,
    periodEnd: store.subscription?.currentPeriodEnd ?? null,
    complimentary: complimentaryFromRows(store.complimentaryEntitlements),
  };
}

export type PublishStoreDraftsOutcome = { kind: "NOT_FOUND" } | { kind: "DONE"; products: ProductPublicationResult };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma transaction client or an in-memory test fake.
export async function publishStoreReadyDrafts(tx: any, input: { storeId: string; adminId: string }, now = new Date()): Promise<PublishStoreDraftsOutcome> {
  await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${input.storeId} FOR UPDATE`;
  const store: StoreRow | null = await tx.store.findUnique({ where: { id: input.storeId }, select: storeSelect });
  if (!store) return { kind: "NOT_FOUND" };
  const state = storePublicationStateFromRow(store);
  const storeBlockers = getStorePublicationBlockers(state, now);
  const entitlement = resolveStoreEntitlements({
    adminManaged: state.adminManaged, storeStatus: state.status, storeActive: state.isActive, vendorActive: state.vendorActive,
    cityActive: state.cityActive, subscriptionStatus: state.subscriptionStatus, planSlug: state.planSlug, planActive: state.planActive,
    periodStart: state.periodStart, periodEnd: state.periodEnd, complimentary: state.complimentary,
  }, now);
  const products = await publishEligibleDraftProducts(tx, {
    storeId: store.id,
    actorId: input.adminId,
    plan: storeBlockers.length ? null : entitlement.plan,
    storeBlockers,
  });
  await tx.auditLog.create({ data: publishDraftsAuditData({ adminId: input.adminId, storeId: store.id, products, plan: storeBlockers.length ? null : entitlement.plan, storeBlocked: storeBlockers.length > 0 }) });
  return { kind: "DONE", products };
}

/**
 * The store-level audit row of a draft-publish run. ADMIN-ACTIONS-FIX-1 (F10): written by BOTH draft-publish buttons on
 * /admin/stores/<id> ("Hazır qaralamaları yayımla" and "Uyğun qaralama məhsulları yoxla və yayımla"), so one action
 * name records the run; each published product keeps its own ADMIN_STORE_AUTO_PUBLISH_PRODUCT row.
 */
export function publishDraftsAuditData(input: { adminId: string; storeId: string; products: ProductPublicationResult; plan: string | null; storeBlocked: boolean; reason?: string | null }) {
  return {
    actorId: input.adminId,
    action: ADMIN_STORE_PUBLISH_DRAFTS_ACTION,
    entityType: "Store",
    entityId: input.storeId,
    metadata: {
      totalDrafts: input.products.totalDrafts,
      published: input.products.published.length,
      skipped: input.products.skipped.length,
      plan: input.plan,
      storeBlocked: input.storeBlocked,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    },
  };
}

const STORE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type PublishDraftsRouteDeps = {
  /** requireRole("ADMIN") (2FA enforced there when required); null = not an admin. */
  requireAdmin: () => Promise<{ id: string } | null>;
  /** CSRF check (also enforced by middleware for every /api route); a Response = rejected. */
  csrf: () => Response | null;
  /** allowAdminRequest with ADMIN_STORE_PUBLISH_DRAFTS_RATE_LIMIT. */
  allow: (adminId: string) => boolean;
  /** prisma.$transaction(fn, { timeout: DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS }). */
  transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T>;
  /** invalidatePublicCategoryCache. */
  onPublished: () => void;
};

/** POST /api/admin/stores/[storeId]/publish-drafts. Only existing texts in the answers. */
export async function handlePublishStoreDrafts(storeId: string, deps: PublishDraftsRouteDeps): Promise<Response> {
  const admin = await deps.requireAdmin();
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  if (!STORE_ID_PATTERN.test(storeId)) return NextResponse.json({ error: "Mağaza identifikatoru yanlışdır" }, { status: 422 });
  if (!deps.allow(admin.id)) return rateLimitedResponse(Math.ceil(ADMIN_STORE_PUBLISH_DRAFTS_RATE_LIMIT.windowMs / 1000));
  try {
    const outcome = await deps.transaction((tx) => publishStoreReadyDrafts(tx, { storeId, adminId: admin.id }));
    if (outcome.kind === "NOT_FOUND") return NextResponse.json({ error: "Mağaza tapılmadı" }, { status: 404 });
    if (outcome.products.published.length) deps.onPublished();
    return NextResponse.json({ products: outcome.products });
  } catch (error) {
    // PUBLISH-REHEARSAL-1 (P2): one log line so a timeout or database failure is visible. Store id and error name
    // only (never the message, which can contain data).
    console.error(JSON.stringify({ event: "admin_store_publish_drafts_failed", storeId, error: error instanceof Error ? error.name : typeof error }));
    return NextResponse.json({ error: "Qaralama məhsulları yoxlamaq mümkün olmadı." }, { status: 500 });
  }
}
