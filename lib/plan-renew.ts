/**
 * PLAN-RENEW-1: pure rules of the plan countdown, the "plan ended" sentence, the "+1 ay" dates and the reminder day-marks.
 * No database, no React: shared by the seller pages, the admin pages, the routes and the reminder job.
 *
 * Dates: the admin form stores a period end as 00:00 UTC of a calendar day D (selling stops then, 04:00 Baku time on D).
 * So the seller's last full day is D - 1, and that is what is shown ("Son gün"). Azerbaijan is UTC+4 all year (no DST).
 *
 * Who sees anything: only a store with a paid Basic / Pro plan. Admin-managed stores and stores with an unrevoked free grant
 * (with or without an end date) see no countdown, no banner, no buttons and get no reminder (owner, 2026-12-16).
 */
import { resolveSubscriptionPlanSlug, type EntitlementPlan } from "@/lib/subscription-plans";
import { AZ_MONTHS, PLAN_RENEW_TEXT as T } from "@/lib/plan-renew-text";

const DAY = 86_400_000;
const BAKU_OFFSET = 4 * 3_600_000;
/** The reminder day-marks: 7 days before, 1 day before, the last day. */
export const REMINDER_MARKS = [7, 1, 0] as const;
export type ReminderMark = (typeof REMINDER_MARKS)[number];
export type PlanRequestKind = "RENEW" | "PRO" | "BASIC";

export type PlanRenewInput = {
  adminManaged: boolean;
  /** Any unrevoked free grant (current or not). */
  hasFreeGrant: boolean;
  subscription: { status: string; planSlug: string | null; planActive: boolean; periodStart: Date | null; periodEnd: Date | null } | null;
};

/** Calendar day number (days since 1970-01-01) of the stored end date D. */
const storedDay = (date: Date) => Math.floor(date.getTime() / DAY);
/** Today's calendar day number in Baku. */
export const bakuToday = (now: Date) => Math.floor((now.getTime() + BAKU_OFFSET) / DAY);
/** A calendar day number as "14 yanvar 2027". */
export function dayText(day: number): string {
  const date = new Date(day * DAY);
  return `${date.getUTCDate()} ${AZ_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** The paid plan this rule is about, or null (no plan, unknown plan, admin-managed, free grant). */
function paidPlan(input: PlanRenewInput): { tier: EntitlementPlan; periodEnd: Date } | null {
  const sub = input.subscription;
  if (input.adminManaged || input.hasFreeGrant || !sub || !sub.periodEnd || !sub.planActive) return null;
  const tier = resolveSubscriptionPlanSlug(sub.planSlug);
  return tier ? { tier, periodEnd: sub.periodEnd } : null;
}

export type PlanCountdown = { tier: EntitlementPlan; lastDay: number; daysLeft: number };

/** A running paid plan (ACTIVE, started, not ended): its last day and the days left (0 = today is the last day). */
export function planCountdown(input: PlanRenewInput, now = new Date()): PlanCountdown | null {
  const plan = paidPlan(input), sub = input.subscription;
  if (!plan || sub?.status !== "ACTIVE" || plan.periodEnd <= now || (sub.periodStart && sub.periodStart > now)) return null;
  const lastDay = storedDay(plan.periodEnd) - 1;
  // Between 00:00 and 04:00 Baku on day D the plan still runs: that is still "the last day".
  return { tier: plan.tier, lastDay, daysLeft: Math.max(0, lastDay - bakuToday(now)) };
}

/**
 * R4 is true: the store is hidden BECAUSE its paid plan ended (ACTIVE or EXPIRED with the end date passed). It has no other
 * way to sell (not admin-managed, no free grant), so its store and products are not shown and no new order comes in.
 */
export function planEnded(input: PlanRenewInput, now = new Date()): { tier: EntitlementPlan } | null {
  const plan = paidPlan(input), status = input.subscription?.status;
  return plan && (status === "ACTIVE" || status === "EXPIRED") && plan.periodEnd <= now ? { tier: plan.tier } : null;
}

/** The day-mark of today, if today is one (7, 1 or 0 days left), else null. */
export function reminderMark(countdown: PlanCountdown | null): ReminderMark | null {
  return countdown && (REMINDER_MARKS as readonly number[]).includes(countdown.daysLeft) ? (countdown.daysLeft as ReminderMark) : null;
}

/** The dashboard banner (from 7 days before to the last day) and the reminder e-mail body: R5 or R6. */
export function reminderText(countdown: PlanCountdown | null): string | null {
  if (!countdown || countdown.daysLeft > 7) return null;
  return countdown.daysLeft === 0 ? T.endsToday : T.daysLeft(countdown.daysLeft);
}

/** R2 */
export function lastDayLine(countdown: PlanCountdown): string {
  return countdown.daysLeft === 0 ? T.lastDayToday : T.lastDay(dayText(countdown.lastDay), countdown.daysLeft);
}

/** The other plan the seller may ask for. */
export const otherKind = (tier: EntitlementPlan): PlanRequestKind => (tier === "BASIC" ? "PRO" : "BASIC");

/** One calendar month later, the day kept (31 Jan -> 28/29 Feb). Day numbers in, day number out. */
function addMonth(day: number): number {
  const date = new Date(day * DAY), year = date.getUTCFullYear(), month = date.getUTCMonth() + 1;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Math.floor(Date.UTC(year, month, Math.min(date.getUTCDate(), last)) / DAY);
}

/**
 * "+1 ay": a running plan is extended from its current end; an ended (or missing) one starts today (Baku) and runs one month.
 * Stored like the admin form (00:00 UTC of a calendar day). `lastDay` is what the seller will see as "Son gün".
 */
export function extendOneMonth(current: { periodStart: Date | null; periodEnd: Date | null }, now = new Date()): { periodStart: Date; periodEnd: Date; lastDay: number } {
  const running = Boolean(current.periodEnd && current.periodEnd > now);
  const startDay = running && current.periodStart ? null : bakuToday(now);
  const endDay = addMonth(running ? storedDay(current.periodEnd as Date) : bakuToday(now));
  return { periodStart: startDay === null ? (current.periodStart as Date) : new Date(startDay * DAY), periodEnd: new Date(endDay * DAY), lastDay: endDay - 1 };
}
