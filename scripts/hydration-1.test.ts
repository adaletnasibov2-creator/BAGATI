/**
 * HYDRATION-1 (CLEANUP-2, December): React error #418 on full loads of the customer pages. The cause and the rule are in
 * components/page-main.tsx: a layout next to an error.tsx must not put its page directly inside an HTML element.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import React, { createElement as h, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PageMain } from "../components/page-main";

(globalThis as { React?: typeof React }).React = React;
const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const layouts = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((name) => {
  const path = `${dir}/${name}`;
  return statSync(join(root, path)).isDirectory() ? layouts(path) : name === "layout.tsx" ? [path] : [];
});

test("PageMain: the HTML is exactly the <main> it replaces", () => {
  const page = h("p", null, "Səhifə");
  assert.equal(renderToStaticMarkup(h(PageMain, { className: "min-h-[55vh]", children: page })), renderToStaticMarkup(h("main", { className: "min-h-[55vh]" }, page)));
});

test("PageMain: <main>'s only direct child is a component, and that component returns the page itself", () => {
  const page = h("p", null, "Səhifə");
  const main = PageMain({ children: page }) as ReactElement<{ children: ReactNode }>;
  assert.equal(main.type, "main");
  const slot = main.props.children;
  assert.ok(isValidElement<{ children: ReactNode }>(slot));
  assert.equal(typeof slot.type, "function", "a component: React may start it again without losing its place in the HTML");
  assert.equal((slot.type as (props: { children: ReactNode }) => ReactNode)(slot.props), page);
  assert.match(read("components/page-main.tsx"), /^"use client";\n/, "<main> and the slot are made in the browser code, never sent as a separate server row");
});

test("no layout that has an error.tsx next to it puts {children} directly inside an HTML element (<body> is safe)", () => {
  const all = layouts("app"), withError = all.filter((path) => existsSync(join(root, dirname(path), "error.tsx")));
  assert.deepEqual(withError.sort(), ["app/(customer)/layout.tsx", "app/layout.tsx"]);
  for (const path of withError) {
    const parents = [...read(path).matchAll(/<([\w.]+)(?:\s[^<>]*)?>(?:<[^<>]*\/>)*\{children\}/g)].map((match) => match[1]);
    assert.equal(parents.length, 1, `${path}: one place for the page`);
    // React finds <body> again by itself (document.body), so a restart of <body> keeps its place.
    assert.ok(parents[0] === "body" || /^[A-Z]/.test(parents[0]), `${path}: {children} is directly inside <${parents[0]}>`);
  }
  assert.match(read("app/(customer)/layout.tsx"), /<PageMain className="min-h-\[55vh\]">\{children\}<\/PageMain>/);
});
