/**
 * PLAN-RENEW-1: the plan reminder e-mails (7 days before, 1 day before, the last day). Run by the e-mail worker loop
 * (lib/email-worker-runtime.ts), at most once every PLAN_REMINDER_INTERVAL_MS, inside the outbox lock: no new process.
 *
 * Sent once per day-mark per store, never repeated: every reminder has one outbox key made of the store, the plan's end date
 * and the day-mark (EmailOutbox.dedupeKey is unique, enqueueEmail is an upsert that changes nothing on a second call). A
 * renewed plan has another end date, so it gets its own three reminders. A day-mark that passed while the worker was off is
 * skipped, never sent late (only today's mark is looked at). Who gets one: lib/plan-renew.ts (paid plan only; never
 * admin-managed stores or stores with a free grant).
 */
import { enqueueEmail } from "@/lib/email-outbox";
import { planCountdown, reminderMark } from "@/lib/plan-renew";

const DAY = 86_400_000;
export const PLAN_REMINDER_INTERVAL_MS = 15 * 60_000;
/** The outbox key of one reminder (store + stored end date + day-mark). */
export const planReminderKey = (storeId: string, periodEnd: Date, mark: number) => `plan-reminder:${storeId}:${periodEnd.toISOString()}:${mark}`;

type Row = {
  currentPeriodStart: Date | null; currentPeriodEnd: Date | null; status: string; plan: { slug: string; isActive: boolean };
  store: { id: string; name: string; adminManaged: boolean; vendor: { user: { email: string; isActive: boolean } }; complimentaryEntitlements: Array<{ id: string }> };
};

/** Queues today's reminders. Returns how many day-marks were due today (already queued ones are not queued again). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function enqueuePlanReminders(db: any, now = new Date()): Promise<number> {
  // A plan whose last day is at most 7 days away ends at most 8 days and 4 hours from now.
  const rows: Row[] = await db.storeSubscription.findMany({
    where: { status: "ACTIVE", currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + 9 * DAY) } },
    select: { currentPeriodStart: true, currentPeriodEnd: true, status: true, plan: { select: { slug: true, isActive: true } }, store: { select: { id: true, name: true, adminManaged: true, vendor: { select: { user: { select: { email: true, isActive: true } } } }, complimentaryEntitlements: { where: { revokedAt: null }, select: { id: true }, take: 1 } } } },
    orderBy: { currentPeriodEnd: "asc" },
    take: 5000,
  });
  let due = 0;
  for (const row of rows) {
    if (!row.store.vendor.user.isActive || !row.currentPeriodEnd) continue;
    const countdown = planCountdown({ adminManaged: row.store.adminManaged, hasFreeGrant: row.store.complimentaryEntitlements.length > 0, subscription: { status: row.status, planSlug: row.plan.slug, planActive: row.plan.isActive, periodStart: row.currentPeriodStart, periodEnd: row.currentPeriodEnd } }, now);
    const mark = reminderMark(countdown);
    if (mark === null) continue;
    due += 1;
    await enqueueEmail(db, { eventKey: planReminderKey(row.store.id, row.currentPeriodEnd, mark), recipient: row.store.vendor.user.email, template: "PLAN_REMINDER", payload: { storeName: row.store.name, daysLeft: mark } });
  }
  return due;
}

/** The worker's hook: runs enqueuePlanReminders when the interval has passed; never throws (a failure is logged with a safe code). */
export function createPlanReminderTicker(run: (now: Date) => Promise<unknown>, logger: { error(message: string): void } = console, interval = PLAN_REMINDER_INTERVAL_MS) {
  let last = Number.NEGATIVE_INFINITY;
  return async (now = new Date()) => {
    if (now.getTime() - last < interval) return;
    last = now.getTime();
    try { await run(now); } catch { logger.error("Plan reminders failed (PLAN_REMINDER_FAILED)."); }
  };
}
