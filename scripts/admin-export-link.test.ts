/**
 * CLEANUP-2 (December): the admin product list's CSV export was a <Link>. Next.js fetched it when the list opened
 * ("?_rsc=…"), the route refused that (422), and the browser console showed an error.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const tsx = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => {
  const path = `${dir}/${name}`;
  return statSync(join(root, path)).isDirectory() ? tsx(path) : name.endsWith(".tsx") ? [path] : [];
});

test("the admin product export is a plain <a> with the same address, class and text", () => {
  assert.ok(read("app/admin/_sections/products.tsx").includes('<a href={`/api/admin/products/export${exportQuery?`?${exportQuery}`:""}`} className={buttonClass("secondary")}>Məhsulları CSV ixrac et</a>'));
});

test("no <Link> anywhere points at an /api/ address (a <Link> is fetched before anybody clicks it)", () => {
  const link = /<Link\b[^>]*?\bhref=(?:"|\{["'`])\/api\//;
  assert.match("<Link className=\"x\" href={`/api/admin/x`}>", link, "the pattern finds one");
  for (const path of [...tsx("app"), ...tsx("components")]) assert.doesNotMatch(read(path), link, path);
});
