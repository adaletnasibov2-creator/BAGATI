/**
 * DESIGN-PRO-1 phase 3 (owner, 2026-12-20): the customer cart and checkout, LOOK ONLY. This guard fails when the task touches a
 * file outside the short list below, or when anything but class names changed in the files that show money and orders.
 * Sizes and positions are measured in a browser (release-output/design-pro-1-phase-3).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const BASE = "d7fb4a1", BRANCH = "design-pro-1-phase-3";
const CART = "components/cart-page-client.tsx", SUMMARY = "components/cart-summary.tsx", FORM = "components/checkout-form.tsx", PICKER = "components/delivery-location-picker.tsx", PAGE = "app/(customer)/checkout/page.tsx";
/** The only files this task may change. The map picker is used by the checkout alone. */
const ALLOWED = [CART, SUMMARY, FORM, PICKER, PAGE, "scripts/design-pro-1-phase-3.test.ts", "scripts/design-t6.test.ts"];

const git = (...args: string[]) => execFileSync("git", ["-c", "core.quotepath=off", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 32 * 1024 * 1024 }).replace(/\r\n/g, "\n");
const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
/** The commits of this task (newest first); empty before the first one (then the working tree is compared). */
const COMMITS = lines(git("log", "--format=%H", "--grep=^DESIGN-PRO-1 phase 3", `${BASE}..HEAD`));
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const before = (path: string) => git("show", `${BASE}:${path}`), after = (path: string) => (COMMITS[0] ? git("show", `${COMMITS[0]}:${path}`) : read(path));

/** The source without class names and JSX comments: what is left is behaviour, data and visible text. */
function withoutLook(source: string): string {
  let out = "", at = 0;
  const text = source.replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  for (const match of text.matchAll(/\s(?:className|mapClassName)\s*=\s*/g)) {
    if (match.index < at) continue;
    let end = match.index + match[0].length;
    if (text[end] === '"') end = text.indexOf('"', end + 1) + 1;
    else { let depth = 0; do { if (text[end] === "{") depth += 1; if (text[end] === "}") depth -= 1; end += 1; } while (depth > 0); }
    out += text.slice(at, match.index); at = end;
  }
  return (out + text.slice(at)).replace(/\s+/g, " ").replace(/> </g, "><");
}

test("guard: only the allowed display files are changed; no money, order, payment, API or database file", () => {
  const onBranch = git("rev-parse", "--abbrev-ref", "HEAD").trim() === BRANCH;
  const changed = new Set(COMMITS.flatMap((commit) => lines(git("show", "--format=", "--name-only", commit))));
  // On the task's own branch everything counts, also work that is not committed yet.
  if (onBranch || !COMMITS.length) for (const path of [...lines(git("diff", "--name-only", BASE)), ...lines(git("ls-files", "--others", "--exclude-standard")).filter((path) => !/^(release-output|docs)\//.test(path))]) changed.add(path);
  assert.ok(changed.size > 0);
  assert.deepEqual([...changed].filter((path) => !ALLOWED.includes(path)), [], "a file outside the allowed list was changed");
  for (const path of changed) assert.doesNotMatch(path, /^(lib|prisma|app\/api|app\/admin|app\/vendor)\/|^package|^\.env|payment|epoint|order/i, path);
});

test("guard: the checkout form, its summary, its page and the map picker differ from main in class names only", () => {
  // The two new constants hold class names and nothing else.
  const form = after(FORM).replace(/\/\/ DESIGN-PRO-1 phase 3 \(look only\)[^\n]*\nconst stepBox="[^"\n]*";\nconst stepTitle="[^"\n]*";\n/, "").replace('fieldLabel="grid content-start ', 'fieldLabel="grid ');
  assert.equal(withoutLook(form), withoutLook(before(FORM)));
  for (const path of [SUMMARY, PAGE]) assert.equal(withoutLook(after(path)), withoutLook(before(path)), path);
  const map = (text: string) => withoutLook(text.replace(/mapClassName = "[^"]*"/, 'mapClassName = ""'));
  assert.equal(map(after(PICKER)), map(before(PICKER)));
});

test("guard: the cart keeps its code; on phones the quantity row spans the card and also holds the line total", () => {
  const code = (text: string) => text.slice(text.indexOf("export function CartPageClient"), text.indexOf("  // Loading: the same heading"));
  assert.ok(code(before(CART)).length > 2500); assert.equal(code(after(CART)), code(before(CART)), "loading, totals, limits, update and remove");
  const head = (text: string) => text.slice(0, text.indexOf("export function CartPageClient")).replace(/const CART_PAGE = "[^"]*";/, "");
  assert.equal(head(after(CART)), head(before(CART)));
  // The same elements, texts, amounts and handlers. Two moves only: the phone's quantity row left the text column (it stands
  // under the photo), and the phone's line total stands at the end of that row.
  const total = "<p>Cəmi: {money(current * item.quantity)}</p>", one = (text: string) => withoutLook(text.slice(text.indexOf("  // Loading: the same heading"))).replace(/CART_PAGE/g, "");
  const [old, now] = [one(before(CART)), one(after(CART))];
  assert.equal(old.split(total).length, 2); assert.equal(now.split(total).length, 2);
  const controls = "<QuantityControl item={item} available={available} busy={busy === item.id} onUpdate={update}/><RemoveButton item={item} busy={busy === item.id} onUpdate={update}/>";
  assert.equal(old.split(`<div>${controls}</div></div>`).length, 2);
  assert.equal(now, old.replace(total, "").replace(`<div>${controls}</div></div>`, `</div><div>${controls}${total}</div>`));
});

test("look: red only for a discounted price, prices never break, one thin frame per store", () => {
  const cart = read(CART), form = read(FORM);
  assert.match(cart, /current < original \? "text-sale" : "text-fg"/); assert.match(form, /item\.basePrice>item\.unitPrice\?"text-sale":"text-fg"/);
  assert.equal((cart + form + read(SUMMARY)).match(/text-sale|bg-sale/g)?.length, 2, "nowhere else");
  assert.ok((cart.match(/whitespace-nowrap/g)?.length ?? 0) >= 6); assert.match(form, /shrink-0 whitespace-nowrap text-right/);
  assert.equal(cart.match(/<section key=\{group\.store\.id\} data-cart-store="" className="overflow-hidden rounded-card border border-line bg-white">/g)?.length, 1);
});

test("look: the summary stays in view on laptops, and a blocked main button is readable on both pages", () => {
  // DESIGN-POLISH-4: SummaryColumn keeps it in view, only when all of it fits (scripts/design-polish-4.test.ts).
  for (const path of [CART, FORM]) assert.match(read(path), /<SummaryColumn className="[^"]*">/, path);
  assert.match(read(CART), /aria-disabled:text-fg-secondary aria-disabled:!opacity-100/); assert.match(read(FORM), /disabled:text-fg-secondary disabled:!opacity-100/);
});

test("look: the map frame has the map's own height, so its taller loading picture cannot move the page", () => {
  assert.match(read(PICKER), /<div className=\{`mt-3 overflow-hidden rounded-card \$\{mapClassName\}`\}><InteractiveMap [^\n]*className=\{mapClassName\}/);
});
