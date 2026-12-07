/**
 * PHOTOS-VIEW-1 F2: the buyer's page scrolls again when the gallery goes away with its large photo open (phone Back, another
 * page). There is no DOM here: the gallery and the shared viewer it opens (stage C) run with stand-in hooks, a stand-in
 * dialog and a stand-in browser history. The real Back button is checked in a browser.
 */
import assert from "node:assert/strict";
import test from "node:test";
import PhotoViewer from "../components/photo-viewer";
import ProductGallery from "../components/product-gallery";
import { mount, settle, type Element } from "./mount-component";

const style = { overflow: "" };
const listeners = new Set<() => void>();
const entries: ({ photoViewer?: string } | null)[] = [null];
const history = {
  get state() { return entries.at(-1) ?? null; },
  pushState: (state: { photoViewer?: string }) => { entries.push(state); },
  back: () => { entries.pop(); for (const listener of [...listeners]) listener(); },
};
Object.assign(globalThis, {
  document: { documentElement: { style } },
  requestAnimationFrame: () => 0,
  Image: class { src = ""; },
  window: {
    history, setTimeout, clearTimeout,
    addEventListener: (name: string, listener: () => void) => { if (name === "popstate") listeners.add(listener); },
    removeEventListener: (_name: string, listener: () => void) => { listeners.delete(listener); },
  },
});

/** One mounted gallery: what the buyer does with it, and `leave` = React removes it (with the viewer in it, if it is open). */
function mountGallery() {
  const gallery = mount(ProductGallery, { images: ["/a.webp", "/b.webp"], name: "Üzük" });
  const find = (match: (item: Element) => boolean) => gallery.all().find(match);
  let viewer: ReturnType<typeof mount> | null = null;
  const shown = () => find((item) => item.type === PhotoViewer);
  return {
    shown,
    /** The photo number the page itself shows. */
    selected: () => gallery.all().filter((item) => typeof item.props["aria-pressed"] === "boolean").findIndex((item) => item.props["aria-pressed"]),
    open: async () => {
      find((item) => item.type === "button" && String(item.props.className).includes("cursor-zoom-in"))!.props.onClick();
      await settle();
      const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
      viewer = mount(PhotoViewer, shown()!.props as Parameters<typeof PhotoViewer>[0], (all) => { const element = all.find((item) => item.type === "dialog"); if (element) element.props.ref.current = dialog; });
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
    press: (label: string) => { viewer!.all().find((item) => item.props["aria-label"] === label)!.props.onClick(); },
    /** React removes the viewer once the gallery no longer shows it. */
    sync: () => { if (viewer && !shown()) { viewer.unmount(); viewer = null; } },
    leave: () => { viewer?.unmount(); gallery.unmount(); },
  };
}

test("the gallery goes away with the photo open: the page scrolls again", async () => {
  style.overflow = "";
  const gallery = mountGallery();
  await gallery.open();
  assert.equal(style.overflow, "hidden", "locked while the photo is open");
  gallery.leave();
  assert.equal(style.overflow, "");
  assert.deepEqual([listeners.size, entries.length], [0, 1], "nothing of the viewer is left behind");
});

test("closing the photo works as before; leaving after that changes nothing", async () => {
  style.overflow = "";
  const gallery = mountGallery();
  await gallery.open();
  gallery.press("Bağla"); gallery.sync();
  assert.equal(gallery.shown(), undefined);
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

test("stage C: Back closes only the photo; the page shows the photo that was open last; no edit buttons for a buyer", async () => {
  style.overflow = "";
  const gallery = mountGallery();
  await gallery.open();
  assert.equal(entries.length, 2, "one history entry for the photo");
  assert.equal(gallery.shown()!.props.edit, undefined);
  assert.equal(gallery.shown()!.props.label, "Üzük");
  gallery.press("Növbəti şəkil");
  assert.equal(gallery.selected(), 1);
  history.back(); gallery.sync();
  assert.equal(gallery.shown(), undefined, "closed");
  assert.deepEqual([style.overflow, entries.length], ["", 1], "the product page itself stays");
  gallery.leave();
});
