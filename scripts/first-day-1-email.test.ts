/**
 * FIRST-DAY-1: the store approval e-mail (D1 panel link, D2 free-sale line) through the real review transaction with a
 * fake database client. Security: fixed link from the server's base URL only, every value escaped.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { buildTransactionalEmail, SELLER_PANEL_PATH, type EmailPayload } from "../lib/email-templates";
import { decryptEmailSecret } from "../lib/email-outbox";
import { FIRST_DAY_TEXT } from "../lib/first-day-text";
import { runStoreReviewTransaction, type StoreReviewInput } from "../lib/store-review-transaction";
import { hasCurrentPaidPlan, hidesPlanWording, isAwaitingApproval, type StoreEntitlementState } from "../lib/subscription-entitlements";

process.env.SESSION_SECRET = randomBytes(48).toString("base64url");
delete process.env.EMAIL_ENCRYPTION_KEY;
const BASE = "https://shop.example";
const PLAN_LINE = "Satış üçün aktiv abunəlik də tələb olunur.";
const day = 86_400_000;

type StoreRow = Record<string, unknown>;
function storeRow(overrides: StoreRow = {}): StoreRow {
  return {
    id: "store-secret-id", name: "Aysel Zərgərlik", status: "PENDING_REVIEW", isActive: false, legalInfoApproved: false, adminManaged: false,
    city: { isActive: true }, subscription: null, complimentaryEntitlements: [],
    vendor: { sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "Aysel M", voen: "1234567891", legalAddress: null, user: { id: "u1", email: "seller@x.invalid", isActive: true } },
    ...overrides,
  };
}

/** Runs the real transaction code; returns the e-mail payloads it queued. */
async function review(row: StoreRow, input: Partial<StoreReviewInput> = {}, base: string | null = BASE) {
  const queued: { recipient: string; template: string; payload: EmailPayload }[] = [];
  const tx = {
    $queryRaw: async () => [{ id: row.id }],
    store: { findUnique: async () => row, updateMany: async () => ({ count: 1 }) },
    auditLog: { create: async () => ({ id: "audit-1" }) },
    storeComplimentaryEntitlement: { findFirst: async () => null, create: async ({ data }: { data: Record<string, unknown> }) => ({ id: "g1", grantedAt: new Date(), ...data }) },
    emailOutbox: { upsert: async ({ create }: { create: { recipient: string; template: string; payload: { encrypted: string } } }) => { queued.push({ recipient: create.recipient, template: create.template, payload: JSON.parse(decryptEmailSecret(create.payload.encrypted)) }); return { id: "e1" }; } },
    notification: { create: async () => ({}) },
    product: { findMany: async () => [], count: async () => 0 },
  };
  const before = process.env.APP_BASE_URL;
  if (base === null) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = base;
  try { await runStoreReviewTransaction(tx as never, { storeId: String(row.id), adminId: "admin", action: "approve", freeGrant: null, ...input }); }
  finally { if (before === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = before; }
  assert.equal(queued.length, 1); assert.equal(queued[0].template, "STORE_REVIEW"); assert.equal(queued[0].recipient, "seller@x.invalid");
  return queued[0].payload;
}
const mail = (payload: EmailPayload) => { const built = buildTransactionalEmail("STORE_REVIEW", payload, "BAGATI <no-reply@shop.example>", "seller@x.invalid", "m1"); return { subject: String(built.subject), text: String(built.text), html: String(built.html) }; };
const grant = { tier: "BASIC" as const, endsAt: null, reason: "Pilot mağaza" };
const paid = { status: "ACTIVE", currentPeriodStart: new Date(Date.now() - day), currentPeriodEnd: new Date(Date.now() + day), plan: { slug: "basic", isActive: true } };

test("free grant: the approved line D2 instead of the subscription line, and the panel link D1", async () => {
  const message = mail(await review(storeRow(), { freeGrant: grant }));
  assert.equal(message.subject, "Mağazanız təsdiqləndi");
  assert.equal(message.text, ["Aysel Zərgərlik admin tərəfindən təsdiqləndi.", FIRST_DAY_TEXT.openedFree, `${FIRST_DAY_TEXT.openPanel}: ${BASE}/vendor`].join("\n\n"));
  assert.ok(!message.text.includes("abunəlik"));
  assert.match(message.html, /<a href="https:\/\/shop\.example\/vendor" rel="noopener noreferrer"[^>]*>Satıcı panelini aç<\/a>/);
});

test("free grant, but the store did not open (its city is off): neither line, still the link", async () => {
  const message = mail(await review(storeRow({ city: { isActive: false } }), { freeGrant: grant }));
  assert.ok(!message.text.includes(FIRST_DAY_TEXT.openedFree) && !message.text.includes(PLAN_LINE));
  assert.ok(message.text.includes(`${BASE}/vendor`));
});

test("an older grant still counts; an ended one does not; a paid plan and no plan keep the old line", async () => {
  assert.ok(mail(await review(storeRow({ complimentaryEntitlements: [{ tier: "PRO", endsAt: new Date(Date.now() + day) }] }))).text.includes(FIRST_DAY_TEXT.openedFree));
  for (const row of [storeRow({ complimentaryEntitlements: [{ tier: "PRO", endsAt: new Date(Date.now() - day) }] }), storeRow(), storeRow({ subscription: paid })]) {
    const text = mail(await review(row)).text;
    assert.ok(text.includes(PLAN_LINE) && !text.includes(FIRST_DAY_TEXT.openedFree));
  }
});

test("rejected and suspended stores: the e-mail is unchanged, without a link", async () => {
  const rejected = mail(await review(storeRow(), { action: "reject", reason: "VÖEN səhvdir" }));
  assert.equal(rejected.text, "Aysel Zərgərlik müraciəti rədd edildi.\n\nSəbəb: VÖEN səhvdir");
  const suspended = mail(await review(storeRow({ status: "ACTIVE", isActive: true }), { action: "suspend", reason: "Yoxlama" }));
  assert.equal(suspended.text, "Aysel Zərgərlik fəaliyyəti dayandırıldı.\n\nSəbəb: Yoxlama");
});

test("a row queued before this change (no freeSale, no link) is sent exactly as before", () => {
  assert.equal(mail({ storeName: "A", status: "ACTIVE", reason: "" }).text, `A admin tərəfindən təsdiqləndi.\n\n${PLAN_LINE}`);
});

test("security: the link holds only the configured origin and the fixed path, whatever the store is called", async () => {
  const name = "\"><script>alert(1)</script>?next=//evil.example&token=1";
  const payload = await review(storeRow({ name }), { freeGrant: grant });
  assert.equal(payload.panelUrl, `${BASE}${SELLER_PANEL_PATH}`);
  assert.ok(!String(payload.panelUrl).includes("store-secret-id"));
  const { html } = mail(payload);
  assert.ok(!html.includes("<script>") && html.includes("&lt;script&gt;"));
  assert.deepEqual([...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href), [`${BASE}/vendor`]);
  // A path, query or sign-in data in the configured value never reaches the link.
  assert.equal((await review(storeRow(), { freeGrant: grant }, "https://user:pw@shop.example/x?y=1#z")).panelUrl, `${BASE}/vendor`);
});

test("security: without a valid base URL, or with a tampered row, there is no link at all", async () => {
  for (const base of [null, "","not a url", "javascript:alert(1)"]) {
    const payload = await review(storeRow(), { freeGrant: grant }, base);
    assert.equal(payload.panelUrl, "");
    assert.ok(!mail(payload).html.includes("<a "));
  }
  for (const panelUrl of ["https://shop.example/vendor?token=abc", "https://shop.example/vendor#x", "https://shop.example/login", "https://shop.example/vendor/s1", "https://u:p@shop.example/vendor", "javascript:alert(1)"]) {
    assert.ok(!mail({ storeName: "A", status: "ACTIVE", reason: "", freeSale: true, open: true, panelUrl }).html.includes("<a "), panelUrl);
  }
});

test("wording rule: hidden before approval and with a current free grant; a current paid plan always shows everything", () => {
  const state = (overrides: Partial<StoreEntitlementState>): StoreEntitlementState => ({ adminManaged: false, storeStatus: "ACTIVE", storeActive: true, vendorActive: true, cityActive: true, subscriptionStatus: null, planSlug: null, planActive: false, periodStart: null, periodEnd: null, complimentary: null, ...overrides });
  const paidState = { subscriptionStatus: "ACTIVE", planSlug: "basic", planActive: true, periodEnd: new Date(Date.now() + day) };
  for (const status of ["DRAFT", "PENDING_REVIEW", "REJECTED"]) { assert.ok(isAwaitingApproval(status)); assert.ok(hidesPlanWording(state({ storeStatus: status })), status); }
  for (const status of ["ACTIVE", "SUSPENDED"]) { assert.ok(!isAwaitingApproval(status)); assert.ok(!hidesPlanWording(state({ storeStatus: status })), `${status} without plan or grant: as today`); }
  assert.ok(hidesPlanWording(state({ complimentary: { tier: "BASIC", endsAt: null } })));
  assert.ok(hidesPlanWording(state({ storeActive: false, complimentary: { tier: "PRO", endsAt: new Date(Date.now() + day) } })), "also while the store is hidden");
  assert.ok(!hidesPlanWording(state({ complimentary: { tier: "BASIC", endsAt: new Date(Date.now() - 1) } })), "grant ended");
  assert.ok(hasCurrentPaidPlan(state(paidState)));
  for (const overrides of [{}, { storeStatus: "DRAFT" }, { complimentary: { tier: "BASIC" as const, endsAt: null } }]) assert.ok(!hidesPlanWording(state({ ...paidState, ...overrides })));
  for (const broken of [{ subscriptionStatus: "PENDING" }, { planActive: false }, { planSlug: "unknown" }, { periodEnd: new Date(Date.now() - 1) }, { periodStart: new Date(Date.now() + day) }]) assert.ok(!hasCurrentPaidPlan(state({ ...paidState, ...broken })), JSON.stringify(broken));
});
