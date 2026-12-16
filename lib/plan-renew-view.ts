/**
 * PLAN-RENEW-1: what the seller's plan card shows (R1-R4, the buttons, the open request), read from the database with the
 * rules of lib/plan-renew.ts. Null = no card (no paid plan, admin-managed, free grant, or a plan that never started).
 * The same view decides which requests the seller may send (the route checks it again before writing).
 */
import { lastDayLine, otherKind, planCountdown, planEnded, type PlanRenewInput, type PlanRequestKind } from "@/lib/plan-renew";
import { openPlanRequest } from "@/lib/plan-requests";
import { resolveSubscriptionPlanSlug } from "@/lib/subscription-plans";

export type PlanRenewView = {
  planName: string; price: string;
  /** R2, null when the plan has ended. */
  lastDay: string | null;
  daysLeft: number | null;
  /** R4 applies. */
  ended: boolean;
  /** The waiting request, if any (the buttons then answer R8). */
  openRequest: PlanRequestKind | null;
  /** The other plan the seller may ask for (R3b), with its price. */
  other: { kind: PlanRequestKind; price: string } | null;
};

const price = (value: unknown) => Number(value).toFixed(2);

/** The store columns the rule needs. */
export const planRenewStoreSelect = { adminManaged: true, subscription: { select: { status: true, currentPeriodStart: true, currentPeriodEnd: true, plan: { select: { name: true, slug: true, isActive: true, monthlyPrice: true } } } }, complimentaryEntitlements: { where: { revokedAt: null }, select: { id: true }, take: 1 } } as const;

type StoreRow = {
  adminManaged: boolean; complimentaryEntitlements: ReadonlyArray<{ id: string }>;
  subscription: { status: string; currentPeriodStart: Date | null; currentPeriodEnd: Date | null; plan: { name: string; slug: string; isActive: boolean; monthlyPrice: unknown } } | null;
};

export const planRenewInput = (store: StoreRow): PlanRenewInput => ({
  adminManaged: store.adminManaged, hasFreeGrant: store.complimentaryEntitlements.length > 0,
  subscription: store.subscription ? { status: store.subscription.status, planSlug: store.subscription.plan.slug, planActive: store.subscription.plan.isActive, periodStart: store.subscription.currentPeriodStart, periodEnd: store.subscription.currentPeriodEnd } : null,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadPlanRenewView(db: any, storeId: string, now = new Date()): Promise<PlanRenewView | null> {
  const store: StoreRow | null = await db.store.findUnique({ where: { id: storeId }, select: planRenewStoreSelect });
  if (!store?.subscription) return null;
  const input = planRenewInput(store), countdown = planCountdown(input, now), ended = planEnded(input, now);
  const tier = countdown?.tier ?? ended?.tier;
  if (!tier) return null;
  const [open, plans] = await Promise.all([
    openPlanRequest(db, storeId),
    db.subscriptionPlan.findMany({ where: { isActive: true }, select: { slug: true, monthlyPrice: true }, orderBy: { monthlyPrice: "asc" } }) as Promise<Array<{ slug: string; monthlyPrice: unknown }>>,
  ]);
  const kind = otherKind(tier);
  const otherPlan = plans.find((plan) => resolveSubscriptionPlanSlug(plan.slug) === kind);
  return {
    planName: store.subscription.plan.name, price: price(store.subscription.plan.monthlyPrice),
    lastDay: countdown ? lastDayLine(countdown) : null, daysLeft: countdown?.daysLeft ?? null, ended: Boolean(ended),
    openRequest: open?.kind ?? null,
    other: otherPlan ? { kind, price: price(otherPlan.monthlyPrice) } : null,
  };
}

/** The requests this view allows: "Planı 1 ay uzat" always, the other plan when it exists. */
export const allowedRequests = (view: PlanRenewView): PlanRequestKind[] => ["RENEW", ...(view.other ? [view.other.kind] : [])];
