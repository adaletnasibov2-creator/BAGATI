/**
 * PHOTOS-VIEW-1 F2: the buyer's page scrolls again when the gallery goes away with its large photo open (phone Back, another
 * page). There is no DOM here: the component runs once with stand-in hooks, and its own open button, close event and
 * clean-up are called. The real Back button is checked in a browser.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import ProductGallery from "../components/product-gallery";

// tsx compiles the component's JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;

type Element = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  return [node as Element, ...elements((node as Element).props.children)];
}

/** One mounted gallery: what the buyer does with it, and `leave` = React removes it. */
function mountGallery() {
  const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const effects: (() => void | (() => void))[] = [], before = internals.H;
  internals.H = {
    useState: (first: unknown) => [first, () => {}],
    useRef: (first: unknown) => ({ current: first }),
    useLayoutEffect: (effect: () => void) => { effects.push(effect); },
  };
  let all: Element[];
  try { all = elements(ProductGallery({ images: ["/a.webp", "/b.webp"], name: "Üzük" })); } finally { internals.H = before; }
  const dialog = all.find((item) => item.type === "dialog")!, photo = all.find((item) => item.type === "button" && String(item.props.className).includes("cursor-zoom-in"))!;
  const element = { open: false, showModal() { this.open = true; }, close() { this.open = false; (dialog.props.onClose as () => void)(); } };
  (dialog.props.ref as { current: unknown }).current = element;
  const cleanups = effects.map((effect) => effect());
  return {
    open: photo.props.onClick as () => void,
    close: () => element.close(),
    // React empties the refs of a removed component; the browser sends no close event for a removed dialog.
    leave: () => { (dialog.props.ref as { current: unknown }).current = null; for (const cleanup of cleanups) cleanup?.(); },
  };
}

const style = { overflow: "" };
(globalThis as { document?: unknown }).document = { documentElement: { style } };

test("the gallery goes away with the photo open: the page scrolls again", () => {
  style.overflow = "";
  const gallery = mountGallery();
  gallery.open();
  assert.equal(style.overflow, "hidden", "locked while the photo is open");
  gallery.leave();
  assert.equal(style.overflow, "");
});

test("closing the photo works as before; leaving after that changes nothing", () => {
  style.overflow = "";
  const gallery = mountGallery();
  gallery.open();
  gallery.close();
  assert.equal(style.overflow, "");
  style.overflow = "hidden"; // the phone menu is open now
  gallery.leave();
  assert.equal(style.overflow, "hidden", "the menu's own lock is not touched");
});

test("a gallery whose photo was never opened does not touch the page", () => {
  style.overflow = "hidden";
  mountGallery().leave();
  assert.equal(style.overflow, "hidden");
});
