/**
 * PLAN-RENEW-1: the admin "+1 ay" (R11). It asks once (the page), works once (the end date the page showed must still be the
 * stored one, else nothing is saved and R12 is shown), and is saved through saveManualSubscription, so the audit entry, the
 * status e-mail, the free-grant rule and the closing of an open seller request are exactly those of the manual form.
 * Only for a paid Basic / Pro plan of a store without a free grant that is not admin-managed. Run in a Serializable transaction.
 */
import { saveManualSubscription } from "@/lib/admin-manual-subscription";
import { extendOneMonth } from "@/lib/plan-renew";
import { PLAN_RENEW_TEXT } from "@/lib/plan-renew-text";
import { resolveSubscriptionPlanSlug } from "@/lib/subscription-plans";

export type ExtendResult = { status: "extended"; lastDay: number } | { status: "changed" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function extendPlanOneMonth(tx: any, input: { storeId: string; adminId: string; expectedEnd: string | null; now: Date }): Promise<ExtendResult> {
  await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${input.storeId} FOR UPDATE`;
  const store = await tx.store.findUnique({ where: { id: input.storeId }, select: { adminManaged: true, subscription: { select: { planId: true, currentPeriodStart: true, currentPeriodEnd: true, plan: { select: { slug: true, isActive: true } } } }, complimentaryEntitlements: { where: { revokedAt: null }, select: { id: true }, take: 1 } } });
  const sub = store?.subscription;
  if (!store || store.adminManaged || store.complimentaryEntitlements.length || !sub || !sub.plan.isActive || !resolveSubscriptionPlanSlug(sub.plan.slug)) return { status: "changed" };
  if ((sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null) !== input.expectedEnd) return { status: "changed" };
  const next = extendOneMonth({ periodStart: sub.currentPeriodStart, periodEnd: sub.currentPeriodEnd }, input.now);
  const saved = await saveManualSubscription(tx, { storeId: input.storeId, planId: sub.planId, status: "ACTIVE", periodStart: next.periodStart, periodEnd: next.periodEnd, reason: PLAN_RENEW_TEXT.adminExtend, adminId: input.adminId, now: input.now, closeReason: "EXTENDED" });
  if ("missingStore" in saved || "invalidPlan" in saved) return { status: "changed" };
  return { status: "extended", lastDay: next.lastDay };
}
