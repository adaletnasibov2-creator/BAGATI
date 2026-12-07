/**
 * PHOTOS-VIEW-1: the calculations of the large photo viewer (components/photo-viewer.tsx). Pure: no React, no DOM.
 * A point is measured from the middle of the stage, in CSS pixels; a view moves the photo by x / y and then scales it
 * around its own middle.
 */
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type View = { scale: number; x: number; y: number };

export const FIT: View = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 4;
/** Double tap, click. */
export const TAP_SCALE = 2.5;
/** The + and - buttons and keys. */
export const STEP_SCALE = 1.5;
/** A finger or mouse that moved less than this has tapped, not dragged. */
export const TAP_MOVE = 8;
export const SWIPE_MOVE = 50;

/** The size of the whole photo inside the stage (object-fit: contain). */
export function fittedSize(photo: Size | null, stage: Size): Size {
  if (!photo || photo.width <= 0 || photo.height <= 0) return stage;
  const ratio = Math.min(stage.width / photo.width, stage.height / photo.height);
  return { width: photo.width * ratio, height: photo.height * ratio };
}

/** Scale 1-4; the photo can be moved only as far as its own edges, so it never leaves the screen. */
export function clampView(view: View, fitted: Size, stage: Size): View {
  const scale = Math.min(MAX_SCALE, Math.max(1, view.scale));
  if (scale === 1) return FIT;
  const limit = (value: number, photo: number, room: number) => {
    const most = Math.max(0, (photo * scale - room) / 2);
    return Math.min(most, Math.max(-most, value));
  };
  return { scale, x: limit(view.x, fitted.width, stage.width), y: limit(view.y, fitted.height, stage.height) };
}

/** Zoom so that the part of the photo under `from` is under `to` afterwards (one point for wheel, click and double tap). */
export function zoomAt(view: View, scale: number, from: Point, fitted: Size, stage: Size, to: Point = from): View {
  const next = Math.min(MAX_SCALE, Math.max(1, scale)), factor = next / view.scale;
  return clampView({ scale: next, x: to.x - (from.x - view.x) * factor, y: to.y - (from.y - view.y) * factor }, fitted, stage);
}

/** Double tap and click: close up at that point, and back. */
export function toggleZoom(view: View, point: Point, fitted: Size, stage: Size): View {
  return view.scale > 1 ? FIT : zoomAt(view, TAP_SCALE, point, fitted, stage);
}

export function insidePhoto(point: Point, view: View, fitted: Size): boolean {
  return Math.abs(point.x - view.x) <= (fitted.width * view.scale) / 2 && Math.abs(point.y - view.y) <= (fitted.height * view.scale) / 2;
}

/** A finger that moved far enough, and more sideways than up or down: 1 = next photo, -1 = previous, 0 = no swipe. */
export function swipeStep(move: Point): -1 | 0 | 1 {
  if (Math.abs(move.x) < SWIPE_MOVE || Math.abs(move.x) <= Math.abs(move.y)) return 0;
  return move.x < 0 ? 1 : -1;
}

/** After the last photo comes the first one. */
export function wrapIndex(index: number, total: number): number {
  return total > 0 ? ((index % total) + total) % total : 0;
}

/** The next and the previous photo (not the open one, nothing twice), to be loaded in advance. */
export function neighbours(photos: readonly string[], index: number): string[] {
  const around = [photos[wrapIndex(index + 1, photos.length)], photos[wrapIndex(index - 1, photos.length)]];
  return [...new Set(around)].filter((url) => url && url !== photos[index]);
}
