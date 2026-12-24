/**
 * ADMIN-EDIT-SCROLL-1: a click that opens or fills a form far from the clicked button scrolls the form into view and
 * puts the cursor in its first field (smooth, or an instant jump under prefers-reduced-motion). On /admin/categories
 * cancel and a successful save bring the clicked row back into view. Helper behaviour with a fake element (no browser
 * needed) plus source checks on the four screens that use it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { firstFormField, revealElement } from "../lib/reveal-on-open";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

type Calls = { scroll: unknown[]; focus: unknown[] };
function fakeElement(calls: Calls, options: { connected?: boolean; field?: { focus: (o: unknown) => void } | null } = {}) {
  return {
    isConnected: options.connected ?? true,
    scrollIntoView: (o: unknown) => { calls.scroll.push(o); },
    focus: (o: unknown) => { calls.focus.push(["self", o]); },
    querySelector: (selector: string) => {
      assert.match(selector, /input:not\(\[type=hidden\]\):not\(\[disabled\]\)/);
      assert.match(selector, /select:not\(\[disabled\]\)/);
      assert.match(selector, /textarea:not\(\[disabled\]\)/);
      return options.field === undefined ? { focus: (o: unknown) => { calls.focus.push(["field", o]); } } : options.field;
    },
  } as unknown as HTMLElement;
}

function withMotion<T>(reduce: boolean, fn: () => T): T {
  const previous = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { matchMedia: (query: string) => ({ matches: reduce && query === "(prefers-reduced-motion: reduce)" }) };
  try { return fn(); } finally { (globalThis as { window?: unknown }).window = previous; }
}

test("revealElement: smooth scroll to the start, then the first field gets the cursor without a second jump", () => {
  const calls: Calls = { scroll: [], focus: [] };
  withMotion(false, () => revealElement(fakeElement(calls)));
  assert.deepEqual(calls.scroll, [{ behavior: "smooth", block: "start" }]);
  assert.deepEqual(calls.focus, [["field", { preventScroll: true }]]);
});

test("revealElement: reduced motion jumps at once; block and focus target can be chosen", () => {
  const calls: Calls = { scroll: [], focus: [] };
  withMotion(true, () => revealElement(fakeElement(calls)));
  assert.deepEqual(calls.scroll, [{ behavior: "auto", block: "start" }]);
  const back: Calls = { scroll: [], focus: [] };
  const row = fakeElement(back);
  withMotion(false, () => revealElement(row, { block: "center", focus: row }));
  assert.deepEqual(back.scroll, [{ behavior: "smooth", block: "center" }]);
  assert.deepEqual(back.focus, [["self", { preventScroll: true }]]);
});

test("revealElement: nothing happens without an element, for one that left the page, or a form without fields", () => {
  const calls: Calls = { scroll: [], focus: [] };
  withMotion(false, () => { revealElement(null); revealElement(undefined); revealElement(fakeElement(calls, { connected: false })); });
  assert.deepEqual(calls, { scroll: [], focus: [] });
  withMotion(false, () => revealElement(fakeElement(calls, { field: null })));
  assert.equal(calls.scroll.length, 1);
  assert.deepEqual(calls.focus, []);
  assert.equal(firstFormField(fakeElement(calls, { field: null })), null);
});

test("revealElement: works where matchMedia is missing (old browsers): smooth", () => {
  const calls: Calls = { scroll: [], focus: [] };
  const previous = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {};
  try { revealElement(fakeElement(calls)); } finally { (globalThis as { window?: unknown }).window = previous; }
  assert.deepEqual(calls.scroll, [{ behavior: "smooth", block: "start" }]);
});

test("admin categories: pencil, \"+ Alt\" and the top add button open through openEditor with the clicked button", () => {
  const source = read("components/admin-category-manager.tsx");
  assert.match(source, /aria-label=\{`\$\{category\.name\}: redaktə et`\} onClick=\{\(event\) => edit\(category, event\.currentTarget\)\}/);
  assert.match(source, /onClick=\{\(event\) => addChild\(category, event\.currentTarget\)\}><Plus aria-hidden="true" size=\{16\} \/>Alt<\/button>/);
  assert.match(source, /onClick=\{\(event\) => openEditor\(\{ mode: "create", parentId: null \}, event\.currentTarget\)\}><Plus aria-hidden="true" size=\{16\} \/>Üst kateqoriya əlavə et/);
  assert.match(source, /edit: \(category, button\) => openEditor\(\{ mode: "edit", category \}, button\),/);
  assert.match(source, /addChild: \(category, button\) => openEditor\(\{ mode: "create", parentId: category\.id \}, button\),/);
  // Every open counts, so the same pencil clicked again scrolls again.
  assert.match(source, /function openEditor\(next: Editor, button: HTMLElement \| null\) \{\n    opener\.current = button;\n    returnToOpener\.current = false;\n    setFeedback\(null\);\n    setEditor\(next\);\n    setOpenCount\(\(count\) => count \+ 1\);\n  \}/);
  assert.match(source, /editor=\{editor\} revealKey=\{openCount\}/);
  // No other way to open the form is left.
  assert.equal((source.match(/setEditor\(\{/g) ?? []).length, 0);
});

test("admin categories: the form scrolls into view below the sticky header and focuses its first field on every open", () => {
  const source = read("components/admin-category-manager.tsx");
  assert.match(source, /import \{ revealElement \} from "@\/lib\/reveal-on-open";/);
  assert.match(source, /const formRef = useRef<HTMLFormElement>\(null\);/);
  assert.match(source, /useEffect\(\(\) => \{ revealElement\(formRef\.current\); \}, \[revealKey\]\);/);
  assert.match(source, /<form ref=\{formRef\} onSubmit=\{submit\} className=\{`\$\{cardClass\} grid scroll-mt-24 gap-4 border-primary`\}/);
  // The admin header is 68 px high (h-[68px]); scroll-mt-24 is 96 px.
  assert.match(read("components/admin-shell.tsx"), /<header className="sticky top-0 z-20 flex h-\[68px\]/);
  // The first field of the form is "Ad".
  assert.match(source, /<label className="grid gap-1 text-sm">Ad<input required/);
});

test("admin categories: cancel and a successful save go back to the clicked row; reorder or delete never move the page", () => {
  const source = read("components/admin-category-manager.tsx");
  assert.match(source, /function cancelEditor\(\) \{\n    returnToOpener\.current = true;\n    setEditor\(null\);\n  \}/);
  assert.match(source, /async function submitEditor\(url: string, method: string, body: unknown, success: string\) \{\n    returnToOpener\.current = true;\n    const ok = await run\(\(\) => send\(url, method, body\), success\);\n    if \(!ok\) returnToOpener\.current = false;\n    return ok;\n  \}/);
  assert.match(source, /useEffect\(\(\) => \{\n    if \(editor\) return;\n    const button = opener\.current;\n    const reveal = returnToOpener\.current;\n    opener\.current = null;\n    returnToOpener\.current = false;\n    if \(reveal\) revealElement\(button, \{ block: "center", focus: button \}\);\n  \}, \[editor\]\);/);
  assert.match(source, /onCancel=\{cancelEditor\} onSubmit=\{submitEditor\}/);
  // reorder and delete still close through run() only, which never sets returnToOpener.
  const run = source.slice(source.indexOf("  async function run("), source.indexOf("  async function toggleActive("));
  assert.doesNotMatch(run, /returnToOpener/);
});

test("promotions, homepage banners and seller campaigns: \"Redaktə\" scrolls to the form above the list", () => {
  const cases = [
    { file: "components/admin-promotion-manager.tsx", fn: "function edit(item: Promotion) {", ref: "formSection", target: /<section ref=\{formSection\} className="scroll-mt-24 rounded-card border border-line bg-white p-5">/ },
    { file: "components/admin-homepage-manager.tsx", fn: "function editBanner(banner: Banner) {", ref: "bannerSection", target: /<section ref=\{bannerSection\} className="scroll-mt-24 rounded-card border border-line bg-white p-5">/ },
    { file: "components/vendor-campaign-manager.tsx", fn: "function edit(item: Campaign) {", ref: "formRef", target: /<form ref=\{formRef\} onSubmit=\{save\} className=\{`\$\{panel\} grid scroll-mt-24 gap-4 sm:grid-cols-2`\}>/ },
  ];
  for (const { file, fn, ref, target } of cases) {
    const source = read(file);
    assert.match(source, /import \{ revealElement \} from "@\/lib\/reveal-on-open";/, file);
    const start = source.indexOf(fn);
    assert.ok(start >= 0, file);
    const body = source.slice(start, source.indexOf("\n  }\n", start));
    assert.ok(body.includes(`revealElement(${ref}.current);`), file);
    assert.match(source, target, file);
  }
  // The seller header is sticky and at least 72 px high; scroll-mt-24 (96 px) clears it.
  assert.match(read("app/vendor/[storeId]/layout.tsx"), /<header data-vendor-chrome="" className="sticky top-0 z-40[^"]*">\n\s*<div className="mx-auto flex min-h-\[72px\]/);
});
