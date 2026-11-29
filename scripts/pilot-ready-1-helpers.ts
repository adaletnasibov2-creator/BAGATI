/**
 * PILOT-READY-1: shared helpers of the four item tests (scripts/pilot-ready-1-*.test.ts). Not a test file itself.
 * - each item has its own commit ("PILOT-READY-1 <item>: ..."); once it exists, scope and text checks read THAT commit
 *   (later work cannot break them); before it exists they read the working tree;
 * - visibleStrings / multisetDiff: the ADMIN-3-TEXTS-1 scanner (quoted strings, template strings and JSX text with a
 *   space, an Azerbaijani letter or a capitalised word; comments ignored), so aria-labels, titles, alt texts and
 *   placeholders count as well.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const root = process.cwd();
/** main when the task started. */
export const BASE = "43f62e2";
export const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
export const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
export const atBase = (path: string) => { try { return git("show", `${BASE}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; } };

/** The commit of one item ("PILOT-READY-1 pwa", "... share", "... store", "... csv"), or null while not committed. */
export function itemCommit(item: string): string | null {
  return git("log", "--format=%H", `--grep=^PILOT-READY-1 ${item}:`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
}

/** A file as the item left it: from its commit when committed, else the working tree ("" when absent). */
export function atItem(item: string, path: string): string {
  const commit = itemCommit(item);
  if (commit) { try { return git("show", `${commit}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; } }
  return existsSync(resolve(root, path)) ? read(path) : "";
}

/** The files the item changed: its commit's diff, or (before the commit) every uncommitted change incl. new files. */
export function itemFiles(item: string): string[] {
  const commit = itemCommit(item);
  if (commit) return git("diff", "--name-only", `${commit}^`, commit).split(/\r?\n/).filter(Boolean).sort();
  return git("status", "--porcelain", "-uall").split(/\r?\n/).filter(Boolean)
    .map((line) => line.slice(3).replace(/^"|"$/g, ""))
    .filter((path) => !path.startsWith("release-output/") && !path.startsWith("docs/recovery-report-"))
    .sort();
}

export function visibleStrings(source: string): string[] {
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

export function multisetDiff(before: string[], after: string[]) {
  const count = new Map<string, number>();
  for (const x of before) count.set(x, (count.get(x) ?? 0) - 1);
  for (const x of after) count.set(x, (count.get(x) ?? 0) + 1);
  return { removed: [...count].filter(([, n]) => n < 0).map(([x]) => x).sort(), added: [...count].filter(([, n]) => n > 0).map(([x]) => x).sort() };
}

/** A file just before the item: its commit's parent, or HEAD while the item is not committed ("" when absent). */
export function beforeItem(item: string, path: string): string {
  const commit = itemCommit(item);
  try { return git("show", `${commit ? `${commit}^` : "HEAD"}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; }
}

/** Visible strings that the item added to its source files (before -> item), as "path: text". */
export function addedVisibleStrings(item: string, paths: readonly string[]): string[] {
  const added: string[] = [];
  for (const path of paths) added.push(...multisetDiff(visibleStrings(beforeItem(item, path)), visibleStrings(atItem(item, path))).added.map((text) => `${path}: ${text}`));
  return added.sort();
}
