"use client";

import { useEffect, useRef, type RefObject } from "react";
import { edgeScroll, HOLD_MOVE, HOLD_MS, MOUSE_MOVE, nearestPlace, placeAfterMove, type Place } from "@/lib/photo-drag";

type Options = {
  /** The dragging begins (an open question on a card is taken back). */
  onStart: () => void;
  /** The photo was let go at another place. `url` is the photo itself, whatever happened to the list meanwhile. */
  onDrop: (url: string, from: number, to: number) => void;
};
type Drag = {
  pointer: number; photo: HTMLElement; list: HTMLElement; url: string; from: number; to: number;
  /** Set when the dragging really began. Places are measured from the corner of the list, so a line that appears above it (a finished upload) changes nothing. */
  tiles: HTMLElement[] | null; places: Place[]; begin: { x: number; y: number }; now: { x: number; y: number }; hold: number; frame: number;
};

/**
 * PHOTOS-VIEW-1 stage C, commit 7: drag a photo to another place, with the mouse (press and move) or a finger (press, hold,
 * then move; a short touch still scrolls the page or opens the photo). `box` holds a [data-photo-list] with
 * [data-photo-slot] elements, each with its photo button [data-photo-open].
 * While dragging only styles change: the list of the form is changed once, by `onDrop`. Esc, a lost finger, a second finger
 * or a drop far away leave everything as it was. The arrow buttons stay for the keyboard and the screen reader.
 */
export function usePhotoDrag(box: RefObject<HTMLElement | null>, options: Options) {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    let drag: Drag | null = null;
    /** The click that follows a drag must not open the photo. */
    let skipClick = false;

    const inList = (point: { x: number; y: number }) => { const corner = drag!.list.getBoundingClientRect(); return { x: point.x - corner.left, y: point.y - corner.top }; };
    const draw = () => {
      if (!drag?.tiles) return;
      const { tiles, places, from } = drag, at = inList(drag.now), nearest = nearestPlace(at, places);
      drag.to = nearest < 0 ? from : nearest;
      for (const [index, tile] of tiles.entries()) {
        if (index === from) { tile.style.transform = `translate(${at.x - drag.begin.x}px, ${at.y - drag.begin.y}px) scale(1.04)`; continue; }
        const place = places[placeAfterMove(index, from, drag.to)];
        tile.style.transform = `translate(${place.left - places[index].left}px, ${place.top - places[index].top}px)`;
      }
    };
    const begin = () => {
      if (!drag) return;
      const tiles = [...drag.list.querySelectorAll<HTMLElement>("[data-photo-slot]")], corner = drag.list.getBoundingClientRect();
      if (tiles.length < 2 || !tiles[drag.from]?.contains(drag.photo)) { end(false); return; }
      drag.places = tiles.map((tile) => { const { left, top, width, height } = tile.getBoundingClientRect(); return { left: left - corner.left, top: top - corner.top, width, height }; });
      drag.begin = inList(drag.now);
      drag.tiles = tiles;
      for (const [index, tile] of tiles.entries()) Object.assign(tile.style, index === drag.from ? { zIndex: "20", position: "relative", opacity: "0.9", cursor: "grabbing" } : { transition: "transform 150ms" });
      drag.photo.style.cursor = "grabbing";
      tiles[drag.from].dataset.dragging = "";
      latest.current.onStart();
      const step = () => {
        if (!drag) return;
        const speed = edgeScroll(drag.now.y, window.innerHeight);
        // Directly: the site scrolls smoothly, and a new animation in every frame would lag and go on after the drop.
        if (speed) { window.scrollBy({ top: speed, behavior: "instant" }); draw(); }
        drag.frame = requestAnimationFrame(step);
      };
      drag.frame = requestAnimationFrame(step);
      draw();
    };
    const end = (drop: boolean) => {
      const done = drag;
      if (!done) return;
      drag = null;
      window.clearTimeout(done.hold);
      cancelAnimationFrame(done.frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      if (!done.tiles) return;
      skipClick = true;
      window.setTimeout(() => { skipClick = false; }, 350);
      for (const tile of done.tiles) { for (const name of ["transform", "transition", "z-index", "position", "opacity", "cursor"]) tile.style.removeProperty(name); delete tile.dataset.dragging; }
      done.photo.style.removeProperty("cursor");
      if (drop && done.to !== done.from) latest.current.onDrop(done.url, done.from, done.to);
    };
    const onMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      const moved = Math.hypot(event.clientX - drag.now.x, event.clientY - drag.now.y);
      if (!drag.tiles) {
        if (event.pointerType === "mouse") { if (moved < MOUSE_MOVE) return; begin(); if (!drag) return; }
        else { if (moved > HOLD_MOVE) end(false); return; }
      }
      drag.now = { x: event.clientX, y: event.clientY };
      draw();
    };
    const onUp = (event: PointerEvent) => { if (drag && event.pointerId === drag.pointer) { if (drag.tiles) { drag.now = { x: event.clientX, y: event.clientY }; draw(); } end(true); } };
    const onCancel = (event: PointerEvent) => { if (drag && event.pointerId === drag.pointer) end(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && drag?.tiles) { event.preventDefault(); event.stopPropagation(); end(false); } };
    const onDown = (event: PointerEvent) => {
      skipClick = false;
      if (drag) { end(false); return; }
      const photo = (event.target as HTMLElement).closest<HTMLElement>("[data-photo-open]"), list = photo?.closest<HTMLElement>("[data-photo-list]"), slot = photo?.closest<HTMLElement>("[data-photo-slot]");
      if (!photo || !list || !slot || event.button !== 0 || !event.isPrimary) return;
      const point = { x: event.clientX, y: event.clientY };
      const from = [...list.querySelectorAll("[data-photo-slot]")].indexOf(slot);
      drag = { pointer: event.pointerId, photo, list, url: photo.dataset.photoOpen ?? "", from, to: from, tiles: null, places: [], begin: point, now: point, hold: 0, frame: 0 };
      if (event.pointerType !== "mouse") drag.hold = window.setTimeout(begin, HOLD_MS);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKey, true);
    };
    // The finger drags the photo now, not the page. The listener must be there before the touch begins.
    const onTouchMove = (event: TouchEvent) => { if (drag?.tiles && event.cancelable) event.preventDefault(); };
    const onClick = (event: MouseEvent) => { if (!skipClick) return; skipClick = false; event.preventDefault(); event.stopPropagation(); };
    // The phone's own menu for a held picture, and the computer's own picture dragging.
    const onMenu = (event: Event) => { if (drag && (drag.tiles || drag.hold)) event.preventDefault(); };
    const onNativeDrag = (event: Event) => { if ((event.target as HTMLElement).closest?.("[data-photo-open]")) event.preventDefault(); };
    root.addEventListener("pointerdown", onDown);
    root.addEventListener("touchmove", onTouchMove, { passive: false });
    root.addEventListener("click", onClick, true);
    root.addEventListener("contextmenu", onMenu);
    root.addEventListener("dragstart", onNativeDrag);
    return () => {
      end(false);
      root.removeEventListener("pointerdown", onDown);
      root.removeEventListener("touchmove", onTouchMove);
      root.removeEventListener("click", onClick, true);
      root.removeEventListener("contextmenu", onMenu);
      root.removeEventListener("dragstart", onNativeDrag);
    };
  }, [box]);
}
