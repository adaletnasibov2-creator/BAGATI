/**
 * PLAN-RENEW-1: the approved texts, the countdown / "plan ended" rules, the "+1 ay" dates, one open request per store, a
 * request never changes the plan, "+1 ay" works once and writes the audit entry, and reminders are queued once per
 * day-mark per store (never for free grants or admin-managed stores). No database: an in-memory fake, installed before
 * anything is imported (dynamic imports), with an unreachable DATABASE_URL set by the runner.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { before } from "node:test";

// The fake is installed before any module that could reach lib/prisma is loaded (dynamic imports in `before`).
const guard = { fake: true };
(globalThis as { prisma?: unknown }).prisma = guard;
process.env.SESSION_SECRET = "plan-renew-1-test-secret-only-for-this-test-file-0123456789";
delete process.env.EMAIL_ENCRYPTION_KEY;

let T: typeof import("../lib/plan-renew-text").PLAN_RENEW_TEXT;
let R: typeof import("../lib/plan-renew");
let Q: typeof import("../lib/plan-requests");
let extendPlanOneMonth: typeof import("../lib/plan-extend").extendPlanOneMonth;
let P: typeof import("../lib/plan-reminders");
let V: typeof import("../lib/plan-renew-view");
let buildTransactionalEmail: typeof import("../lib/email-templates").buildTransactionalEmail;
before(async () => {
  T = (await import("../lib/plan-renew-text")).PLAN_RENEW_TEXT;
  R = await import("../lib/plan-renew");
  Q = await import("../lib/plan-requests");
  extendPlanOneMonth = (await import("../lib/plan-extend")).extendPlanOneMonth;
  P = await import("../lib/plan-reminders");
  V = await import("../lib/plan-renew-view");
  buildTransactionalEmail = (await import("../lib/email-templates")).buildTransactionalEmail;
  assert.equal((globalThis as { prisma?: unknown }).prisma, guard, "no real Prisma client was built");
});
const createPlanRequest: typeof import("../lib/plan-requests").createPlanRequest = (...args) => Q.createPlanRequest(...args);
const closePlanRequest: typeof import("../lib/plan-requests").closePlanRequest = (...args) => Q.closePlanRequest(...args);
const openPlanRequest: typeof import("../lib/plan-requests").openPlanRequest = (...args) => Q.openPlanRequest(...args);
const listOpenPlanRequests: typeof import("../lib/plan-requests").listOpenPlanRequests = (...args) => Q.listOpenPlanRequests(...args);
const enqueuePlanReminders: typeof import("../lib/plan-reminders").enqueuePlanReminders = (...args) => P.enqueuePlanReminders(...args);
// The outbox stores the hash of the key (lib/email-outbox-core.ts stableEmailDedupeKey).
const planReminderKey = (storeId: string, periodEnd: Date, mark: number) => createHash("sha256").update(`BAGATI_EMAIL:${P.planReminderKey(storeId, periodEnd, mark)}`).digest("hex");
const createPlanReminderTicker: typeof import("../lib/plan-reminders").createPlanReminderTicker = (...args) => P.createPlanReminderTicker(...args);
const loadPlanRenewView: typeof import("../lib/plan-renew-view").loadPlanRenewView = (...args) => V.loadPlanRenewView(...args);
const allowedRequests: typeof import("../lib/plan-renew-view").allowedRequests = (...args) => V.allowedRequests(...args);
const PLAN_REQUEST_ACTION = "SELLER_PLAN_REQUEST";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const END = day("2027-01-15");
const NOW = new Date("2026-12-16T10:00:00.000Z"); // 14:00 in Baku
const paid = (over: Partial<{ status: string; planSlug: string; periodEnd: Date | null; periodStart: Date | null }> = {}) => ({ adminManaged: false, hasFreeGrant: false, subscription: { status: "ACTIVE", planSlug: "basic", planActive: true, periodStart: day("2026-12-15"), periodEnd: END, ...over } });

test("texts: R1-R13 exactly as approved on 2026-12-16", () => {
  assert.deepEqual([
    T.plan("Basic", "20.00"), T.lastDay("14 yanvar 2027", 29), T.lastDayToday, T.renew, T.toPro("50.00"), T.toBasic("20.00"), T.ended,
    T.daysLeft(7), T.endsToday, T.requestSent, T.requestOpen, T.emailSubject, T.adminEnding, T.adminRequests,
    T.adminRequest.RENEW("Gül Evi"), T.adminRequest.PRO("Gül Evi"), T.adminRequest.BASIC("Gül Evi"), T.adminExtend, T.adminExtendConfirm("Gül Evi", "14 fevral 2027"), T.adminChanged, T.adminClose,
  ], [
    "Planınız: Basic · 20.00 ₼ / ay", "Son gün: 14 yanvar 2027 (29 gün qalıb)", "Son gün: bu gün", "Planı 1 ay uzat", "Pro-ya keçmək istəyirəm · 50.00 ₼", "Basic-ə keçmək istəyirəm · 20.00 ₼",
    "Planınızın müddəti bitib. Mağazanız və məhsullarınız saytda görünmür, yeni sifariş gəlmir. Məlumatlarınız silinmir.",
    "Planınızın bitməsinə 7 gün qalıb. Uzatmaq üçün Abunəliyim bölməsinə keçin.", "Planınız bu gün bitir. Uzatmaq üçün Abunəliyim bölməsinə keçin.",
    "Sorğunuz göndərildi. Ödəniş üçün sizinlə əlaqə saxlayacağıq.", "Sorğunuz artıq göndərilib. Cavab gözləyin.", "Planınızın müddəti bitir",
    "Planı 7 gün ərzində bitən mağazalar", "Plan sorğuları", "Gül Evi: 1 ay uzatmaq istəyir", "Gül Evi: Pro-ya keçmək istəyir", "Gül Evi: Basic-ə keçmək istəyir",
    "+1 ay", "Gül Evi üçün plan 14 fevral 2027-dək uzadılsın?", "Plan artıq dəyişib. Səhifəni yeniləyin.", "Sorğunu bağla",
  ]);
});

test("countdown: the last day is the day before the stored end; Baku days; still running until 04:00 Baku on the end date", () => {
  const countdown = R.planCountdown(paid(), NOW)!;
  assert.equal(R.lastDayLine(countdown), "Son gün: 14 yanvar 2027 (29 gün qalıb)");
  const lastEvening = R.planCountdown(paid(), new Date("2027-01-14T19:59:00.000Z"))!; // 23:59 Baku on the 14th
  assert.equal(lastEvening.daysLeft, 0);
  assert.equal(R.lastDayLine(lastEvening), "Son gün: bu gün");
  assert.equal(R.planCountdown(paid(), new Date("2027-01-14T23:00:00.000Z"))?.daysLeft, 0, "03:00 Baku on the 15th: still running");
  assert.equal(R.planCountdown(paid(), END), null, "04:00 Baku on the 15th: ended");
  assert.deepEqual(R.planEnded(paid(), END), { tier: "BASIC" });
});

test("rule 1: free grants (with or without end date) and admin-managed stores get no countdown, no banner, no ended sentence", () => {
  for (const input of [{ ...paid(), hasFreeGrant: true }, { ...paid(), adminManaged: true }]) {
    for (const now of [NOW, new Date("2027-01-10T10:00:00.000Z"), new Date("2027-02-01T10:00:00.000Z")]) {
      assert.equal(R.planCountdown(input, now), null);
      assert.equal(R.planEnded(input, now), null);
      assert.equal(R.reminderText(R.planCountdown(input, now)), null);
    }
  }
  assert.equal(R.planCountdown({ adminManaged: false, hasFreeGrant: true, subscription: null }, NOW), null);
});

test("R4 only when the paid plan really ended (ACTIVE or EXPIRED past its end); never for cancelled, pending or unknown plans", () => {
  const after = new Date("2027-01-20T10:00:00.000Z");
  assert.ok(R.planEnded(paid(), after));
  assert.ok(R.planEnded(paid({ status: "EXPIRED" }), after));
  for (const status of ["CANCELLED", "PENDING", "SUSPENDED", "PAST_DUE"]) assert.equal(R.planEnded(paid({ status }), after), null, status);
  assert.equal(R.planEnded(paid({ planSlug: "gold" }), after), null);
  assert.equal(R.planEnded(paid(), NOW), null, "still running");
});

test("reminder marks: only 7, 1 and 0 days left; the banner from 7 days to the last day", () => {
  const at = (iso: string) => R.planCountdown(paid(), new Date(iso));
  assert.equal(R.reminderMark(at("2027-01-07T08:00:00.000Z")), 7);
  assert.equal(R.reminderMark(at("2027-01-13T08:00:00.000Z")), 1);
  assert.equal(R.reminderMark(at("2027-01-14T08:00:00.000Z")), 0);
  for (const iso of ["2027-01-06T08:00:00.000Z", "2027-01-10T08:00:00.000Z", "2027-01-12T08:00:00.000Z"]) assert.equal(R.reminderMark(at(iso)), null, iso);
  assert.equal(R.reminderText(at("2027-01-06T08:00:00.000Z")), null, "8 days: no banner");
  assert.equal(R.reminderText(at("2027-01-10T08:00:00.000Z")), "Planınızın bitməsinə 4 gün qalıb. Uzatmaq üçün Abunəliyim bölməsinə keçin.");
  assert.equal(R.reminderText(at("2027-01-14T08:00:00.000Z")), T.endsToday);
});

test("+1 ay dates: a running plan from its end, an ended one from today (Baku); month ends kept", () => {
  const running = R.extendOneMonth({ periodStart: day("2026-12-15"), periodEnd: END }, NOW);
  assert.deepEqual([running.periodStart.toISOString(), running.periodEnd.toISOString(), R.dayText(running.lastDay)], ["2026-12-15T00:00:00.000Z", "2027-02-15T00:00:00.000Z", "14 fevral 2027"]);
  assert.equal(R.extendOneMonth({ periodStart: day("2027-01-01"), periodEnd: day("2027-01-31") }, NOW).periodEnd.toISOString(), "2027-02-28T00:00:00.000Z");
  const ended = R.extendOneMonth({ periodStart: day("2026-11-01"), periodEnd: day("2026-12-01") }, new Date("2026-12-16T21:30:00.000Z")); // 01:30 Baku on the 17th
  assert.deepEqual([ended.periodStart.toISOString(), ended.periodEnd.toISOString()], ["2026-12-17T00:00:00.000Z", "2027-01-17T00:00:00.000Z"]);
});

// ---- An in-memory database for the request, "+1 ay" and reminder rules ------------------------------------------------

type Sub = { id: string; storeId: string; planId: string; status: string; startedAt: Date | null; currentPeriodStart: Date | null; currentPeriodEnd: Date | null; accessSource?: string };
function world() {
  const plans = [{ id: "plan-basic", name: "Basic", slug: "basic", isActive: true, monthlyPrice: 20 }, { id: "plan-pro", name: "Pro", slug: "pro", isActive: true, monthlyPrice: 50 }];
  const stores = new Map<string, { id: string; name: string; adminManaged: boolean; grant: boolean; email: string }>();
  const subs = new Map<string, Sub>();
  const audits: Array<{ id: string; actorId: string | null; action: string; entityType: string; entityId: string | null; metadata: unknown; createdAt: Date }> = [];
  const outbox = new Map<string, { template: string; recipient: string }>();
  let clock = 0;
  const tick = () => new Date(Date.UTC(2026, 11, 16, 8) + (clock += 1000));
  const matches = (row: (typeof audits)[number], where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => {
    const own = (row as Record<string, unknown>)[key];
    if (value && typeof value === "object" && "in" in value) return (value as { in: unknown[] }).in.includes(own);
    if (value && typeof value === "object" && "gte" in value) return (own as Date) >= (value as { gte: Date }).gte;
    return own === value;
  });
  const sorted = () => [...audits].sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
  const withPlan = (sub: Sub) => ({ ...sub, plan: plans.find((plan) => plan.id === sub.planId)! });
  const storeRow = (id: string) => { const store = stores.get(id); if (!store) return null; const sub = subs.get(id); return { id, name: store.name, adminManaged: store.adminManaged, vendor: { user: { email: store.email, isActive: true } }, subscription: sub ? withPlan(sub) : null, complimentaryEntitlements: store.grant ? [{ id: "grant" }] : [] }; };
  const db = {
    $queryRaw: async () => [],
    auditLog: {
      create: async ({ data }: { data: Omit<(typeof audits)[number], "id" | "createdAt"> }) => { const row = { id: `audit-${audits.length + 1}`, ...data, createdAt: tick() }; audits.push(row); return row; },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => sorted().find((row) => matches(row, where)) ?? null,
      findMany: async ({ where, take }: { where: Record<string, unknown>; take?: number }) => sorted().filter((row) => matches(row, where)).slice(0, take ?? 1000),
    },
    store: {
      findUnique: async ({ where }: { where: { id: string } }) => storeRow(where.id),
      findMany: async ({ where }: { where: { id?: { in: string[] } } }) => [...stores.keys()].filter((id) => !where.id || where.id.in.includes(id)).map(storeRow),
    },
    storeSubscription: {
      findUnique: async ({ where }: { where: { storeId: string } }) => { const sub = subs.get(where.storeId); return sub ? withPlan(sub) : null; },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Sub> }) => { const sub = [...subs.values()].find((row) => row.id === where.id)!; Object.assign(sub, data); return { ...withPlan(sub), grantedByAdmin: null }; },
      findMany: async ({ where }: { where: { status: string; currentPeriodEnd: { gt: Date; lte: Date } } }) => [...subs.values()]
        .filter((sub) => sub.status === where.status && sub.currentPeriodEnd! > where.currentPeriodEnd.gt && sub.currentPeriodEnd! <= where.currentPeriodEnd.lte)
        .map((sub) => { const store = storeRow(sub.storeId)!; return { ...withPlan(sub), store }; }),
    },
    subscriptionPlan: {
      findFirst: async ({ where }: { where: { id: string } }) => plans.find((plan) => plan.id === where.id) ?? null,
      findMany: async () => plans,
    },
    storeComplimentaryEntitlement: { findFirst: async () => null, updateMany: async () => ({ count: 0 }) },
    emailOutbox: { upsert: async ({ where, create }: { where: { dedupeKey: string }; create: { template: string; recipient: string } }) => { if (!outbox.has(where.dedupeKey)) outbox.set(where.dedupeKey, create); return { id: where.dedupeKey }; } },
  };
  const addStore = (id: string, over: Partial<{ adminManaged: boolean; grant: boolean; planId: string; end: Date; status: string }> = {}) => {
    stores.set(id, { id, name: `Mağaza ${id}`, adminManaged: over.adminManaged ?? false, grant: over.grant ?? false, email: `${id}@test.invalid` });
    subs.set(id, { id: `sub-${id}`, storeId: id, planId: over.planId ?? "plan-basic", status: over.status ?? "ACTIVE", startedAt: day("2026-12-15"), currentPeriodStart: day("2026-12-15"), currentPeriodEnd: over.end ?? END });
  };
  return { db, addStore, subs, audits, outbox };
}

test("rule 2: one open request per store; a second tap writes nothing; after closing a new one can be sent", async () => {
  const { db, addStore, audits } = world();
  addStore("s1");
  assert.equal(await createPlanRequest(db, { storeId: "s1", userId: "u1", kind: "RENEW" }), "sent");
  assert.equal(await createPlanRequest(db, { storeId: "s1", userId: "u1", kind: "PRO" }), "open");
  assert.equal(audits.filter((row) => row.action === PLAN_REQUEST_ACTION).length, 1);
  assert.equal((await openPlanRequest(db, "s1"))?.kind, "RENEW");
  assert.equal(await closePlanRequest(db, { storeId: "s1", adminId: "admin", reason: "CLOSED" }), true);
  assert.equal(await openPlanRequest(db, "s1"), null);
  assert.equal(await closePlanRequest(db, { storeId: "s1", adminId: "admin", reason: "CLOSED" }), false, "closing twice writes nothing");
  assert.equal(await createPlanRequest(db, { storeId: "s1", userId: "u1", kind: "PRO" }), "sent");
  assert.deepEqual((await listOpenPlanRequests(db)).map((item) => [item.storeId, item.kind]), [["s1", "PRO"]]);
});

test("rule 3: a plan-change request never changes the plan", async () => {
  const { db, addStore, subs } = world();
  addStore("s1");
  const before = JSON.stringify(subs.get("s1"));
  await createPlanRequest(db, { storeId: "s1", userId: "u1", kind: "PRO" });
  assert.equal(JSON.stringify(subs.get("s1")), before);
  assert.match(read("lib/plan-requests.ts"), /^(?![\s\S]*storeSubscription)/, "the request code never touches a subscription");
});

test("the seller may ask only what the view offers: renew always, the other plan when it exists; nothing for a free grant", async () => {
  const { db, addStore } = world();
  addStore("basic"); addStore("pro", { planId: "plan-pro" }); addStore("free", { grant: true }); addStore("managed", { adminManaged: true });
  const view = await loadPlanRenewView(db, "basic", NOW);
  assert.deepEqual(view && [view.planName, view.price, view.lastDay, view.ended, view.other], ["Basic", "20.00", "Son gün: 14 yanvar 2027 (29 gün qalıb)", false, { kind: "PRO", price: "50.00" }]);
  assert.deepEqual(allowedRequests(view!), ["RENEW", "PRO"]);
  assert.deepEqual(allowedRequests((await loadPlanRenewView(db, "pro", NOW))!), ["RENEW", "BASIC"]);
  assert.equal(await loadPlanRenewView(db, "free", NOW), null);
  assert.equal(await loadPlanRenewView(db, "managed", NOW), null);
  const ended = await loadPlanRenewView(db, "basic", new Date("2027-02-01T10:00:00.000Z"));
  assert.deepEqual(ended && [ended.ended, ended.lastDay], [true, null]);
});

test("rule 4: \"+1 ay\" works once, writes the manual-subscription audit entry and closes the open request", async () => {
  const { db, addStore, subs, audits } = world();
  addStore("s1");
  await createPlanRequest(db, { storeId: "s1", userId: "u1", kind: "RENEW" });
  const seen = END.toISOString();
  const first = await extendPlanOneMonth(db, { storeId: "s1", adminId: "admin", expectedEnd: seen, now: NOW });
  assert.deepEqual(first, { status: "extended", lastDay: Math.floor(day("2027-02-14").getTime() / 86_400_000) });
  assert.equal(subs.get("s1")!.currentPeriodEnd!.toISOString(), "2027-02-15T00:00:00.000Z");
  const second = await extendPlanOneMonth(db, { storeId: "s1", adminId: "admin", expectedEnd: seen, now: NOW });
  assert.deepEqual(second, { status: "changed" }, "the same click again (or another tab) saves nothing");
  assert.equal(subs.get("s1")!.currentPeriodEnd!.toISOString(), "2027-02-15T00:00:00.000Z");
  const manual = audits.filter((row) => row.action === "ADMIN_SUBSCRIPTION_MANUAL_UPDATE");
  assert.equal(manual.length, 1);
  assert.equal((manual[0].metadata as { reason: string }).reason, "+1 ay");
  assert.equal(await openPlanRequest(db, "s1"), null, "the request is closed");
  assert.equal((audits.find((row) => row.action === "SELLER_PLAN_REQUEST_CLOSED")?.metadata as { reason: string }).reason, "EXTENDED");
});

test("rule 4: \"+1 ay\" saves nothing for a free-grant or admin-managed store", async () => {
  const { db, addStore, subs, audits } = world();
  addStore("free", { grant: true }); addStore("managed", { adminManaged: true });
  for (const id of ["free", "managed"]) assert.deepEqual(await extendPlanOneMonth(db, { storeId: id, adminId: "admin", expectedEnd: END.toISOString(), now: NOW }), { status: "changed" });
  assert.equal(audits.length, 0);
  assert.equal(subs.get("free")!.currentPeriodEnd!.toISOString(), END.toISOString());
});

test("rule 5: reminders once per day-mark per store, never repeated; none for free grants or admin-managed stores", async () => {
  const { db, addStore, outbox } = world();
  addStore("paid"); addStore("free", { grant: true }); addStore("managed", { adminManaged: true }); addStore("later", { end: day("2027-03-01") });
  const sevenDays = new Date("2027-01-07T05:00:00.000Z");
  assert.equal(await enqueuePlanReminders(db, sevenDays), 1);
  assert.equal(await enqueuePlanReminders(db, new Date("2027-01-07T18:00:00.000Z")), 1, "due again the same day");
  assert.deepEqual([...outbox.keys()], [planReminderKey("paid", END, 7)], "but queued once");
  assert.equal(await enqueuePlanReminders(db, new Date("2027-01-10T05:00:00.000Z")), 0, "no mark at 4 days");
  await enqueuePlanReminders(db, new Date("2027-01-13T05:00:00.000Z"));
  await enqueuePlanReminders(db, new Date("2027-01-14T05:00:00.000Z"));
  await enqueuePlanReminders(db, new Date("2027-01-14T06:00:00.000Z"));
  assert.deepEqual([...outbox.keys()], [7, 1, 0].map((mark) => planReminderKey("paid", END, mark)));
  assert.ok([...outbox.values()].every((row) => row.template === "PLAN_REMINDER" && row.recipient === "paid@test.invalid"));
});

test("the reminder ticker runs at most once per interval and never throws", async () => {
  let runs = 0;
  const errors: string[] = [];
  const tick = createPlanReminderTicker(async () => { runs += 1; if (runs === 2) throw new Error("db down"); }, { error: (message) => errors.push(message) }, 1000);
  await tick(new Date(0)); await tick(new Date(500)); await tick(new Date(1000)); await tick(new Date(1500));
  assert.equal(runs, 2);
  assert.deepEqual(errors, ["Plan reminders failed (PLAN_REMINDER_FAILED)."]);
});

test("reminder e-mail: subject R9, the store name, then R5 or R6", () => {
  const html = (daysLeft: number): [string, string] => { const mail = buildTransactionalEmail("PLAN_REMINDER", { storeName: "Gül Evi", daysLeft }, "from@test.invalid", "to@test.invalid", "<id@test>"); return [String(mail.subject), String(mail.text)]; };
  const [subject, body] = html(7);
  assert.equal(subject, "Planınızın müddəti bitir");
  assert.ok(body.includes("Gül Evi") && body.includes(T.daysLeft(7)), body);
  assert.ok(html(1)[1].includes(T.daysLeft(1)));
  assert.ok(html(0)[1].includes(T.endsToday));
});

test("wiring: the worker queues reminders in its own loop; the seller route only writes requests; the admin route works once", () => {
  assert.match(read("lib/email-worker-runtime.ts"), /runBatch: async \(\) => \{ await planReminders\(\); return processEmailOutboxBatch\(\); \}/);
  const seller = read("app/api/vendor/[storeId]/[section]/route.ts");
  const branch = seller.slice(seller.indexOf('"request" in body'), seller.indexOf('if(section==="subscription"){\n   const s='));
  assert.match(branch, /\$transaction\(\(tx:Prisma\.TransactionClient\)=>createPlanRequest\(tx,\{storeId,userId:access\.user\.id,kind:r\.data\.request\}\)\)/);
  assert.match(branch, /allowedRequests\(view\)\.includes\(r\.data\.request\)/);
  assert.doesNotMatch(branch, /storeSubscription/);
  const admin = read("app/api/admin/stores/[storeId]/plan-renew/route.ts");
  assert.match(admin, /requireRole\("ADMIN"\)/);
  assert.match(admin, /isolationLevel: "Serializable"/);
  assert.match(read("lib/admin-manual-subscription.ts"), /await closePlanRequest\(tx, \{ storeId: store\.id/);
});
