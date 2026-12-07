"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, ImageOff, Minus, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cx, focusRingInverse } from "@/components/ui/cx";
import { FIT, fittedSize, clampView, insidePhoto, neighbours, STEP_SCALE, swipeStep, TAP_MOVE, toggleZoom, wrapIndex, zoomAt, type Point, type Size, type View } from "@/lib/photo-viewer";
import { PHOTOS_VIEW_TEXT as T } from "@/lib/photos-view-text";

type Props = {
  photos: string[];
  /** The photo to open with. */
  start: number;
  /** What these photos are (the name of the window for a screen reader). */
  label: string;
  onClose: () => void;
  /** Where the keyboard focus goes after closing: the opened photo, or what is there instead of it. */
  returnFocus: (openedUrl: string, openedIndex: number) => HTMLElement | null;
  /** Another photo is shown (arrow, swipe, key): the page behind can follow. */
  onShow?: (index: number) => void;
  /** In a form: make the open photo the main one, or remove it (asked first). Both change only the list of the form. */
  edit?: { makeMainLabel: string; onMakeMain: (index: number) => void; onRemove: (index: number) => void };
};

const round = cx("grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 text-white ring-1 ring-inset ring-white/25 transition-colors hover:bg-white/25 aria-disabled:opacity-40", focusRingInverse);
const wide = cx("inline-flex min-h-11 min-w-11 items-center justify-center rounded-full px-5 text-sm font-semibold transition-colors", focusRingInverse);
const plain = cx(wide, "bg-white/15 text-white ring-1 ring-inset ring-white/25 hover:bg-white/25"), danger = cx(wide, "bg-white text-danger hover:bg-danger-subtle");
const arrow = cx("absolute top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-white ring-1 ring-inset ring-white/50 transition-colors hover:bg-black/80", focusRingInverse);

/**
 * PHOTOS-VIEW-1: the one large photo viewer. Render it only while it is open. A native modal <dialog>: the focus stays
 * inside and the page behind is inert. It shows the stored file itself in a plain <img> (there is no smaller version).
 * - Arrows, swipe, left / right keys; pinch, double tap, wheel, click, + and - zoom; drag moves a zoomed photo.
 * - The close button, Esc, a click beside the photo and the Back button close it. Back: opening adds one history entry
 *   for the same page, so Back removes that entry (the photo) and never the page with its unsaved form.
 * - Whatever removes it (also a re-rendered form), the page scrolls again and the extra history entry is gone.
 */
export default function PhotoViewer({ photos, start, label, onClose, returnFocus, onShow, edit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), stage = useRef<HTMLDivElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const [chosen, setChosen] = useState(start);
  const index = Math.min(chosen, Math.max(0, photos.length - 1)), url = photos[index], many = photos.length > 1;
  const [view, setView] = useState<View>(FIT);
  const [swipe, setSwipe] = useState(0);
  const [moving, setMoving] = useState(false);
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [slow, setSlow] = useState(false);
  const broken = failed.includes(url), loaded = Boolean(sizes[url]);
  const latest = useRef({ onClose, returnFocus, view, natural: null as Size | null });
  latest.current = { onClose, returnFocus, view, natural: sizes[url] ?? null };

  useLayoutEffect(() => {
    const element = dialog.current, root = document.documentElement, overflow = root.style.overflow, opened = { url, index };
    element?.showModal();
    closeButton.current?.focus();
    root.style.overflow = "hidden";
    const entry = `${Date.now()}-${Math.random()}`;
    const isOurs = () => window.history.state?.photoViewer === entry;
    let added = false;
    // After this tick: React's development double run of effects must not add two entries.
    const timer = window.setTimeout(() => { window.history.pushState({ photoViewer: entry }, ""); added = true; }, 0);
    const onBack = () => { if (added && !isOurs()) latest.current.onClose(); };
    window.addEventListener("popstate", onBack);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("popstate", onBack);
      if (added && isOurs()) window.history.back();
      element?.close();
      root.style.overflow = overflow;
      const { returnFocus: target } = latest.current;
      requestAnimationFrame(() => target(opened.url, opened.index)?.focus());
    };
    // Once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Bu şəkil silinsin?" in the bottom bar: the focus goes to "Ləğv et", and back to "Sil" when it is taken back.
  const [asking, setAsking] = useState(false);
  const keepButton = useRef<HTMLButtonElement>(null), removeButton = useRef<HTMLButtonElement>(null);
  const ask = () => { setAsking(true); requestAnimationFrame(() => keepButton.current?.focus()); };
  const keep = () => { setAsking(false); requestAnimationFrame(() => removeButton.current?.focus()); };
  const makeMain = () => { edit?.onMakeMain(index); setView(FIT); setChosen(0); closeButton.current?.focus(); };
  const remove = () => { setAsking(false); setView(FIT); closeButton.current?.focus(); edit?.onRemove(index); };

  // Every photo starts whole. "Yüklənir…" only when it takes long.
  useEffect(() => {
    setView(FIT); setSwipe(0); setSlow(false);
    const timer = window.setTimeout(() => setSlow(true), 300);
    return () => window.clearTimeout(timer);
  }, [url]);
  // The neighbours are loaded only after the open photo, and not with the data saver on.
  const around = neighbours(photos, index).join("\n");
  useEffect(() => {
    const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
    if (!loaded || !around || connection?.saveData) return;
    for (const next of around.split("\n")) new Image().src = next;
  }, [loaded, around]);

  const room = (): Size => ({ width: stage.current?.clientWidth ?? 1, height: stage.current?.clientHeight ?? 1 });
  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const box = stage.current!.getBoundingClientRect();
    return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 };
  };
  const fitted = () => fittedSize(latest.current.natural, room());
  // The question belongs to the open photo: another photo takes it back.
  const go = (step: number) => { if (many && step) { setAsking(false); setView(FIT); const next = wrapIndex(index + step, photos.length); setChosen(next); onShow?.(next); } };
  const zoomBy = (factor: number) => setView((current) => zoomAt(current, current.scale * factor, { x: 0, y: 0 }, fitted(), room()));

  // React listens to the wheel passively; stopping the page's own zoom (Ctrl + wheel, touchpad) needs an active listener.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaMode === 1 ? event.deltaY * 30 : event.deltaY;
      const point = pointOf(event), factor = Math.exp(-Math.max(-200, Math.min(200, delta)) * (event.ctrlKey ? 0.01 : 0.003));
      setView((current) => zoomAt(current, current.scale * factor, point, fitted(), room()));
    };
    const onResize = () => setView((current) => clampView(current, fitted(), room()));
    // No scroll gesture either: after one, the phone takes a quick tap (on an arrow) as "stop scrolling" and drops it.
    const onTouchMove = (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); };
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("resize", onResize);
    return () => { element.removeEventListener("wheel", onWheel); element.removeEventListener("touchmove", onTouchMove); window.removeEventListener("resize", onResize); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fingers and mouse. `from` is the view and the place (one finger) or middle (two fingers) the movement began with.
  const pointers = useRef(new Map<number, Point>());
  const from = useRef<{ view: View; point: Point; distance: number } | null>(null);
  const moved = useRef(false), pinched = useRef(false), touch = useRef(false), lastTap = useRef<{ at: number; point: Point } | null>(null), closing = useRef(0);
  useEffect(() => () => window.clearTimeout(closing.current), []);
  const begin = () => {
    const all = [...pointers.current.values()];
    if (!all.length) { from.current = null; return; }
    const [a, b = a] = all;
    from.current = { view: latest.current.view, point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (pointers.current.size >= 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (!pointers.current.size) moved.current = false;
    touch.current = event.pointerType !== "mouse";
    pointers.current.set(event.pointerId, pointOf(event));
    if (pointers.current.size === 2) { moved.current = true; setSwipe(0); }
    setMoving(true);
    begin();
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId) || !from.current) return;
    pointers.current.set(event.pointerId, pointOf(event));
    const start = from.current, [a, b] = [...pointers.current.values()];
    if (b) {
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance = Math.hypot(a.x - b.x, a.y - b.y);
      setView(zoomAt(start.view, start.view.scale * (distance / Math.max(1, start.distance)), start.point, fitted(), room(), middle));
      return;
    }
    const move = { x: a.x - start.point.x, y: a.y - start.point.y };
    if (Math.hypot(move.x, move.y) >= TAP_MOVE) moved.current = true;
    if (!moved.current) return;
    if (start.view.scale > 1) setView(clampView({ ...start.view, x: start.view.x + move.x, y: start.view.y + move.y }, fitted(), room()));
    else if (many) setSwipe(move.x);
  }
  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId)) return;
    const point = pointers.current.get(event.pointerId)!, start = from.current, single = pointers.current.size === 1;
    pointers.current.delete(event.pointerId);
    if (single) {
      setMoving(false); setSwipe(0);
      // A whole photo only, and not the last finger of a pinch.
      if (event.type === "pointerup" && start && start.distance === 0 && start.view.scale === 1 && moved.current && !pinched.current) go(swipeStep({ x: point.x - start.point.x, y: point.y - start.point.y }));
      pinched.current = false;
    } else pinched.current = true;
    begin();
  }
  // Taps are read from the click, never from the lifted finger: a viewer closed before its click would let the click
  // through to the page behind.
  function onStageClick(event: MouseEvent<HTMLDivElement>) {
    if (moved.current) return;
    const point = pointOf(event), now = event.timeStamp, last = lastTap.current;
    const onPhoto = !broken && insidePhoto(point, latest.current.view, fitted());
    const toggle = () => setView((current) => toggleZoom(current, point, fitted(), room()));
    if (!touch.current) { if (onPhoto) toggle(); else if (latest.current.view.scale === 1) onClose(); return; }
    window.clearTimeout(closing.current);
    if (last && now - last.at < 320 && Math.hypot(point.x - last.point.x, point.y - last.point.y) < 40) { lastTap.current = null; if (!broken) toggle(); return; }
    lastTap.current = { at: now, point };
    if (!onPhoto && latest.current.view.scale === 1) closing.current = window.setTimeout(() => latest.current.onClose(), 330);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") { event.preventDefault(); go(event.key === "ArrowRight" ? 1 : -1); }
    else if (event.key === "+" || event.key === "=") { event.preventDefault(); zoomBy(STEP_SCALE); }
    else if (event.key === "-") { event.preventDefault(); zoomBy(1 / STEP_SCALE); }
  }

  if (!url) return null;
  return <dialog
    ref={dialog}
    data-photo-viewer=""
    aria-label={label}
    onCancel={(event) => { event.preventDefault(); if (asking) keep(); else onClose(); }}
    onClose={() => { if (dialog.current && !dialog.current.open) onClose(); }}
    onKeyDown={onKeyDown}
    // The viewer sits inside the product form: its clicks are not edits of the form.
    onClick={(event) => event.stopPropagation()}
    className="m-0 h-[100dvh] max-h-none w-screen max-w-none overflow-hidden overscroll-contain bg-black p-0 text-white backdrop:bg-black"
  >
    <div className="flex h-full w-full select-none flex-col pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <div className="flex shrink-0 items-center gap-2 p-2 sm:p-3">
        <span aria-live="polite" data-photo-counter="" className="mr-auto px-2 text-sm font-medium tabular-nums">{many && `${index + 1} / ${photos.length}`}</span>
        <button type="button" aria-label={T.zoomOut} aria-disabled={view.scale <= 1 || broken} onClick={() => zoomBy(1 / STEP_SCALE)} className={round}><Minus aria-hidden="true" size={20}/></button>
        <button type="button" aria-label={T.zoomIn} aria-disabled={view.scale >= 4 || broken} onClick={() => { if (!broken) zoomBy(STEP_SCALE); }} className={round}><Plus aria-hidden="true" size={20}/></button>
        <a href={url} target="_blank" rel="noopener noreferrer" aria-label={T.newTab} title={T.newTab} className={round}><ExternalLink aria-hidden="true" size={18}/></a>
        <button ref={closeButton} type="button" aria-label="Bağla" onClick={onClose} className={round}><X aria-hidden="true" size={22}/></button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={stage}
          data-photo-stage=""
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onClick={onStageClick}
          className={cx("absolute inset-0 touch-none overflow-hidden", broken ? "" : view.scale > 1 ? (moving ? "cursor-grabbing" : "cursor-zoom-out") : "cursor-zoom-in")}
        >
          {broken
            ? <p role="status" className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-sm"><ImageOff aria-hidden="true" size={32}/>{T.broken}</p>
            // eslint-disable-next-line @next/next/no-img-element -- the stored file itself, at its full size
            : <img
              key={url}
              src={url}
              alt={T.position(index + 1, photos.length)}
              draggable={false}
              onLoad={(event) => { const { naturalWidth: width, naturalHeight: height } = event.currentTarget; setSizes((current) => ({ ...current, [url]: { width, height } })); }}
              onError={() => setFailed((current) => [...current, url])}
              style={{ transform: `translate3d(${view.x + swipe}px, ${view.y}px, 0) scale(${view.scale})` }}
              className={cx("pointer-events-none h-full w-full object-contain [-webkit-touch-callout:none]", !moving && "transition-transform duration-150 motion-reduce:transition-none")}
            />}
          {!broken && !loaded && slow && <p role="status" className="pointer-events-none absolute inset-0 grid place-items-center text-sm">Yüklənir…</p>}
        </div>
        {many && <>
          <button type="button" aria-label="Əvvəlki şəkil" onClick={() => go(-1)} className={cx(arrow, "left-2 sm:left-4")}><ChevronLeft aria-hidden="true" size={24}/></button>
          <button type="button" aria-label="Növbəti şəkil" onClick={() => go(1)} className={cx(arrow, "right-2 sm:right-4")}><ChevronRight aria-hidden="true" size={24}/></button>
        </>}
      </div>
      {edit && <div data-photo-actions="" className="flex min-h-[60px] shrink-0 flex-wrap items-center justify-center gap-2 p-2 sm:p-3">
        {asking ? <>
          <p role="alert" className="px-2 text-sm font-semibold">{T.removeQuestion}</p>
          <button ref={keepButton} type="button" onClick={keep} className={plain}>Ləğv et</button>
          <button type="button" aria-label="Şəkli sil" onClick={remove} className={danger}>Sil</button>
        </> : <>
          {index === 0 ? <Badge tone="primary" size="md">Əsas şəkil</Badge> : <button type="button" onClick={makeMain} className={plain}>{edit.makeMainLabel}</button>}
          <button ref={removeButton} type="button" aria-label="Şəkli sil" onClick={ask} className={danger}>Sil</button>
        </>}
      </div>}
    </div>
  </dialog>;
}
