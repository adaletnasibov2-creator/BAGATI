/**
 * PLAN-LIMITS-1 commit 1 (release-output/plan-limits-audit-1-report.md): owner-approved package limits
 * (active products BASIC 1 000, PRO 3 000; active variants BASIC 3 000, PRO 10 000 unchanged) and the
 * owner-approved texts where only the numbers change.
 * (a) the limits; (b) each approved text: new there, old gone; (c) a scanner over every changed source file: the only
 * visible strings that changed (Azerbaijani, English and plain words) are the approved ones; (d) scope = BASE..this
 * commit, exact file list, only the limit / text lines changed; no legal page, prisma or package file.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { planEntitlements } from "../lib/subscription-entitlements";

const root = process.cwd();
const BASE = "cf7ef9a";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
const TASK = git("log", "--format=%H", "--grep=^PLAN-LIMITS-1: limits", `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const atTask = (path: string) => (TASK ? git("show", `${TASK}:${path}`).replace(/\r\n/g, "\n") : read(path));
const atBase = (path: string) => { try { return git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; } };

const E = "lib/subscription-entitlements.ts";
const C = "components/admin-complimentary-manager.tsx";
const V = "components/admin-store-review-actions.tsx";
/** [item, file, old, new]: the exact approved source strings. */
const ITEMS: Array<[string, string, string, string]> = [
  ["T1", E, '"PRO paketində maksimum 2 000 aktiv məhsul yerləşdirə bilərsiniz."', '"PRO paketində maksimum 3 000 aktiv məhsul yerləşdirə bilərsiniz."'],
  ["T2", E, '"BASIC paketində maksimum 300 aktiv məhsul yerləşdirə bilərsiniz. Daha çox məhsul üçün PRO paketinə keçin."', '"BASIC paketində maksimum 1 000 aktiv məhsul yerləşdirə bilərsiniz. Daha çox məhsul üçün PRO paketinə keçin."'],
  ["T4", E, '"BASIC paketində maksimum 1 000 aktiv variant mümkündür. Daha çox variant üçün PRO paketinə keçin."', '"BASIC paketində maksimum 3 000 aktiv variant mümkündür. Daha çox variant üçün PRO paketinə keçin."'],
  ["T5", C, ">Paket Basic (300 aktiv məhsul) və ya Pro (2 000) ola bilər. ", ">Paket Basic (1 000 aktiv məhsul) və ya Pro (3 000) ola bilər. "],
  ["T6", C, '>Basic (300 məhsul)</option><option value="PRO">Pro (2 000 məhsul)<', '>Basic (1 000 məhsul)</option><option value="PRO">Pro (3 000 məhsul)<'],
  ["T7", V, '>Basic (300 məhsul)</option><option value="PRO">Pro (2 000 məhsul)<', '>Basic (1 000 məhsul)</option><option value="PRO">Pro (3 000 məhsul)<'],
];

test("(a) the owner-approved limits", () => {
  assert.equal(planEntitlements.BASIC.activeProducts, 1000);
  assert.equal(planEntitlements.BASIC.activeVariants, 3000);
  assert.equal(planEntitlements.PRO.activeProducts, 3000);
  assert.equal(planEntitlements.PRO.activeVariants, 10000, "PRO variants unchanged");
  assert.ok(atTask(E).includes("BASIC: { activeProducts: 1_000, activeVariants: 3_000, staffAccounts: 0,"));
  assert.ok(atTask(E).includes("PRO: { activeProducts: 3_000, activeVariants: 10_000, staffAccounts: 5,"));
});

test("(b) each approved text: the new text is there, the old text is gone; the PRO variant sentence is unchanged", () => {
  for (const [item, path, before, after] of ITEMS) {
    assert.ok(atBase(path).includes(before), `${item}: old text existed in ${path}`);
    assert.ok(atTask(path).includes(after), `${item}: new text in ${path}`);
    assert.ok(!atTask(path).includes(before), `${item}: old text gone from ${path}`);
  }
  assert.ok(atTask(E).includes('"PRO paketində maksimum 10 000 aktiv variant mümkündür."'));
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

const SOURCE_FILES = [C, V, E];
const TEST_FILES = [
  "scripts/complimentary-entitlement-rule.test.ts", "scripts/plan-limits-1.test.ts", "scripts/seller-panel-3.test.ts",
  "scripts/subscription-entitlements.test.ts", "scripts/vendor-product-patch.test.ts", "scripts/vendor-product-publication.test.ts",
];

test("(c) scanner: the only visible strings that changed are the approved ones (numbers only)", () => {
  const removed: string[] = [], added: string[] = [];
  for (const path of SOURCE_FILES) {
    const diff = multisetDiff(visibleStrings(atBase(path)), visibleStrings(atTask(path)));
    removed.push(...diff.removed.map((x) => `${path}: ${x}`));
    added.push(...diff.added.map((x) => `${path}: ${x}`));
  }
  const strip = (s: string) => s.replace(/^"|"$/g, "").replace(/^>|<$/g, "");
  const approvedOld = ITEMS.flatMap(([, path, before]) => strip(before).split(/<\/option><option value="PRO">/).map((part) => `${path}: ${part.trim()}`));
  const approvedNew = ITEMS.flatMap(([, path, , after]) => strip(after).split(/<\/option><option value="PRO">/).map((part) => `${path}: ${part.trim()}`));
  for (const line of removed) assert.ok(approvedOld.some((text) => line.startsWith(text)), `unexpected removed text: ${line}`);
  for (const line of added) assert.ok(approvedNew.some((text) => line.startsWith(text)), `unexpected new text: ${line}`);
  // T1/T2 share one line, T6 and T7 are two options each: 3 + 1 + 2 + 2 = 8 strings replaced, nothing else.
  assert.equal(removed.length, 8, removed.join("\n"));
  assert.equal(added.length, 8, added.join("\n"));
  // Only the numbers differ: with digits removed, the old and new strings are the same words.
  const words = (lines: string[]) => lines.map((line) => line.replace(/\d[\d ]*\d|\d/g, "#")).sort();
  assert.deepEqual(words(added), words(removed));
});

test("(d) scope: exact files, only the limit and text lines; no legal page, prisma or package file", () => {
  const files = (TASK ? git("diff", "--name-only", BASE, TASK) : git("diff", "--name-only", BASE)).split(/\r?\n/).filter(Boolean).sort();
  if (TASK) assert.deepEqual(files, [...SOURCE_FILES, ...TEST_FILES].sort());
  else for (const file of files) assert.ok([...SOURCE_FILES, ...TEST_FILES].includes(file), `unexpected file ${file}`);
  const numstat = (path: string) => (TASK ? git("diff", "--numstat", BASE, TASK, "--", path) : git("diff", "--numstat", BASE, "--", path)).trim().split(/\s+/).slice(0, 2).join("/");
  assert.equal(numstat(E), "4/4", "limits (2 lines) + the two sentence lines");
  assert.equal(numstat(C), "2/2");
  assert.equal(numstat(V), "1/1");
  const untouched = ["app", "lib/legal-versions.ts", "prisma", "package.json", "package-lock.json"];
  assert.equal((TASK ? git("diff", "--name-only", BASE, TASK, "--", ...untouched) : git("diff", "--name-only", BASE, "--", ...untouched)).trim(), "");
});
