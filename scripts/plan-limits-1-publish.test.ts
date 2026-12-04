/**
 * PLAN-LIMITS-1 commit 2: admin bulk publishing of drafts at the new limits (BASIC 1 000, PRO 3 000).
 * Batching would change behaviour (the per-draft "changed.count !== 1" check and the per-draft limit decision), so the
 * fix is only an explicit interactive-transaction timeout at every call site; `publishEligibleDraftProducts` itself is
 * byte-identical to BASE.
 * (a) in-memory fake transaction: published / skipped counts, skip reasons, audit rows and the limit at 1 000 / 3 000;
 * (b) the function is unchanged and both call sites pass the timeout; (c) scope: exact files, no visible text, no UI.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import {
  DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS,
  publishEligibleDraftProducts,
  type DraftProductCandidate,
} from "../lib/admin-store-product-publishing";
import type { EntitlementPlan } from "../lib/subscription-entitlements";

const root = process.cwd();
const BASE = "cf7ef9a";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
const COMMIT1 = git("log", "--format=%H", "--grep=^PLAN-LIMITS-1: limits", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const TASK = git("log", "--format=%H", "--grep=^PLAN-LIMITS-1: bulk publish", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const atTask = (path: string) => (TASK ? git("show", `${TASK}:${path}`).replace(/\r\n/g, "\n") : read(path));
const atBase = (path: string) => git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n");

const PUBLISHING = "lib/admin-store-product-publishing.ts";
const ACTIVATION = "app/api/admin/stores/[storeId]/activation/route.ts";
const REVIEW = "app/api/admin/stores/[storeId]/review/route.ts";

// ---- in-memory fake transaction: only the calls publishEligibleDraftProducts makes ----
const pad = (n: number) => String(n).padStart(5, "0");
function draft(n: number, ready = true): DraftProductCandidate {
  return {
    id: `p-${pad(n)}`, name: `Məhsul ${n}`, description: null,
    price: ready ? "10.00" : "0", discountPrice: null,
    categoryId: "category-1", category: { isActive: true }, images: ["/uploads/vendors/store-1/photo.jpg"],
    inventory: [{ variantId: null, quantity: 1, reserved: 0 }], variants: [],
  };
}
function fakeTx(drafts: DraftProductCandidate[], initialActive: number) {
  const status = new Map(drafts.map((row) => [row.id, "DRAFT"]));
  const calls = { updates: 0, audits: [] as Array<{ data: Record<string, unknown> }> };
  const tx = {
    $queryRaw: async () => [],
    product: {
      findMany: async () => drafts.filter((row) => status.get(row.id) === "DRAFT").sort((a, b) => a.id.localeCompare(b.id)),
      count: async () => initialActive,
      updateMany: async (args: { where: { id: string; storeId: string; status: string } }) => {
        calls.updates++;
        if (args.where.storeId !== "store-1" || status.get(args.where.id) !== args.where.status) return { count: 0 };
        status.set(args.where.id, "ACTIVE");
        return { count: 1 };
      },
    },
    auditLog: { create: async (args: { data: Record<string, unknown> }) => { calls.audits.push(args); return args.data; } },
  } as unknown as Prisma.TransactionClient;
  return { tx, calls, status };
}
const run = (tx: Prisma.TransactionClient, plan: EntitlementPlan | null) =>
  publishEligibleDraftProducts(tx, { storeId: "store-1", actorId: "admin-1", plan, storeBlockers: [], reason: "Mağaza təsdiqləndi" });

test("(a) BASIC: 1 200 ready + 5 not-ready drafts, 0 active -> exactly 1 000 published, the rest skipped with the same reasons", async () => {
  const drafts = Array.from({ length: 1205 }, (_, i) => draft(i, i % 241 !== 7));
  const notReady = drafts.filter((row) => row.price === "0").map((row) => row.id);
  assert.equal(notReady.length, 5);
  const { tx, calls } = fakeTx(drafts, 0);
  const result = await run(tx, "BASIC");
  assert.equal(result.totalDrafts, 1205);
  assert.equal(result.published.length, 1000);
  assert.equal(result.skipped.length, 205);
  const ready = drafts.filter((row) => row.price !== "0").map((row) => row.id);
  assert.deepEqual(result.published.map((row) => row.id), ready.slice(0, 1000), "the first 1 000 ready drafts in id order");
  const limitSkips = result.skipped.filter((row) => row.reasons.length === 1 && row.reasons[0] === "Basic paketinin 1000 aktiv məhsul limiti dolub."); // ADMIN-3-TEXTS-2: tier shown as Basic
  assert.deepEqual(limitSkips.map((row) => row.id), ready.slice(1000));
  assert.deepEqual(result.skipped.filter((row) => !limitSkips.includes(row)).map((row) => row.id).sort(), [...notReady].sort(), "not-ready drafts keep their own blockers");
  assert.equal(calls.updates, 1000, "skipped drafts are never updated");
  assert.equal(calls.audits.length, 1000, "one audit row per published draft");
  assert.deepEqual(calls.audits[0], {
    data: {
      actorId: "admin-1", action: "ADMIN_STORE_AUTO_PUBLISH_PRODUCT", entityType: "Product", entityId: ready[0],
      metadata: { storeId: "store-1", previousStatus: "DRAFT", nextStatus: "ACTIVE", source: "STORE_ACTIVATION", reason: "Mağaza təsdiqləndi" },
    },
  });
  assert.deepEqual(calls.audits.map((row) => row.data.entityId), result.published.map((row) => row.id));
});

test("(a) PRO: 3 000 drafts all publish from 0 active; with 2 990 active only 10 publish", async () => {
  const many = Array.from({ length: 3000 }, (_, i) => draft(i));
  const empty = fakeTx(many, 0);
  const all = await run(empty.tx, "PRO");
  assert.equal(all.published.length, 3000);
  assert.equal(all.skipped.length, 0);
  assert.equal(empty.calls.updates + empty.calls.audits.length, 6000, "2 writes per draft: why the 5 s default is too short");

  const near = fakeTx(Array.from({ length: 50 }, (_, i) => draft(i)), 2990);
  const some = await run(near.tx, "PRO");
  assert.equal(some.published.length, 10);
  assert.equal(some.skipped.length, 40);
  assert.ok(some.skipped.every((row) => row.reasons[0] === "Pro paketinin 3000 aktiv məhsul limiti dolub.")); // ADMIN-3-TEXTS-2: tier shown as Pro
});

test("(a) no plan: nothing publishes; a draft changed by someone else is reported, not audited", async () => {
  const none = fakeTx([draft(1), draft(2)], 0);
  const blocked = await run(none.tx, null);
  assert.equal(blocked.published.length, 0);
  assert.equal(none.calls.updates + none.calls.audits.length, 0);
  assert.ok(blocked.skipped.every((row) => row.reasons[0] === "Məhsulu yayımlamaq üçün satışa uyğun Basic və ya Pro paketi tələb olunur."));

  const raced = fakeTx([draft(1), draft(2)], 0);
  const origUpdate = (raced.tx as unknown as { product: { updateMany: (a: unknown) => Promise<{ count: number }> } }).product.updateMany;
  (raced.tx as unknown as { product: { updateMany: (a: { where: { id: string } }) => Promise<{ count: number }> } }).product.updateMany =
    async (args) => (args.where.id === "p-00001" ? { count: 0 } : origUpdate(args));
  const result = await run(raced.tx, "BASIC");
  assert.deepEqual(result.published.map((row) => row.id), ["p-00002"]);
  assert.deepEqual(result.skipped, [{ id: "p-00001", name: "Məhsul 1", reasons: ["Məhsul bu əməliyyat zamanı dəyişdirildi; yenidən yoxlayın."] }]);
  assert.equal(raced.calls.audits.length, 1);
});

test("(b) the publishing function is byte-identical to BASE; only the timeout constant is added", () => {
  assert.equal(DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS, 60_000);
  const prismaRuntime = readFileSync(resolve(root, "node_modules/@prisma/client/runtime/library.js"), "utf8");
  assert.ok(prismaRuntime.includes("timeout:l.transactionOptions?.timeout??5e3") || prismaRuntime.includes("timeout??5e3"), "Prisma's default interactive-transaction timeout is 5 s");
  const now = atTask(PUBLISHING);
  const block = now.slice(now.indexOf("/**\n * PLAN-LIMITS-1:"), now.indexOf("export async function publishEligibleDraftProducts("));
  assert.ok(block.endsWith("export const DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS = 60_000;\n\n"), block);
  assert.equal(now.replace(block, ""), atBase(PUBLISHING));
});

test("(b) every transaction that publishes drafts passes the timeout; review stays Serializable", () => {
  const activation = atTask(ACTIVATION), review = atTask(REVIEW);
  assert.match(activation, /const result = await prisma\.\$transaction\(async \(tx\) => \{/);
  assert.match(activation, /\n      \};\n    \}, \{ timeout: DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS \}\);\n/);
  assert.match(review, /\}\), \{ isolationLevel: "Serializable", timeout: DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS \}\);/);
  // The only callers: the activation route directly, and the review route through runStoreReviewTransaction.
  const callers = git("grep", "-l", "publishEligibleDraftProducts(", TASK ?? "HEAD", "--", "app", "lib").split(/\r?\n/).filter(Boolean).map((line) => line.replace(/^[^:]+:/, "")).sort();
  assert.deepEqual(callers, [ACTIVATION, PUBLISHING, "lib/store-review-transaction.ts"].sort());
  const reviewCallers = git("grep", "-l", "runStoreReviewTransaction(", TASK ?? "HEAD", "--", "app", "lib").split(/\r?\n/).filter(Boolean).map((line) => line.replace(/^[^:]+:/, "")).sort();
  assert.deepEqual(reviewCallers, [REVIEW, "lib/store-review-transaction.ts"].sort());
});

test("(c) scope: exact files after commit 1, no visible text, no UI or inventory list, no legal / prisma / package file", () => {
  const from = COMMIT1 ?? BASE;
  const files = (TASK ? git("diff", "--name-only", from, TASK) : git("diff", "--name-only", from)).split(/\r?\n/).filter(Boolean).sort();
  const expected = [ACTIVATION, REVIEW, PUBLISHING, "scripts/plan-limits-1-publish.test.ts"].sort();
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  const diff = TASK ? git("diff", "-U0", from, TASK, "--", ACTIVATION, REVIEW, PUBLISHING) : git("diff", "-U0", from, "--", ACTIVATION, REVIEW, PUBLISHING);
  const added = diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
  // Only the import, the two option objects, and the commented constant; no quoted Azerbaijani or English text.
  for (const line of added) {
    if (/^\s*(\/\*\*|\*)/.test(line)) continue;
    assert.doesNotMatch(line.replace(/"Serializable"|"@\/lib\/[a-z-]+"/g, ""), /"[^"]*"|`[^`]*`/, `no new string: ${line}`);
  }
  const untouched = ["components", "app/vendor", "app/(customer)", "lib/legal-versions.ts", "prisma", "package.json", "package-lock.json"];
  assert.equal((TASK ? git("diff", "--name-only", from, TASK, "--", ...untouched) : git("diff", "--name-only", from, "--", ...untouched)).trim(), "");
});
