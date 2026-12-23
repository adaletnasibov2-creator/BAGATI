/**
 * SMALL-FIXES-2 (C): /admin/stores/<id> no longer scrolls sideways at 375 px (main: 1030 px wide, measured). Two causes:
 * - the logo / cover cards are grid items; the empty cover box is 4:1 and its two text lines made it about 610 px wide, so
 *   both cards (one column) took that width: min-w-0 lets them shrink to the page;
 * - the store's facts list: a long map link or e-mail is one unbreakable word in a narrow column: overflow-wrap anywhere
 *   (also on the seller's name and e-mail link).
 * No new text; the look from 768 px is unchanged (the cards already had room there).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");

test("(C) branding cards may shrink; the facts list and seller link wrap long words", () => {
  const branding = read("components/admin-store-branding.tsx");
  assert.equal((branding.match(/<div className="grid min-w-0 content-start gap-3 rounded-control border border-line bg-surface-page p-4">/g) ?? []).length, 2);
  assert.doesNotMatch(branding, /<div className="grid content-start gap-3 rounded-control/);
  const detail = read("app/admin/_sections/store-detail.tsx");
  assert.match(detail, /<dl className="mt-4 grid grid-cols-2 gap-3 text-sm \[overflow-wrap:anywhere\]">/);
  assert.match(detail, /className="mt-3 inline-block font-medium text-primary \[overflow-wrap:anywhere\]">\{vendorDisplayName\} · \{vendorEmail\}<\/Link>/);
});
