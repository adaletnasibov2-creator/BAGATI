/**
 * ADMIN-TODAY-1 (owner task 2026-12-05; the older scripts/admin-today-1.test.ts belongs to ADMIN-3-TODAY-1):
 *  (A) two more rows in the dashboard queue "Diqqət tələb edir" + the empty text T3;
 *  (B) the admin status form shows the refusal reasons the server already sends;
 *  (C) the free-sale grant box starts ON only for a store waiting for its first approval without a grant.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { attentionItems, type AttentionCounts } from "../lib/admin-power-1";
import {
  ADMIN_TODAY_1_TEXT, countDraftProducts, countStoresWithoutEpointId, DRAFT_PRODUCTS_HREF, STORES_WITHOUT_EPOINT_ID_HREF,
} from "../lib/admin-today-queue";
import { answerReasons } from "../lib/admin-mutation-reasons";
import { AdminAttentionQueue } from "../components/admin-attention-queue";

// tsx compiles the components' JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;
const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const BASE = "87cadc6";
// Pinned to this task's own commit (57bf367), so later tasks that change these paths do not break the pin.
const TASK = "57bf367";
const changedSinceBase = (...paths: string[]) => execFileSync("git", ["diff", "--name-only", BASE, TASK, "--", ...paths], { cwd: root, encoding: "utf8" }).trim();

const ZERO: AttentionCounts = {
  pendingApplications: 0, storesInReview: 0, pendingOrders: 0, openSupport: 0, openReports: 0, unverifiedAccounts: 0,
  ordersToday: 0, returnsWaiting: 0, supportInProgress: 0, failedEmails: 0, lowStockProducts: 0, sellersWithoutStore: 0,
};
const PENDING = "/admin/orders?status=pending";

test("ADMIN-TODAY-1: texts T1-T3 are exactly the approved ones", () => {
  assert.deepEqual(ADMIN_TODAY_1_TEXT, {
    draftProducts: "Yayımlanmamış qaralamalar",
    storesWithoutEpointId: "Epoint ID-si olmayan mağazalar",
    queueEmpty: "Hazırda diqqət tələb edən iş yoxdur.",
  });
});

test("ADMIN-TODAY-1 (A): each new count is ONE count query with exactly the agreed condition", async () => {
  const calls: unknown[] = [];
  const db = {
    product: { count: async (args: unknown) => { calls.push(["product", args]); return 7; } },
    store: { count: async (args: unknown) => { calls.push(["store", args]); return 2; } },
  };
  assert.equal(await countDraftProducts(db), 7);
  assert.equal(await countStoresWithoutEpointId(db), 2);
  assert.deepEqual(calls, [
    ["product", { where: { status: "DRAFT" } }],
    // Owner answer Q4: approved (ACTIVE), visible, not admin-managed, no Epoint ID.
    ["store", { where: { status: "ACTIVE", isActive: true, adminManaged: false, epointSplitUser: null } }],
  ]);
});

test("ADMIN-TODAY-1 (A): the two rows sit next to their topic, link to existing lists, and are left out at 0", () => {
  const items = attentionItems({ ...ZERO, storesInReview: 1, lowStockProducts: 1, draftProducts: 4, storesWithoutEpointId: 2 }, PENDING);
  assert.deepEqual(items.map((item) => [item.key, item.label, item.count, item.href]), [
    ["storesInReview", "Yoxlama gözləyir", 1, "/admin/stores?status=PENDING_REVIEW"],
    ["storesWithoutEpointId", "Epoint ID-si olmayan mağazalar", 2, "/admin/stores?status=ACTIVE"],
    ["lowStockProducts", "Azalan stoklu məhsullar", 1, "/admin/products"],
    ["draftProducts", "Yayımlanmamış qaralamalar", 4, "/admin/products?status=DRAFT"],
  ]);
  assert.equal(DRAFT_PRODUCTS_HREF, "/admin/products?status=DRAFT");
  assert.equal(STORES_WITHOUT_EPOINT_ID_HREF, "/admin/stores?status=ACTIVE");
  assert.deepEqual(attentionItems({ ...ZERO, draftProducts: 0, storesWithoutEpointId: 0 }, PENDING), []);
  // Old callers (no new fields) get exactly the rows they got before.
  const old = { ...ZERO, pendingApplications: 3, ordersToday: 1 };
  assert.deepEqual(attentionItems(old, PENDING).map((item) => item.key), ["pendingApplications", "ordersToday"]);
});

test("ADMIN-TODAY-1 (A): the card shows T3 when nothing waits (dashboard passes it); without emptyText it stays hidden", () => {
  const empty = renderToStaticMarkup(createElement(AdminAttentionQueue, { items: [], emptyText: ADMIN_TODAY_1_TEXT.queueEmpty }));
  assert.match(empty, /Diqqət tələb edir/);
  assert.match(empty, /<p data-attention-empty="" [^>]*>Hazırda diqqət tələb edən iş yoxdur\.<\/p>/);
  assert.ok(!empty.includes("<ul"));
  assert.equal(renderToStaticMarkup(createElement(AdminAttentionQueue, { items: [] })), "");
  const full = renderToStaticMarkup(createElement(AdminAttentionQueue, { items: attentionItems({ ...ZERO, draftProducts: 4 }, PENDING), emptyText: ADMIN_TODAY_1_TEXT.queueEmpty }));
  assert.ok(!full.includes(ADMIN_TODAY_1_TEXT.queueEmpty) && full.includes('href="/admin/products?status=DRAFT"') && full.includes(">4<"));
});

test("ADMIN-TODAY-1 (A): dashboard runs both counts in its existing Promise.all, admin check first, always renders the card", () => {
  const page = read("app/admin/page.tsx");
  assert.ok(page.indexOf('requireRole("ADMIN")') < page.indexOf("await Promise.all(["), "admin check first");
  assert.match(page, /getSetting<boolean>\(SETTING_KEYS\.maintenanceEnabled\),\r?\n\s+\/\/ ADMIN-TODAY-1[^\r\n]*\r?\n\s+countDraftProducts\(prisma\),\r?\n\s+countStoresWithoutEpointId\(prisma\),\r?\n\s+\]\);/);
  // PLAN-RENEW-1 adds its two counts after these two.
  assert.match(page, /draftProducts, storesWithoutEpointId(, planRequests: planRenew\.requests\.length, plansEnding: planRenew\.ending\.length)? \}, ADMIN_PENDING_ORDERS_HREF\);/);
  assert.match(page, /<AdminAttentionQueue items=\{queue\} emptyText=\{ADMIN_TODAY_1_TEXT\.queueEmpty\} \/>/);
  // Read-only: no migration, no package, no admin API change.
  assert.equal(changedSinceBase("prisma", "package.json", "package-lock.json", "app/api"), "");
});

test("ADMIN-TODAY-1 (B): answerReasons keeps the server's own texts only", () => {
  const Z3 = "Bu kateqoriyada ölçü göstərilməlidir. “Rəng, ölçü və stok” bölməsində ölçüləri seçin (bir ölçüdürsə “Tək ölçü”).";
  assert.deepEqual(answerReasons({ error: "Məhsul yayımlanmaq üçün hazır deyil.", reasons: [Z3, " Məhsul üçün kateqoriya seçilməyib. ", Z3, "", 5, null] }), [Z3, "Məhsul üçün kateqoriya seçilməyib."]);
  for (const answer of [null, undefined, "x", 3, {}, { error: "x" }, { reasons: "x" }, { reasons: null }]) assert.deepEqual(answerReasons(answer), []);
});

test("ADMIN-TODAY-1 (B): the status form lists the reasons under the error line; route and publish logic unchanged", () => {
  const form = read("components/admin-mutation-form.tsx");
  assert.match(form, /if\(!response\.ok\)\{setReasons\(answerReasons\(result\)\);throw new Error\(result\.error\|\|"Əməliyyat tamamlanmadı"\);\}/);
  assert.match(form, /setBusy\(true\);setError\(""\);setSuccess\(""\);setReasons\(\[\]\);/);
  assert.match(form, /\{error&&reasons\.length>0&&<ul data-error-reasons="" [^>]*>\{reasons\.map\(reason=><li key=\{reason\}>\{reason\}<\/li>\)\}<\/ul>\}/);
  // The PATCH route (status change, blockers, reasons) and the blocker function are untouched.
  assert.equal(changedSinceBase("app/api/admin/[...resource]/route.ts", "lib/admin-store-product-publishing.ts"), "");
  assert.match(read("app/api/admin/[...resource]/route.ts"), /\{ error: "Məhsul yayımlanmaq üçün hazır deyil\.", reasons: outcome\.reasons \}/);
});

test("ADMIN-TODAY-1 (C): grant box ON by default only for a store waiting for its first approval without a grant", () => {
  const source = read("components/admin-store-review-actions.tsx");
  assert.match(source, /\r?\n  const \[freeSale, setFreeSale\] = useState\(allowFree && props\.status === "PENDING_REVIEW" && !props\.hasActiveGrant\);\r?\n/);
  assert.equal(source.match(/useState\(false\);\r?\n\s+const \[freeTier/)?.length ?? 0, 0, "no OFF default left");
  // The rest of the approval flow is unchanged: the box is still disabled with a grant, only sent with "approve",
  // reset after a decision; the review route and transaction are untouched.
  assert.ok(source.includes("disabled={busy || props.hasActiveGrant}"));
  assert.ok(source.includes('const withFreeSale = action === "approve" && freeSale;'));
  assert.ok(source.includes("setFreeSale(false);"));
  assert.equal(changedSinceBase("app/api/admin/stores", "lib/store-review-transaction.ts", "lib/complimentary-entitlements.ts"), "");
});
