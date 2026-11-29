/**
 * CUSTOMER-GALLERY-1 commit 3: a small product photo in the admin products list (/admin/products, "Məhsul" column):
 * the first image, lazy, alt = product name, or a neutral placeholder. The seller products list already shows the first
 * photo (components/vendor-section.tsx), so it is unchanged. No new text, no query change.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { changedFiles, git, read, showAt, visibleDiff } from "./admin-products-1-scan";

const BASE = "297f516";
const commitOf = (prefix: string) => git("log", "--format=%H", `--grep=^${prefix}`, `${BASE}..HEAD`).trim().split(/\r?\n/).filter(Boolean)[0] ?? null;
const UI = commitOf("CUSTOMER-GALLERY-1 ui:");
const TASK = commitOf("CUSTOMER-GALLERY-1 lists:");
const FROM = UI ?? BASE;
const ADMIN = "app/admin/_sections/products.tsx";
const SELLER = "components/vendor-section.tsx";
const at = (path: string) => (TASK ? showAt(TASK, path) : read(path));

test("admin list: first photo (lazy, alt = name) or a neutral placeholder, beside the existing product link", () => {
  const source = at(ADMIN);
  assert.ok(source.includes('{label:"Məhsul",cell:r=><span className="flex items-center gap-3">{r.images?.[0]?<img src={r.images[0]} alt={r.name} loading="lazy" decoding="async" className="h-10 w-10 shrink-0 rounded-md border border-line bg-surface-sunken object-contain"/>:<span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-line bg-surface-sunken text-fg-muted"><ImageOff size={16}/></span>}<Link href={`/admin/products/${r.id}`} className="font-semibold text-primary hover:underline">{r.name}</Link></span>}'));
  assert.match(source, /import \{ ImageOff \} from "lucide-react";/);
  // The query is unchanged: `include` already returns the product's own fields (images among them).
  const query = (text: string) => text.match(/prisma\.product\.findMany\(\{[^)]*\)/)?.[0];
  assert.equal(query(source), query(showAt(BASE, ADMIN)));
});

test("seller list: already shows the first photo; unchanged by this task", () => {
  assert.ok(showAt(BASE, SELLER).includes("p.images?.[0]?<img src={p.images[0]} alt=\"\""));
  assert.equal(at(SELLER), showAt(BASE, SELLER));
});

test("texts: nothing visible added or removed", () => {
  assert.deepEqual(visibleDiff(FROM, TASK, [ADMIN]), { removed: [], added: [] });
});

test("scope: the admin list and this test", () => {
  if (TASK) assert.deepEqual(changedFiles(FROM, TASK).sort(), [ADMIN, "scripts/customer-gallery-1-lists.test.ts"].sort());
});
