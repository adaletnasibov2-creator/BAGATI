/**
 * ADMIN-3-TEXTS-2 (items 2 and 3 of "Left unchanged: needs your decision" in release-output/admin-3-texts-1-report.md):
 * (1) the three worker status sentences start with "İşçi proses" instead of "Worker";
 * (2) where a stored package tier (BASIC / PRO) is put into admin text automatically, it is shown as Basic / Pro through
 *     packageTierLabel, at exactly five places. Stored values, enums, select values, audit metadata and logic unchanged.
 * (a) helper; (b) each place: shown text vs stored value; (c) scanner + line check: the only visible changes are these;
 * (d) scope = BASE..this commit, exact file list.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { publishEligibleDraftProducts, type DraftProductCandidate } from "../lib/admin-store-product-publishing";
import { packageTierLabel } from "../lib/subscription-plans";

const root = process.cwd();
const BASE = "8930330";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
const TASK = git("log", "--format=%H", "--grep=^ADMIN-3-TEXTS-2", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const atTask = (path: string) => (TASK ? git("show", `${TASK}:${path}`).replace(/\r\n/g, "\n") : read(path));
const atBase = (path: string) => { try { return git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; } };

const STATUS = "components/admin-system-status.tsx";
const GRANTS = "components/admin-complimentary-manager.tsx";
const REVIEW_UI = "components/admin-store-review-actions.tsx";
const REVIEW_API = "app/api/admin/stores/[storeId]/review/route.ts";
const PUBLISHING = "lib/admin-store-product-publishing.ts";
const PLANS = "lib/subscription-plans.ts";

test("(a) packageTierLabel: BASIC -> Basic, PRO -> Pro, anything else unchanged", () => {
  assert.equal(packageTierLabel("BASIC"), "Basic");
  assert.equal(packageTierLabel("PRO"), "Pro");
  for (const other of ["", "basic", "Pro", "professional", "ENTERPRISE"]) assert.equal(packageTierLabel(other), other);
  assert.doesNotMatch(atTask(PLANS), /^import /m, "client-safe: the helper file imports nothing");
});

test("(b1) worker sentences: 'Worker' -> 'İşçi proses', the setting row untouched", () => {
  const base = atBase(STATUS), now = atTask(STATUS);
  for (const [key, rest] of [["stale", "işləmir və ya vəziyyəti məlum deyil (son siqnal köhnədir)"], ["stopped", "dayandırılıb"], ["unknown", "işləmir və ya vəziyyəti məlum deyil"]]) {
    assert.ok(base.includes(`  ${key}: "Worker ${rest}",`), `${key} before`);
    assert.ok(now.includes(`  ${key}: "İşçi proses ${rest}",`), `${key} after`);
  }
  assert.ok(!/"Worker /.test(now), "no sentence starts with Worker");
  assert.equal(now.split("Daxili göndərici (EMAIL_WORKER_ENABLED)").length, base.split("Daxili göndərici (EMAIL_WORKER_ENABLED)").length);
  assert.ok(now.includes('alive: "İşləyir",'), "alive label unchanged");
});

test("(b2) complimentary manager: badge and history show Basic/Pro; select values and stored state stay BASIC/PRO", () => {
  const now = atTask(GRANTS);
  assert.ok(now.includes("{active ? (ended ? `Müddəti bitib (${packageTierLabel(active.tier)})` : `Aktiv · ${packageTierLabel(active.tier)}`) : \"Yoxdur\"}"));
  assert.ok(now.includes("<b>{packageTierLabel(grant.tier)}</b> · "));
  assert.ok(now.includes('<option value="BASIC">Basic (1 000 məhsul)</option><option value="PRO">Pro (3 000 məhsul)</option>'));
  assert.ok(now.includes('useState<"BASIC" | "PRO">(active?.tier ?? "BASIC")'), "stored tier state");
  assert.ok(now.includes("setTier(event.target.value as \"BASIC\" | \"PRO\")"));
  // Left unchanged on purpose (not one of the five approved places): the grant confirm sentence.
  assert.ok(now.includes("`Ödənişsiz satış: ${tier}"), "confirm sentence unchanged");
});

test("(b3) review actions: the approval question shows Basic/Pro; the request still sends BASIC/PRO", () => {
  const now = atTask(REVIEW_UI);
  assert.ok(now.includes("` Ödənişsiz satış icazəsi də veriləcək (${packageTierLabel(freeTier)}${freeEndsAt ?"));
  assert.ok(!now.includes("veriləcək (${freeTier}"));
  assert.ok(now.includes('<option value="BASIC">Basic (1 000 məhsul)</option>'));
  assert.equal((now.match(/freeTier/g) ?? []).length, (atBase(REVIEW_UI).match(/freeTier/g) ?? []).length, "same uses of the stored value");
});

test("(b4) review API: the message shows Basic/Pro; the JSON field freeGrantTier stays BASIC/PRO", () => {
  const now = atTask(REVIEW_API);
  assert.ok(now.includes("` (ödənişsiz satış, ${packageTierLabel(outcome.freeGrantTier)})`"));
  assert.ok(!now.includes("` (ödənişsiz satış, ${outcome.freeGrantTier})`"));
  assert.ok(now.includes("freeGrantTier: outcome.freeGrantTier,"), "response data unchanged");
  assert.ok(now.includes('freeGrant: freeGrant ? { tier: freeGrant.tier,'), "stored grant tier unchanged");
});

test("(b5) publishing: the limit reason shows Basic/Pro; plan, audit rows and limit logic unchanged", async () => {
  const pad = (n: number) => String(n).padStart(4, "0");
  const draft = (n: number): DraftProductCandidate => ({
    id: `p-${pad(n)}`, name: `Məhsul ${n}`, description: null, price: "10.00", discountPrice: null,
    categoryId: "category-1", category: { isActive: true }, images: ["/uploads/vendors/store-1/photo.jpg"], inventory: [{ variantId: null, quantity: 1, reserved: 0 }], variants: [],
  });
  for (const [plan, limit, shown] of [["BASIC", 1000, "Basic"], ["PRO", 3000, "Pro"]] as const) {
    const audits: Array<{ data: { metadata: Record<string, unknown>; action: string } }> = [];
    const tx = {
      $queryRaw: async () => [],
      product: { findMany: async () => [draft(1), draft(2)], count: async () => limit - 1, updateMany: async () => ({ count: 1 }) },
      auditLog: { create: async (args: { data: { metadata: Record<string, unknown>; action: string } }) => { audits.push(args); } },
    } as unknown as Prisma.TransactionClient;
    const result = await publishEligibleDraftProducts(tx, { storeId: "store-1", actorId: "admin-1", plan, storeBlockers: [] });
    assert.deepEqual(result.published.map((row) => row.id), ["p-0001"]);
    assert.deepEqual(result.skipped, [{ id: "p-0002", name: "Məhsul 2", reasons: [`${shown} paketinin ${limit} aktiv məhsul limiti dolub.`] }]);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].data.action, "ADMIN_STORE_AUTO_PUBLISH_PRODUCT");
    assert.doesNotMatch(JSON.stringify(audits[0].data.metadata), /Basic|Pro"/, "audit metadata has no display label");
  }
  assert.ok(atTask(PUBLISHING).includes("`${packageTierLabel(input.plan)} paketinin ${productLimit} aktiv məhsul limiti dolub.`"));
  assert.ok(atTask(PUBLISHING).includes("const productLimit = input.plan ? planEntitlements[input.plan].activeProducts : 0;"), "limit still keyed by the stored plan");
});

/** Visible-looking strings (same scanner as ADMIN-3-TEXTS-1): quoted / template strings and JSX text that contain a
 * space, an Azerbaijani letter, or a capitalised word (plain words count too). Comments are ignored. */
function visibleStrings(source: string): string[] {
  const out: string[] = [];
  for (const raw of source.split("\n")) {
    if (/^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(raw)) continue;
    const line = raw.replace(/\s\/\/\s.*$/, "");
    for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|`([^`]*)`|>([^<>{}]+)</g)) {
      const text = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (!text || !/[A-Za-zƏəĞğİıÖöÜüŞşÇç]/.test(text)) continue;
      if (/\s/.test(text) || /[əğıöüşçƏĞİÖÜŞÇ]|\\u0/.test(text) || /^[A-ZƏĞİÖÜŞÇ][a-zəğıöüşç]/.test(text)) out.push(text);
    }
  }
  return out;
}
const multisetDiff = (a: string[], b: string[]) => {
  const count = new Map<string, number>();
  for (const x of a) count.set(x, (count.get(x) ?? 0) - 1);
  for (const x of b) count.set(x, (count.get(x) ?? 0) + 1);
  return { removed: [...count].filter(([, n]) => n < 0).map(([x]) => x).sort(), added: [...count].filter(([, n]) => n > 0).map(([x]) => x).sort() };
};
/** Undo the two approved changes: the tier wrapper and the worker word. */
const undoApproved = (text: string) => text.replace(/packageTierLabel\(([\w.]+)\)/g, "$1").replace(/İşçi proses/g, "Worker");

const SOURCE_FILES = [REVIEW_API, GRANTS, REVIEW_UI, STATUS, PUBLISHING, PLANS];

test("(c) scanner: the only visible strings that changed are the 3 worker sentences and the tier displays", () => {
  const removed: string[] = [], added: string[] = [];
  for (const path of SOURCE_FILES) {
    const diff = multisetDiff(visibleStrings(atBase(path)), visibleStrings(atTask(path)));
    removed.push(...diff.removed.map((x) => `${path}: ${x}`));
    added.push(...diff.added.map((x) => `${path}: ${x}`));
  }
  // The helper's own two display names.
  assert.deepEqual(added.filter((line) => line.startsWith(`${PLANS}: `)), [`${PLANS}: Basic`, `${PLANS}: Pro`]);
  added.splice(0, added.length, ...added.filter((line) => !line.startsWith(`${PLANS}: `)));
  const workerOld = removed.filter((line) => line.includes("Worker "));
  assert.equal(workerOld.length, 3, workerOld.join("\n"));
  assert.ok(added.filter((line) => line.includes("İşçi proses ")).length === 3);
  for (const line of added) assert.ok(/İşçi proses |packageTierLabel\(/.test(line), `unexpected new text: ${line}`);
  // With the two approved changes undone, the old and new visible strings are identical.
  assert.deepEqual(added.map(undoApproved).sort(), [...removed].sort());
});

test("(c) line check: every changed line is an approved change, a helper import, or the helper itself", () => {
  for (const path of SOURCE_FILES.filter((path) => path !== PLANS)) {
    const diff = TASK ? git("diff", "-U0", BASE, TASK, "--", path) : git("diff", "-U0", BASE, "--", path);
    const lines = diff.replace(/\r/g, "").split("\n");
    const removedLines = lines.filter((line) => line.startsWith("-") && !line.startsWith("---")).map((line) => line.slice(1));
    const addedLines = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1))
      .filter((line) => line !== 'import { packageTierLabel } from "@/lib/subscription-plans";');
    assert.deepEqual(addedLines.map(undoApproved), removedLines, path);
  }
  const plansDiff = (TASK ? git("diff", "-U0", BASE, TASK, "--", PLANS) : git("diff", "-U0", BASE, "--", PLANS)).replace(/\r/g, "");
  assert.ok(!/^-[^-]/m.test(plansDiff), "subscription-plans.ts: nothing removed, only the helper added");
});

test("(d) scope: exact files; no legal, customer or seller page, prisma or package file", () => {
  const files = (TASK ? git("diff", "--name-only", BASE, TASK) : git("diff", "--name-only", BASE)).split(/\r?\n/).filter(Boolean).sort();
  // + plan-limits-1-publish.test.ts: its runtime limit-reason literals now read "Basic/Pro paketinin …".
  const expected = [...SOURCE_FILES, "scripts/admin-texts-2.test.ts", "scripts/plan-limits-1-publish.test.ts"].sort();
  if (TASK) assert.deepEqual(files, expected);
  else for (const file of files) assert.ok(expected.includes(file), `unexpected file ${file}`);
  const untouched = ["app/(customer)", "app/vendor", "app/api/vendor", "lib/legal-versions.ts", "lib/subscription-entitlements.ts", "prisma", "package.json", "package-lock.json"];
  assert.equal((TASK ? git("diff", "--name-only", BASE, TASK, "--", ...untouched) : git("diff", "--name-only", BASE, "--", ...untouched)).trim(), "");
});
