/**
 * ADMIN-PRODUCTS-1: shared helpers for the three commit tests (git pinning + the visible-text scanner used since
 * ADMIN-3-TEXTS-1, plain words included). Not a test file itself.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const root = process.cwd();
export const BASE = "87bf002";
export const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
export const read = (path: string) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");

/** The commit whose subject starts with `prefix` (between BASE and HEAD), or null before it is committed. */
export function commitOf(prefix: string): string | null {
  return git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
}
export function showAt(commit: string | null, path: string) {
  if (!commit) return read(path);
  try { return git("show", `${commit}:${path}`).replace(/\r\n/g, "\n"); } catch { return ""; }
}
/** Files changed from `from` to `to` (or the working tree when `to` is null, untracked files not included). */
export function changedFiles(from: string, to: string | null, ...paths: string[]) {
  const args = to ? ["diff", "--name-only", from, to] : ["diff", "--name-only", from];
  return git(...args, ...(paths.length ? ["--", ...paths] : [])).split(/\r?\n/).filter(Boolean).sort();
}

const CLASS_TOKEN = /^[a-z0-9!:[\]/.#%_-]+$/;
/** Visible-looking strings: quoted / template strings and JSX text with a space, an Azerbaijani letter or a capitalised
 * word. Comments and Tailwind class lists are ignored. */
export function visibleStrings(source: string): string[] {
  const out: string[] = [];
  for (const raw of source.split("\n")) {
    if (/^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(raw)) continue;
    const line = raw.replace(/\s\/\/\s.*$/, "");
    for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|`([^`]*)`|>([^<>{}]+)</g)) {
      const text = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (!text || !/[A-Za-zƏəĞğİıÖöÜüŞşÇç]/.test(text)) continue;
      if (text.split(/\s+/).every((token) => CLASS_TOKEN.test(token))) continue;
      if (/\s/.test(text) || /[əğıöüşçƏĞİÖÜŞÇ]|\\u0/.test(text) || /^[A-ZƏĞİÖÜŞÇ][a-zəğıöüşç]/.test(text)) out.push(text);
    }
  }
  return out;
}
export function visibleDiff(from: string, to: string | null, paths: readonly string[]) {
  const removed: string[] = [], added: string[] = [];
  for (const path of paths) {
    const count = new Map<string, number>();
    for (const x of visibleStrings(showAt(from, path))) count.set(x, (count.get(x) ?? 0) - 1);
    for (const x of visibleStrings(showAt(to, path))) count.set(x, (count.get(x) ?? 0) + 1);
    for (const [x, n] of count) { if (n < 0) removed.push(`${path}: ${x}`); if (n > 0) added.push(`${path}: ${x}`); }
  }
  return { removed: removed.sort(), added: added.sort() };
}
