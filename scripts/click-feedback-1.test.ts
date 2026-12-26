/**
 * CLICK-FEEDBACK-1: after a successful save the success line appears and the button unlocks only when the fresh server
 * data is on the screen. Helper: lib/fresh-page-gate.ts (rules, tested here) + components/use-fresh-page.ts (React part).
 * The second half pins the source of every component that uses it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createFreshPageGate, FRESH_PAGE_WAIT_MS } from "../lib/fresh-page-gate";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
/** Lets every already resolved promise run its callbacks. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** What every component does: request -> (good answer) wait -> success and unlock; (error) message and unlock at once. */
async function save(answer: { ok: boolean }, wait: () => Promise<void>, log: string[]) {
  log.push("busy");
  try {
    if (!answer.ok) throw new Error("refused");
    await wait();
    log.push("success");
  } catch {
    log.push("error");
  } finally {
    log.push("unlocked");
  }
}

test("gate: success and the unlock wait for the fresh page", async () => {
  const gate = createFreshPageGate(), log: string[] = [];
  let ticket = 0;
  const running = save({ ok: true }, () => { const next = gate.open(); ticket = next.ticket; return next.done; }, log);
  await settle();
  assert.deepEqual(log, ["busy"], "still busy, no message yet");
  gate.arrived(ticket - 1);
  await settle();
  assert.deepEqual(log, ["busy"], "an older page does not answer");
  gate.arrived(ticket);
  await running;
  assert.deepEqual(log, ["busy", "success", "unlocked"]);
  gate.arrived(ticket);
  gate.close();
  await settle();
  assert.deepEqual(log, ["busy", "success", "unlocked"], "never twice");
});

test("gate: a lost refresh never blocks: after 8 seconds the message shows and the button unlocks", async (t) => {
  assert.equal(FRESH_PAGE_WAIT_MS, 8_000);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gate = createFreshPageGate(), log: string[] = [];
  const running = save({ ok: true }, () => gate.open().done, log);
  t.mock.timers.tick(7_999);
  await settle();
  assert.deepEqual(log, ["busy"]);
  t.mock.timers.tick(1);
  await running;
  assert.deepEqual(log, ["busy", "success", "unlocked"]);
});

test("gate: an error never waits and never opens a ticket", async () => {
  const log: string[] = [];
  let opened = 0;
  await save({ ok: false }, () => { opened += 1; return createFreshPageGate().open().done; }, log);
  assert.deepEqual([log, opened], [["busy", "error", "unlocked"], 0]);
});

test("gate: a component removed by the fresh page is answered; a newer page answers older tickets, not the other way round", async () => {
  const gate = createFreshPageGate(), done: string[] = [];
  const first = gate.open(), second = gate.open(), third = gate.open();
  void first.done.then(() => done.push("first"));
  void second.done.then(() => done.push("second"));
  void third.done.then(() => done.push("third"));
  gate.arrived(second.ticket);
  await settle();
  assert.deepEqual(done, ["first", "second"]);
  gate.close();
  await settle();
  assert.deepEqual(done, ["first", "second", "third"]);
  // React runs effects twice in development (mount, unmount, mount): the gate still works after close().
  const again = gate.open();
  let arrived = false;
  void again.done.then(() => { arrived = true; });
  await settle();
  assert.equal(arrived, false);
  gate.arrived(again.ticket);
  await again.done;
});

test("hook: refresh and ticket in one React transition; answered after the paint and on unmount", () => {
  const hook = read("components/use-fresh-page.ts");
  assert.match(hook, /startTransition\(\(\) => \{\n\s+if \(change\) change\(\); else router\.refresh\(\);\n\s+setShown\(\(current\) => Math\.max\(current, ticket\)\);\n\s+\}\);\n\s+return done;/);
  assert.match(hook, /useEffect\(\(\) => \{ gate\.arrived\(shown\); \}, \[gate, shown\]\);/);
  assert.match(hook, /useEffect\(\(\) => \(\) => gate\.close\(\), \[gate\]\);/);
});

// ---- the components ------------------------------------------------------------------------------------------------
/** File -> every place where that component shows success (or closes the form because it worked). */
const SUCCESS: Record<string, string[]> = {
  // Admin
  "admin-category-manager": ['setFeedback(result.ok ? { tone: "success"', "if (result.ok) setEditor(null);", "setSwitching((current) => (current === category.id"],
  "admin-category-product-move": ['setFeedback({ tone: "success"'],
  "admin-city-status-button": ["setSuccess(result.message"],
  "admin-complimentary-manager": ["setMessage(result.message"],
  "admin-content-page-editor": ['setResult({ tone: "success"'],
  "admin-mutation-form": ["setSuccess(result.message"],
  "admin-payment-actions": ['setResult(typeof body.label === "string"'],
  "admin-plan-renew-panel": [],
  "admin-report-decision": [],
  "admin-seller-api": ['setReason("");'],
  "admin-seller-application-review": ["setMessage(result.message"],
  "admin-sessions-list": ["setMessage(data.message"],
  "admin-setting-field": ["setMessage(result.message"],
  "admin-shipment-status-control": ['setResult({ tone: "success"'],
  "admin-staff-manager": ["setResult({ ok, text:"],
  "admin-store-activation-action": ["setMessage(result.message", "setProductResult(result.products"],
  "admin-store-archive-action": ["setMessage(result.message"],
  "admin-store-branding": ['setResult({ tone: "success", text: data.message'], // the other one is the picture upload (nothing saved yet)
  "admin-store-epoint-id": ['setResult({ tone: "success"'],
  "admin-store-publish-drafts": ["setResult(body.products"],
  "admin-store-review-actions": ["setMessage(result.message", "setProductResult(result.products"],
  "admin-subscription-manager": ["setMessage(result.message"],
  "admin-two-factor-settings": ["setMessage(data.message", "setEnrolling(false)"],
  "admin-user-devices-actions": ["setResult(response.ok ? { ok: true"],
  "admin-user-status-button": ["setSuccess(result.message"],
  "admin-voen-bulk": ['setResult({ tone: "success"'],
  "admin-voen-panel": ['setResult({ tone: "success"'],
  "security-incident-actions": ["say(result.ok ? { ok: true", "setDone({ ok, failed })"],
  "product-actions": ["else if (onOutcome) onOutcome(value)", "setOutcome(value);\n    setAll(false)"],
  // Seller
  "seller-devices": ["setResult(response.ok ? { ok: true"],
  "vendor-api-keys": [],
  "vendor-cancellation-request": ["setMessage({ ok: true"],
  "vendor-inquiry-actions": [],
  "vendor-order-actions": ['setMessage(result.warning || "Çatdırılma', 'setMessage(result.warning || "Məlumat'],
  "vendor-product-editor": ['setMessage("Məhsul məlumatları yadda saxlanıldı.")'],
  "vendor-store-create-form": [],
  "vendor-store-profile-editor": [],
  "vendor-subscription-panel": ["setMessage(result.message"],
  // Customer account
  "order-cancel-actions": ["setMessage({ ok: true"],
  "order-item-review": ["setSent({ rating"],
  "order-receipt-button": ["setConfirmed(data.confirmedAt"],
};
const REQUEST = /await (?:fetch|send|request|patchIncident|patch|post|postAction|action)\w*\(/g;
const WAIT = /freshPage\(/g;
const lastBefore = (text: string, pattern: RegExp, at: number) => { let last = -1; for (const match of text.matchAll(pattern)) if (match.index < at) last = match.index; return last; };

test("no listed component shows success before the fresh page is there", () => {
  for (const [name, markers] of Object.entries(SUCCESS)) {
    const text = read(`components/${name}.tsx`);
    assert.match(text, /import \{ useFreshPage \} from "@\/components\/use-fresh-page";/, name);
    assert.match(text, /await freshPage\(/, name);
    for (const marker of markers) {
      const places: number[] = [];
      for (let at = text.indexOf(marker); at >= 0; at = text.indexOf(marker, at + 1)) places.push(at);
      assert.ok(places.length, `${name}: "${marker}" exists`);
      for (const at of places) {
        const wait = lastBefore(text, WAIT, at);
        assert.ok(wait >= 0 && wait > lastBefore(text, REQUEST, at), `${name}: "${marker}" comes after the wait`);
      }
    }
  }
});

test("no listed component unlocks its button between a good answer and the wait", () => {
  for (const name of Object.keys(SUCCESS)) {
    const text = read(`components/${name}.tsx`);
    for (const wait of text.matchAll(/await freshPage\(/g)) {
      const from = Math.max(lastBefore(text, REQUEST, wait.index), 0);
      // Lines that leave the function are the error answers: they unlock at once, on purpose.
      const between = text.slice(from, wait.index).split("\n").filter((line) => !/\breturn\b/.test(line)).join("\n");
      assert.doesNotMatch(between.slice(-900), /setBusy\((?:false|"")\)/, name);
    }
  }
});

test("special cases: one-time secrets at once, the profile's own order, leaving the page, the reviewed application", () => {
  const staff = read("components/admin-staff-manager.tsx");
  assert.match(staff, /if \(ok && data\.link\) setLink\(data\.link\);\n\s+if \(ok\) await freshPage\(\);/);
  assert.match(staff, /setLink\(data\.link\); setCreating\(false\);\n\s+await freshPage\(\);\n\s+setBusy\(false\);/);
  const keys = read("components/vendor-api-keys.tsx");
  assert.ok(keys.indexOf("setCreated({ key: body.key })") < keys.indexOf("await freshPage()"), "the key is shown at once: it is never shown again");
  const profile = read("components/vendor-store-profile-editor.tsx");
  assert.match(profile, /await beforeSuccess\?\.\(\);setMessage\(success\);return data;/);
  assert.match(profile, /await cleanupReplacedAsset\(store\.bannerUrl,bannerUrl\);await freshPage\(\)\}\)/);
  assert.match(read("components/vendor-store-create-form.tsx"), /await freshPage\(\(\) => \{\n\s+router\.replace\(`\/vendor\/\$\{result\.store\.id\}\/profile`\);\n\s+router\.refresh\(\);\n\s+\}\);/);
  // The fresh page no longer has the form / the request, the success line must survive that.
  assert.match(read("app/admin/seller-applications/[id]/page.tsx"), /\{mayChange && <AdminSellerApplicationReview applicationId=\{application\.id\} open=\{application\.status === "PENDING"\}/);
  assert.match(read("components/admin-seller-application-review.tsx"), /if \(!open\) return message \?/);
  assert.match(read("components/vendor-cancellation-request.tsx"), /if \(!request && !refundPending\) return line;/);
});

test("every other direct router.refresh() is on this list, with its reason", () => {
  const direct = readdirSync(join(root, "components"), { recursive: true }).map(String).filter((path) => path.endsWith(".tsx"))
    .map((path) => path.replace(/\\/g, "/").replace(/\.tsx$/, "")).filter((name) => read(`components/${name}.tsx`).includes("router.refresh()")).sort();
  assert.deepEqual(direct, [
    "admin-category-product-move", // only after 409 (an error: shown at once)
    "admin-order-delete", // the order is gone; the page leaves by itself
    "admin-setting-field", // only the "refresh the page" button after a conflict
    "checkout-form", // payment: not touched
    "epoint-return-check", // payment: not touched
    "error-recovery", // no save
    "order-item-review", // only ALREADY_REVIEWED (an error)
    "product-actions", // only refusals
    "product-variant-purchase", // buy flow: not touched
    "security-refresh", // already waits (useTransition)
    "seller-terms-card", // the card closes at once
    "store-order-pay-button", // payment: not touched
    "vendor-apply-form", // stays busy until the page changes
    "vendor-apply-withdraw", // stays busy until the page changes
    "vendor-notifications-panel", // changes its own list at once
    "vendor-product-create-form", // opens the new product's page
    "vendor-store-create-form", // inside the helper
  ].sort());
});
