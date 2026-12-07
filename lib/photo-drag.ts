/**
 * PHOTOS-VIEW-1 stage C, commit 7: the calculations of dragging a photo to another place. Pure: no React, no DOM.
 */
export type Place = { left: number; top: number; width: number; height: number };
type Point = { x: number; y: number };

/** Press this long on a phone before the photo can be dragged (a shorter touch scrolls or opens). */
export const HOLD_MS = 300;
/** A finger that moved more than this before that is scrolling. */
export const HOLD_MOVE = 10;
/** A mouse that moved more than this with the button down is dragging, not clicking. */
export const MOUSE_MOVE = 6;
/** Dropped further than this from every photo: nothing changes. */
const FAR = 120;

/** The list with one entry taken out at `from` and put in at `to`: always the same entries, each exactly once. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.min(next.length, Math.max(0, to)), 0, item);
  return next;
}

/** Where the entry that is now at `index` would stand after the move (the others make room while dragging). */
export function placeAfterMove(index: number, from: number, to: number): number {
  if (index === from) return to;
  if (from < to && index > from && index <= to) return index - 1;
  if (to < from && index >= to && index < from) return index + 1;
  return index;
}

/** The place under the finger or nearest to it; -1 when it is far away from all of them. */
export function nearestPlace(point: Point, places: readonly Place[]): number {
  let best = -1, shortest = Infinity;
  for (const [index, { left, top, width, height }] of places.entries()) {
    const outside = Math.hypot(Math.max(left - point.x, 0, point.x - left - width), Math.max(top - point.y, 0, point.y - top - height));
    // Between two photos (or inside one): the nearer middle decides.
    const distance = outside * 1000 + Math.hypot(point.x - left - width / 2, point.y - top - height / 2);
    if (outside <= FAR && distance < shortest) { best = index; shortest = distance; }
  }
  return best;
}

/** How fast the page scrolls by itself near its upper and lower edge (px per frame; 0 in the middle). */
export function edgeScroll(y: number, screen: number): number {
  const zone = screen * 0.2;
  if (y < zone) return -Math.ceil(((zone - y) / zone) * 14);
  if (y > screen - zone) return Math.ceil(((y - screen + zone) / zone) * 14);
  return 0;
}
