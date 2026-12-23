/**
 * SMALL-FIXES-2 (A): no stored English status code reaches a person. The existing Azerbaijani words are used:
 * subscription e-mail (the reported "ACTIVE"), shipment e-mail, the admin store readiness card, the buyer's /support
 * badges and the admin seller-applications CSV. No new word.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { buildTransactionalEmail } from "../lib/email-templates";
import { ADMIN_STATUS_LABELS } from "../lib/admin-labels";
import { SHIPMENT_STATUSES, shipmentStatusLabel } from "../lib/shipment-tracking";
import { SELLER_APPLICATION_STATUS_LABELS } from "../lib/seller-application";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const mail = (template: "SUBSCRIPTION_STATUS" | "SHIPMENT_UPDATE", payload: Record<string, string>) => {
  const message = buildTransactionalEmail(template, payload, "from@example.test", "to@example.test", "id");
  return `${String(message.subject)}\n${String(message.text)}\n${String(message.html)}`;
};

test("(A1) subscription e-mail: every status in the seller panel's words, never the code", () => {
  for (const [code, [word]] of Object.entries(ADMIN_STATUS_LABELS.subscription)) {
    const body = mail("SUBSCRIPTION_STATUS", { storeName: "Mağaza", planName: "PRO", status: code });
    assert.ok(body.includes(`planının statusu: ${word}.`), `${code} -> ${word}`);
    assert.doesNotMatch(body, new RegExp(`\\b${code}\\b`), `${code} not shown`);
  }
  assert.equal(ADMIN_STATUS_LABELS.subscription.ACTIVE[0], "Aktiv");
  // A word (e.g. an older queued e-mail with a word) passes through unchanged.
  assert.ok(mail("SUBSCRIPTION_STATUS", { status: "Aktiv" }).includes("planının statusu: Aktiv."));
});

test("(A2) shipment e-mail: a shipment code becomes the existing word; a word passes through", () => {
  for (const code of SHIPMENT_STATUSES) {
    const body = mail("SHIPMENT_UPDATE", { orderRef: "ckabcdefgh12345678", storeName: "Mağaza", statusLabel: code });
    assert.ok(body.includes(`Göndəriş statusu: ${shipmentStatusLabel(code)}.`), code);
    assert.doesNotMatch(body, new RegExp(`\\b${code}\\b`));
  }
  assert.ok(mail("SHIPMENT_UPDATE", { statusLabel: "Yoldadır" }).includes("Göndəriş statusu: Yoldadır."));
  assert.ok(mail("SHIPMENT_UPDATE", {}).includes("Göndəriş statusu: Yenilənib."));
});

test("(A3) admin readiness card, /support badge and seller-applications CSV use the existing labels", () => {
  const readiness = read("lib/admin-store-readiness.ts");
  assert.doesNotMatch(readiness, /ACTIVE v\\u0259/);
  assert.match(readiness, /\? `Ma\\u011faza \$\{statusWord\("ACTIVE"\)\} v\\u0259 ictimai/);
  assert.match(readiness, /`M\\u00f6vcud status: \$\{statusWord\(input\.storeStatus\)\};/);
  assert.doesNotMatch(readiness, /^import /m, "no import: scripts/admin-store-readiness.test.mjs loads the file straight into Node");
  assert.match(read("app/admin/_sections/store-detail.tsx"), /\{missingSellerLegalFields,resolveStoreEntitlements,storeStatusLabel:\(status\)=>adminStatusLabel\("store",status\)\}/);
  assert.equal(ADMIN_STATUS_LABELS.store.ACTIVE[0], "Aktiv");

  const support = read("app/(customer)/support/page.tsx");
  assert.match(support, /\{adminStatusLabel\("support",ticket\.status\)\}/);
  assert.doesNotMatch(support, /:ticket\.status\}/);
  assert.deepEqual(Object.fromEntries(Object.entries(ADMIN_STATUS_LABELS.support).map(([k, [v]]) => [k, v])), { OPEN: "Açıq", IN_PROGRESS: "İcrada", RESOLVED: "Həll edilib", CLOSED: "Bağlanıb" });

  const csv = read("lib/admin-list-export.ts");
  assert.match(csv, /maskVoen\(r\.voenNormalized\), SELLER_APPLICATION_STATUS_LABELS\[r\.status\] \?\? r\.status, /);
  assert.equal(SELLER_APPLICATION_STATUS_LABELS.PENDING, "Yoxlanılır");
});
