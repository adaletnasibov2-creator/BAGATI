/**
 * SMALL-FIXES-2 (H): on /payment/success and /payment/error the page behind is the same tint as the page box, so the
 * 12 px header gap after a jump to the top is no light strip. Only these two pages; the rest of the site keeps white.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");

test("(H) the tint rule is scoped to the payment return box; the public white rule and the box stay", () => {
  const css = read("app/globals.css");
  assert.match(css, /\nbody:has\(> \.bagati-public\) \{\n  background: var\(--bagati-white\);\n\}\n/);
  assert.match(css, /\nbody:has\(> \.bagati-public\):has\(\[data-payment-return\]\) \{\n  background: var\(--bagati-page\);\n\}\n/);
  assert.equal((css.match(/\[data-payment-return\]/g) ?? []).length, 1);
  // The tint is the box's own colour (bg-surface-page = --bagati-page) and the 12 px gap rule is unchanged.
  assert.match(read("components/payment-return-page.tsx"), /data-payment-return=\{kind\} className="grid min-h-\[60vh\] place-items-center bg-surface-page /);
  assert.match(css, /\.bagati-sticky-header\[data-scrolled="true"\] \{\n    margin-bottom: 12px;\n  \}/);
  for (const page of ["success", "error"]) assert.match(read(`app/(customer)/payment/${page}/page.tsx`), /<PaymentReturnPage kind="/);
});
