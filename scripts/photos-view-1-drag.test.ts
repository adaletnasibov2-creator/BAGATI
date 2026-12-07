/**
 * PHOTOS-VIEW-1 stage C, commit 7: dragging photos. The order (lib/photo-drag.ts), the list during an upload
 * (lib/photo-upload.ts) and the drag itself (components/use-photo-drag.ts) on a stand-in page. Real fingers, the mouse and
 * scrolling are checked in a browser (stage C report).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { usePhotoDrag } from "../components/use-photo-drag";
import VendorImageUploader from "../components/vendor-image-uploader";
import { edgeScroll, HOLD_MS, moveItem, nearestPlace, placeAfterMove, type Place } from "../lib/photo-drag";
import { PhotoQueue, type SendResult } from "../lib/photo-upload";
import { PHOTOS_VIEW_TEXT } from "../lib/photos-view-text";
import { mount, settle } from "./mount-component";

const letters = ["a", "b", "c", "d", "e"];

test("text: exactly as approved (P14)", () => {
  assert.equal(PHOTOS_VIEW_TEXT.place(2, 5), "Şəklin yeri: 2 / 5");
});

test("order: from every place to every place; nothing is lost or doubled, the others keep their order", () => {
  assert.deepEqual(moveItem(letters, 0, 2), ["b", "c", "a", "d", "e"]);
  assert.deepEqual(moveItem(letters, 4, 0), ["e", "a", "b", "c", "d"]);
  assert.deepEqual(moveItem(letters, 1, 3), ["a", "c", "d", "b", "e"], "put in, not swapped");
  for (let from = 0; from < 5; from++) for (let to = 0; to < 5; to++) {
    const next = moveItem(letters, from, to);
    assert.deepEqual([...next].sort(), letters, `${from} -> ${to}: the same five`);
    assert.equal(next[to], letters[from]);
    assert.deepEqual(next.filter((letter) => letter !== letters[from]), letters.filter((letter) => letter !== letters[from]));
    // What is shown while dragging is what the list becomes.
    for (const [index, letter] of letters.entries()) assert.equal(next[placeAfterMove(index, from, to)], letter, `${from} -> ${to}: ${letter}`);
  }
  for (const [from, to] of [[-1, 2], [5, 2], [1.5, 2], [NaN, 0]]) assert.deepEqual(moveItem(letters, from, to), letters);
  assert.deepEqual(moveItem(letters, 1, 99), ["a", "c", "d", "e", "b"]);
  assert.deepEqual(moveItem(letters, 1, -5), ["b", "a", "c", "d", "e"]);
});

/** Two cards in a row on a phone, 145 px wide, 12 px apart, with their buttons 195 px high. */
const grid: Place[] = letters.map((_, index) => ({ left: (index % 2) * 157, top: Math.floor(index / 2) * 207, width: 145, height: 195 }));

test("the place under the finger; between two the nearer one; far away none", () => {
  assert.equal(nearestPlace({ x: 70, y: 70 }, grid), 0);
  assert.equal(nearestPlace({ x: 200, y: 250 }, grid), 3);
  assert.equal(nearestPlace({ x: 147, y: 90 }, grid), 0);
  assert.equal(nearestPlace({ x: 155, y: 90 }, grid), 1);
  assert.equal(nearestPlace({ x: 230, y: 500 }, grid), 4, "the empty place after the last photo");
  assert.equal(nearestPlace({ x: 70, y: -200 }, grid), -1);
  assert.equal(nearestPlace({ x: 900, y: 70 }, grid), -1);
  assert.equal(nearestPlace({ x: 0, y: 0 }, []), -1);
});

test("the page scrolls by itself only near its edges", () => {
  assert.ok(edgeScroll(10, 800) < 0 && edgeScroll(790, 800) > 0);
  assert.equal(edgeScroll(400, 800), 0);
  assert.ok(Math.abs(edgeScroll(-500, 800)) < 60);
});

function start(photos: string[]) {
  const ends: ((result: SendResult) => void)[] = [], heard: string[][] = [];
  const queue = new PhotoQueue(photos, { prepare: async (file) => ({ file, longest: 1600 }), send: () => new Promise((resolve) => { ends.push(resolve); }), makePreview: () => "blob:x", releasePreview: () => {}, onPhotos: (list) => { heard.push(list); }, onBusy: () => {} });
  return { queue, ends, heard, photos: () => queue.getState().photos };
}

test("list: a dropped photo during an upload: the finished photo joins the new order (F1)", async () => {
  const { queue, ends, heard, photos } = start(["/1", "/2", "/3", "/4"]);
  queue.add([new File(["x"], "n.jpg", { type: "image/jpeg" })]); await settle();
  assert.equal(queue.moveTo("/4", 3, 0), 0);
  ends[0]({ ok: true, url: "/new" }); await settle();
  assert.deepEqual(photos(), ["/4", "/1", "/2", "/3", "/new"]);
  assert.deepEqual(heard.at(-1), photos());
});

test("list: the upload ends, or a photo goes, while another is being dragged: the dragged photo itself moves", async () => {
  const { queue, ends, photos } = start(["/1", "/2", "/3"]);
  queue.add([new File(["x"], "n.jpg", { type: "image/jpeg" })]); await settle();
  ends[0]({ ok: true, url: "/new" }); await settle();
  assert.equal(queue.moveTo("/3", 2, 0), 0);
  assert.deepEqual(photos(), ["/3", "/1", "/2", "/new"]);
  queue.remove(0);
  assert.equal(queue.moveTo("/new", 3, 0), 0, "it stood at 3 when the dragging began and is at 2 now");
  assert.deepEqual(photos(), ["/new", "/1", "/2"]);
  assert.equal(queue.moveTo("/gone", 0, 2), null, "a photo that is not there any more changes nothing");
  assert.equal(queue.moveTo("/2", 2, 99), null);
  assert.deepEqual(photos(), ["/new", "/1", "/2"]);
});

test("list: the same photo twice stays twice", () => {
  const { queue, photos } = start(["/1", "/same", "/2", "/same"]);
  queue.moveTo("/same", 3, 0);
  assert.deepEqual(photos(), ["/same", "/1", "/same", "/2"]);
});

// ------------------------------------------------------------------------------------------- the drag itself
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a stand-in page: only the few members the drag uses
type Fake = any;
type Listener = (event: Fake) => void;
const target = () => { const all = new Map<string, Set<Listener>>(); return { all, addEventListener: (name: string, run: Listener) => { if (!all.has(name)) all.set(name, new Set()); all.get(name)!.add(run); }, removeEventListener: (name: string, run: Listener) => { all.get(name)?.delete(run); }, send: (name: string, event: object) => { for (const run of [...(all.get(name) ?? [])]) run(event); } }; };
const page = Object.assign(target(), { innerHeight: 800, setTimeout, clearTimeout, scrollBy: () => {} });
Object.assign(globalThis, { window: page, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} });

function dragPage() {
  const box = target(), styles = (): Fake => ({ removeProperty(this: Fake, name: string) { delete this[name.replace(/-(\w)/g, (_: string, letter: string) => letter.toUpperCase())]; } });
  let shift = 0; // how far the list has moved down on the page
  const list: Fake = { getBoundingClientRect: () => ({ left: 0, top: 100 + shift }), querySelectorAll: () => tiles };
  const tiles: Fake[] = letters.map((letter, index) => {
    const tile: Fake = { style: styles(), dataset: {}, getBoundingClientRect: () => ({ ...grid[index], top: grid[index].top + 100 + shift }), contains: (other: Fake) => other === tile.photo };
    tile.photo = { style: styles(), dataset: { photoOpen: `/${letter}` }, closest: (query: string) => (query === "[data-photo-open]" ? tile.photo : query === "[data-photo-list]" ? list : tile) };
    return tile;
  });
  const drops: unknown[] = [];
  let starts = 0;
  const component = mount(() => { usePhotoDrag({ current: box as unknown as HTMLElement }, { onStart: () => { starts += 1; }, onDrop: (...drop) => { drops.push(drop); } }); return null; }, {});
  const at = (index: number, pointerType: string, extra = {}) => ({ clientX: grid[index].left + 70, clientY: grid[index].top + 170 + shift, pointerId: 1, pointerType, button: 0, isPrimary: true, target: tiles[index].photo, ...extra });
  const click = () => { let opened = true; box.send("click", { preventDefault: () => {}, stopPropagation: () => { opened = false; } }); return opened; };
  return {
    box, tiles, drops, component, click, starts: () => starts, push: (by: number) => { shift += by; },
    down: (index: number, kind: string, extra = {}) => box.send("pointerdown", at(index, kind, extra)), move: (index: number, kind: string, extra = {}) => page.send("pointermove", at(index, kind, extra)), up: (index: number, kind: string, extra = {}) => page.send("pointerup", at(index, kind, extra)),
    clean: () => tiles.every((tile) => Object.keys(tile.style).join() === "removeProperty" && !("dragging" in tile.dataset)) && [...page.all.values()].every((all) => all.size === 0),
  };
}
const held = () => new Promise((resolve) => setTimeout(resolve, HOLD_MS + 30));

test("mouse: press, move, let go = moved once; the click after it does not open the photo; a plain click does", () => {
  const form = dragPage();
  form.down(0, "mouse"); form.move(3, "mouse");
  assert.match(form.tiles[0].style.transform, /^translate\(157px, 207px\) scale/);
  assert.equal(form.tiles[1].style.transform, "translate(-157px, 0px)", "the others make room");
  form.up(3, "mouse");
  assert.deepEqual(form.drops, [["/a", 0, 3]]);
  assert.equal(form.clean(), true, "no style and no listener is left");
  assert.equal(form.click(), false);
  form.down(1, "mouse"); form.up(1, "mouse");
  assert.equal(form.click(), true);
  assert.equal(form.drops.length, 1);
});

test("finger: press and hold, then move; without holding the page scrolls and nothing moves", async () => {
  const form = dragPage();
  const blocked = () => { let stopped = false; form.box.send("touchmove", { cancelable: true, preventDefault: () => { stopped = true; } }); return stopped; };
  form.down(4, "touch"); form.move(2, "touch");
  assert.equal(blocked(), false, "scrolling");
  await held(); form.up(0, "touch");
  assert.deepEqual([form.drops, form.starts(), form.clean()], [[], 0, true]);
  form.down(4, "touch"); await held();
  assert.equal(blocked(), true, "the finger drags the photo now, not the page");
  form.move(2, "touch"); form.move(0, "touch"); form.up(0, "touch");
  assert.deepEqual(form.drops, [["/e", 4, 0]]);
  assert.equal(form.clean(), true);
});

test("Esc, a lost finger, a second finger, a drop far away, the form goes away: nothing moves", async () => {
  const stop: Record<string, (form: ReturnType<typeof dragPage>) => void> = {
    escape: () => page.send("keydown", { key: "Escape", preventDefault: () => {}, stopPropagation: () => {} }),
    lost: () => page.send("pointercancel", { pointerId: 1 }),
    second: (form) => form.down(2, "touch", { pointerId: 2, isPrimary: false }),
    far: (form) => form.up(0, "mouse", { clientX: 2000, clientY: 3000 }),
    gone: (form) => form.component.unmount(),
  };
  for (const [name, run] of Object.entries(stop)) {
    const form = dragPage();
    form.down(0, "mouse"); form.move(3, "mouse"); run(form); form.up(3, "mouse");
    assert.deepEqual([form.drops, form.clean()], [[], true], name);
  }
  const right = dragPage();
  right.down(0, "mouse", { button: 2 }); right.move(3, "mouse"); right.up(3, "mouse");
  assert.deepEqual(right.drops, [], "the right button does not drag");
});

test("a line appears above the photos while dragging (a finished upload): the place under the finger still counts", () => {
  const form = dragPage();
  form.down(0, "mouse"); form.move(2, "mouse"); form.push(40); form.move(3, "mouse"); form.up(3, "mouse");
  assert.deepEqual(form.drops, [["/a", 0, 3]]);
});

test("every uploader can be dragged and keeps its arrows; the screen reader hears the place (P14)", () => {
  const urls = ["/1", "/2", "/3"];
  const cards = renderToStaticMarkup(createElement(VendorImageUploader, { storeId: "s", initialUrls: urls, coverAction: true })), line = renderToStaticMarkup(createElement(VendorImageUploader, { storeId: "s", name: null, initialUrls: urls, lineTitle: "Qara" }));
  for (const markup of [cards, line]) {
    assert.equal(markup.split("data-photo-list=").length - 1, 1);
    assert.equal(markup.split("data-photo-slot=").length - 1, 3);
    assert.match(markup, /<p aria-live="polite" data-photo-place="" class="sr-only"><\/p>/);
    assert.equal(markup.split('draggable="false"').length - 1, 3, "the browser's own picture dragging is off");
  }
  assert.equal(cards.split('aria-label="Şəkli sağa çək"').length - 1, 3);
  const uploader = mount(VendorImageUploader, { storeId: "s", initialUrls: urls });
  uploader.all().find((item) => item.props.url === "/1" && item.props.onMove)!.props.onMove(1);
  assert.equal(uploader.all().find((item) => "data-photo-place" in item.props)!.props.children, "Şəklin yeri: 2 / 3");
  assert.equal(uploader.all().find((item) => item.props.type === "hidden")!.props.value, "/2\n/1\n/3");
});
