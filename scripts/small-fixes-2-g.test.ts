/**
 * SMALL-FIXES-2 (G): lighter list pages without changing the look.
 * - Admin tables: the long row / cell utility lists live once in app/globals.css (.admin-dt-row / .admin-dt-cell, the same
 *   utilities through @apply), not on every cell of the HTML and of the page data.
 * - Product card photos: no blur placeholder (it was the frame's own colour, written as inline style on every photo).
 * - Store cards: a client component like ProductCard, so the page data carries plain props, not each card's markup.
 * - Left as they are, on purpose: the customer footer (it prints the year with new Date(): a browser-drawn footer could
 *   disagree with the server around New Year), page sizes, caches, the /stores transaction and the filter markup.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataTable } from "../components/admin-ui/data-table";

(globalThis as { React?: unknown }).React = React;
const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8").replace(/\r\n/g, "\n");
const ROW = "align-top transition-colors md:hover:bg-surface-page max-md:block max-md:rounded-card max-md:border max-md:border-line max-md:bg-white max-md:p-4 max-md:shadow-subtle motion-reduce:transition-none";
const CELL = "px-4 py-3.5 max-md:flex max-md:min-w-0 max-md:items-start max-md:justify-between max-md:gap-4 max-md:border-b max-md:border-line max-md:px-0 max-md:py-2 max-md:text-right max-md:last:border-b-0 max-md:before:shrink-0 max-md:before:text-left max-md:before:text-xs max-md:before:font-medium max-md:before:uppercase max-md:before:tracking-wide max-md:before:text-fg-secondary max-md:before:content-[attr(data-label)]";

test("(G) admin table: exactly the old utilities, once in the CSS; each row/cell carries one short class", () => {
  const css = read("app/globals.css");
  assert.ok(css.includes(`  .admin-dt-row { @apply ${ROW}; }\n`));
  assert.ok(css.includes(`  .admin-dt-cell { @apply ${CELL}; }\n`));
  const source = read("components/admin-ui/data-table.tsx");
  assert.ok(!source.includes(ROW) && !source.includes(CELL));
  const html = renderToStaticMarkup(createElement(DataTable<{ id: string; a: string; n: string }>, {
    rows: [{ id: "1", a: "x", n: "1" }], rowKey: (row) => row.id, columns: [{ label: "A", cell: (row) => row.a }, { label: "N", cell: (row) => row.n, numeric: true }],
  }));
  assert.match(html, /<tr class="admin-dt-row">/);
  assert.match(html, /<td data-label="A" class="admin-dt-cell"><div class="min-w-0 max-md:break-words">x<\/div><\/td><td data-label="N" class="admin-dt-cell md:text-right md:tabular-nums"><div class="min-w-0 max-md:break-words">1<\/div><\/td>/);
});

test("(G) product photos: no blur placeholder; the frame keeps the same colour", () => {
  const image = read("components/product-card-image.tsx");
  assert.doesNotMatch(image, /placeholder=|blurDataURL/);
  assert.match(read("components/product-card.tsx"), /className="relative block aspect-square overflow-hidden rounded-card bg-surface-sunken /);
  assert.match(read("tailwind.config.ts"), /sunken: "var\(--bagati-section\)"/);
  assert.match(read("app/globals.css"), /--bagati-section: #eef3f0;/);
});

test("(G) store card is a client component; every caller passes plain data", () => {
  assert.match(read("components/store-card.tsx"), /^"use client";/);
  for (const call of read("app/(customer)/stores/page.tsx").match(/<StoreCard\b[\s\S]*?\/>/g) ?? []) {
    assert.doesNotMatch(call, /\b\w+=\{\s*(?:async\s*)?(?:\([^()]*\)|\w+)\s*=>/, "no function prop");
    assert.doesNotMatch(call, /\b\w+=\{\s*</, "no element prop");
  }
  // The footer stays a server component (it prints the year).
  const footer = read("components/customer-footer.tsx");
  assert.doesNotMatch(footer, /^"use client";/);
  assert.match(footer, /new Date\(\)\.getFullYear\(\)/);
});
