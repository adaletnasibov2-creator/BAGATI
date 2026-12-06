import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CatalogSizeFilter } from "@/components/catalog-size-filter";
import { CATALOG_SIZE_TEXTS } from "@/lib/catalog-filters";

// tsx compiles the component's JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const render = (offered: string[], chosen: string[] = []) => renderToStaticMarkup(createElement(CatalogSizeFilter, { offered, chosen }));

test("approved texts exactly: F1, F3, F5", () => {
  assert.equal(CATALOG_SIZE_TEXTS.legend, "Ölçü");
  assert.equal(CATALOG_SIZE_TEXTS.chip("M, XL"), "Ölçü: M, XL");
  assert.equal(CATALOG_SIZE_TEXTS.hint, "Yalnız stokda olan ölçülər göstərilir.");
  assert.deepEqual(Object.keys(CATALOG_SIZE_TEXTS), ["legend", "chip", "hint"], "D11: no colour text");
});

test("markup: fieldset with legend and hint; one native checkbox 'size' per offered size, with its key as value", () => {
  const html = render(["s", "xl", "38", "tek olcu"], ["xl"]);
  assert.match(html, /^<fieldset data-catalog-size-filter="" aria-describedby="catalog-size-hint"[^>]*><legend[^>]*>Ölçü<\/legend>/);
  const boxes = [...html.matchAll(/<input type="checkbox"([^>]*)\/>/g)].map((match) => match[1]);
  assert.deepEqual(boxes.map((box) => /value="([^"]*)"/.exec(box)?.[1]), ["s", "xl", "38", "tek olcu"]);
  assert.ok(boxes.every((box) => / name="size"/.test(box)));
  assert.deepEqual(boxes.map((box) => / checked=""/.test(box)), [false, true, false, false]);
  assert.deepEqual([...html.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((match) => match[1]), ["S", "XL", "38", "Tək ölçü"]);
  assert.match(html, /<p id="catalog-size-hint"[^>]*>Yalnız stokda olan ölçülər göstərilir\.<\/p><\/fieldset>$/);
});

test("chips: 44 px touch size, wrapping, filled when checked, visible keyboard focus; nothing without sizes", () => {
  const html = render(["m"]);
  for (const name of ["min-h-11", "min-w-11", "peer-checked:bg-primary", "peer-checked:text-white", "peer-focus-visible:outline-2"]) assert.ok(html.includes(name), name);
  assert.match(html, /class="flex flex-wrap gap-2"/);
  assert.match(html, /class="peer sr-only"/);
  assert.equal(render([]), "");
});

test("page: inside the one GET form and the native panel, only when the category has the filter; the chips need no script of their own, no colour filter", () => {
  const page = read("app/(customer)/products/(list)/page.tsx");
  const form = page.slice(page.indexOf('<form action="/products"'), page.indexOf("</form>"));
  const panel = form.slice(form.indexOf('data-catalog-filter-panel=""'), form.indexOf("</details>"));
  assert.match(panel, /\{offeredSizes && <CatalogSizeFilter offered=\{offeredSizes\} chosen=\{chosenSizes\}\/>\}/);
  assert.equal(page.split("<CatalogSizeFilter").length - 1, 1);
  assert.doesNotMatch(read("components/catalog-size-filter.tsx"), /"use client"|onChange|onClick|useState/);
  assert.doesNotMatch(page, /colour|colourKey|Rəng/);
});
