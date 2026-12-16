/**
 * PLAN-RENEW-1: the admin dashboard's plan part (R10, R10b): paid plans whose last day is at most 7 days away, and the open
 * seller requests. Each line carries what the "+1 ay" button needs (the end date the page saw). Read only.
 */
import { lastDayLine, planCountdown, planEnded } from "@/lib/plan-renew";
import { planRenewInput, planRenewStoreSelect } from "@/lib/plan-renew-view";
import { listOpenPlanRequests, openPlanRequest } from "@/lib/plan-requests";
import { PLAN_RENEW_TEXT as T } from "@/lib/plan-renew-text";

const DAY = 86_400_000;

export type AdminPlanLine = {
  storeId: string; storeName: string;
  /** R10b for a request, the store name for an ending plan. */
  text: string;
  /** R2 while the plan runs; null after it ended. */
  lastDay: string | null;
  /** The stored end date the page saw ("+1 ay" sends it back), null = none. */
  expectedEnd: string | null;
  /** A paid plan exists, so "+1 ay" can work. */
  canExtend: boolean;
  /** A request line (R13 closes it). */
  request: boolean;
};

const storeSelect = { id: true, name: true, ...planRenewStoreSelect } as const;
type Store = { id: string; name: string } & Parameters<typeof planRenewInput>[0];

function line(store: Store, now: Date, text: string, request: boolean): AdminPlanLine {
  const input = planRenewInput(store), countdown = planCountdown(input, now);
  return { storeId: store.id, storeName: store.name, text, lastDay: countdown ? lastDayLine(countdown) : null, expectedEnd: store.subscription?.currentPeriodEnd?.toISOString() ?? null, canExtend: Boolean(countdown || planEnded(input, now)), request };
}

/** One store's line for its admin page ("+1 ay", and "Sorğunu bağla" while a request waits); null = nothing to show. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadAdminStorePlanLine(db: any, storeId: string, now = new Date()): Promise<AdminPlanLine | null> {
  const [store, open]: [Store | null, Awaited<ReturnType<typeof openPlanRequest>>] = await Promise.all([db.store.findUnique({ where: { id: storeId }, select: storeSelect }), openPlanRequest(db, storeId)]);
  if (!store) return null;
  const result = line(store, now, open ? T.adminRequest[open.kind](store.name) : store.name, Boolean(open));
  return result.canExtend || result.request ? result : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadAdminPlanRenew(db: any, now = new Date()): Promise<{ ending: AdminPlanLine[]; requests: AdminPlanLine[] }> {
  const [soon, open] = await Promise.all([
    db.store.findMany({ where: { subscription: { is: { status: "ACTIVE", currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + 9 * DAY) } } } }, select: storeSelect, take: 500 }) as Promise<Store[]>,
    listOpenPlanRequests(db),
  ]);
  const ending = soon
    .filter((store) => { const countdown = planCountdown(planRenewInput(store), now); return countdown !== null && countdown.daysLeft <= 7; })
    .sort((left, right) => (left.subscription?.currentPeriodEnd?.getTime() ?? 0) - (right.subscription?.currentPeriodEnd?.getTime() ?? 0))
    .map((store) => line(store, now, store.name, false));
  const stores: Store[] = open.length ? await db.store.findMany({ where: { id: { in: open.map((item) => item.storeId) } }, select: storeSelect }) : [];
  const requests = open.flatMap((item) => { const store = stores.find((row) => row.id === item.storeId); return store ? [line(store, now, T.adminRequest[item.kind](store.name), true)] : []; });
  return { ending, requests };
}
