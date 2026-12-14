/**
 * RETURNS-CLEANUP-1: the seller-application approval e-mail has the same "Satıcı panelini aç" link as the store approval
 * e-mail. The real approval transaction runs with a fake client; the link is the server's base URL + /vendor, nothing else.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { buildTransactionalEmail, type EmailPayload } from "../lib/email-templates";
import { approveSellerApplication, type TransactionRunner } from "../lib/seller-application-service";

const BASE = "https://shop.example";
const OLD_TEXT = (name: string) => [`Salam ${name},`, "Satıcı müraciətiniz təsdiqləndi. Hesabınız artıq satıcı hesabıdır.", "Satıcı girişindən daxil olub mağaza qaralamasını yarada bilərsiniz. Mağaza ictimai satış üçün ayrıca admin yoxlamasından keçir."];

/** Runs the real approval; returns the one e-mail it queued. */
async function approve(displayName: string, base: string | null = BASE) {
  const queued: { eventKey: string; recipient: string; template: string; payload: EmailPayload }[] = [];
  const tx = {
    $queryRaw: async () => [{ id: "app-secret-id" }],
    vendorApplication: {
      findUniqueOrThrow: async () => ({
        id: "app-secret-id", status: "PENDING", displayName, phone: null, sellerType: "INDIVIDUAL_ENTREPRENEUR", legalName: "A", voen: null, voenNormalized: null, legalAddress: null,
        user: { id: "user-secret-id", email: "seller@x.invalid", role: "CUSTOMER", isActive: true, emailVerifiedAt: new Date() },
      }),
      update: async () => ({}),
    },
    user: { updateMany: async () => ({ count: 1 }) },
    vendorProfile: { findUnique: async () => null, create: async () => ({ id: "profile-secret-id" }) },
    auditLog: { create: async () => ({}) },
  };
  const before = process.env.APP_BASE_URL;
  if (base === null) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = base;
  try {
    await approveSellerApplication({ $transaction: async (run: (client: never) => Promise<unknown>) => run(tx as never) } as unknown as TransactionRunner, {
      applicationId: "app-secret-id", adminId: "admin", adminNote: "gizli qeyd", enqueue: async (_tx, email) => { queued.push(email); },
    });
  } finally { if (before === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = before; }
  assert.equal(queued.length, 1); assert.equal(queued[0].template, "SELLER_APPLICATION_APPROVED"); assert.equal(queued[0].recipient, "seller@x.invalid");
  return queued[0].payload;
}
const mail = (payload: EmailPayload) => { const built = buildTransactionalEmail("SELLER_APPLICATION_APPROVED", payload, "BAGATI <no-reply@shop.example>", "seller@x.invalid", "m1"); return { subject: String(built.subject), text: String(built.text), html: String(built.html) }; };

test("the old text stays as it was, then the link: exactly the base URL + /vendor", async () => {
  const payload = await approve("Aysel");
  assert.deepEqual(payload, { displayName: "Aysel", panelUrl: `${BASE}/vendor` }, "no id, note or token in the payload");
  const message = mail(payload);
  assert.equal(message.subject, "Satıcı müraciətiniz təsdiqləndi");
  assert.equal(message.text, [...OLD_TEXT("Aysel"), `Satıcı panelini aç: ${BASE}/vendor`].join("\n\n"));
  assert.deepEqual([...message.html.matchAll(/<a href="([^"]*)" rel="noopener noreferrer"[^>]*>([^<]*)<\/a>/g)].map(([, href, label]) => [href, label]), [[`${BASE}/vendor`, "Satıcı panelini aç"]]);
});

test("same link code as the store approval e-mail: identical link paragraph", async () => {
  const link = (html: string) => /<p[^>]*><a .*?<\/a><\/p>/.exec(html)?.[0];
  const store = String(buildTransactionalEmail("STORE_REVIEW", { storeName: "A", status: "ACTIVE", reason: "", freeSale: true, open: true, panelUrl: `${BASE}/vendor` }, "BAGATI <no-reply@shop.example>", "seller@x.invalid", "m2").html);
  assert.ok(link(store));
  assert.equal(link(mail(await approve("Aysel")).html), link(store));
});

test("wording: no plan, price, receipt, return or refund words", async () => {
  const { subject, text } = mail(await approve("Aysel"));
  assert.doesNotMatch(`${subject}\n${text}`, /abunə|paket|\bplan|basic|\bpro\b|qiymət|₼|AZN|\bçek|qəbz|fiskal|fiscal|qaytar|geri ödə/i);
});

test("security: the applicant's name is escaped and never reaches the link; path, query and sign-in data of the base are dropped", async () => {
  const payload = await approve("\"><script>alert(1)</script><a href=\"https://evil.example\">");
  assert.equal(payload.panelUrl, `${BASE}/vendor`);
  const { html } = mail(payload);
  assert.ok(!html.includes("<script>") && html.includes("&lt;script&gt;"));
  assert.deepEqual([...html.matchAll(/<a href="([^"]*)"/g)].map(([, href]) => href), [`${BASE}/vendor`]);
  assert.equal((await approve("A", "https://user:pw@shop.example/x?y=1#z")).panelUrl, `${BASE}/vendor`);
});

test("security: no valid base URL, an older queued row or a tampered row: the old text without any link", async () => {
  for (const base of [null, "", "not a url", "javascript:alert(1)"]) {
    const payload = await approve("Aysel", base);
    assert.equal(payload.panelUrl, "");
    assert.equal(mail(payload).text, OLD_TEXT("Aysel").join("\n\n"));
    assert.ok(!mail(payload).html.includes("<a "));
  }
  assert.equal(mail({ displayName: "Aysel" }).text, OLD_TEXT("Aysel").join("\n\n"));
  for (const panelUrl of [`${BASE}/vendor?token=abc`, `${BASE}/vendor#x`, `${BASE}/login`, `${BASE}/vendor/s1`, "https://u:p@shop.example/vendor", "javascript:alert(1)"]) {
    assert.ok(!mail({ displayName: "Aysel", panelUrl }).html.includes("<a "), panelUrl);
  }
});
