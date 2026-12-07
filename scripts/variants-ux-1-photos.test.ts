/**
 * VARIANTS-UX-1 commit 3: the buttons of a photo tile. The sizes and the visible "Sil" are measured in a real browser
 * (report of stage A); these checks keep the markup that makes them so.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VendorImageUploader from "../components/vendor-image-uploader";

// tsx compiles the component's JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;

const render = (coverAction: boolean) => renderToStaticMarkup(createElement(VendorImageUploader, { storeId: "store-1", name: coverAction ? "images" : null, label: "Qara rəngin şəkilləri", initialUrls: ["/uploads/vendors/store-1/a.png", "/uploads/vendors/store-1/b.png"], coverAction }));
const classOf = (html: string, label: string) => [...html.matchAll(/<button([^>]*)>/g)].map((match) => match[1]).filter((button) => button.includes(`aria-label="${label}"`)).map((button) => /class="([^"]*)"/.exec(button)?.[1].split(" ") ?? []);

test("colour photos and product photos: every tile button is at least 44 x 44 px", () => {
  for (const coverAction of [false, true]) {
    const html = render(coverAction);
    for (const label of ["Şəkli sola çək", "Şəkli sağa çək", "Şəkli sil"]) {
      const buttons = classOf(html, label);
      assert.equal(buttons.length, 2, label);
      for (const names of buttons) assert.ok(names.includes("h-11") && names.includes("min-w-11"), `${label}: ${names.join(" ")}`);
    }
    assert.doesNotMatch(html, /\bh-8\b|\bmin-w-8\b/);
  }
});

test("a narrow tile wraps its buttons instead of cutting \"Sil\" off; \"Sil\" stays on the right", () => {
  for (const coverAction of [false, true]) {
    const html = render(coverAction);
    // PHOTOS-VIEW-1: the buttons are under the photo now; they still wrap.
    assert.equal(html.split('<div class="flex flex-wrap gap-0.5 sm:gap-1">').length - 1, 2);
    for (const names of classOf(html, "Şəkli sil")) assert.ok(names.includes("ml-auto"));
  }
});

test("colour photos: wide tiles in the half-width card; the product gallery keeps its columns", () => {
  // PHOTOS-VIEW-1: the list is named, so "Şəkil 1 / 2" says which photos these are.
  // Stage C: data-photo-list = the photos in it can be dragged.
  assert.match(render(false), /<ul aria-label="Qara rəngin şəkilləri" data-photo-list="" class="grid gap-3 grid-cols-2 sm:grid-cols-\[repeat\(auto-fill,minmax\(10rem,1fr\)\)\]">/);
  assert.match(render(true), /<ul aria-label="Qara rəngin şəkilləri" data-photo-list="" class="grid gap-3 grid-cols-2 min-\[480px\]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5">/);
});
