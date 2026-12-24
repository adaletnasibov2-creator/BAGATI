"use client";

/**
 * STORE-BANNER-FIT-1: the banner crop tool, shared by the seller panel and the admin store card. It opens after a
 * banner file is chosen and before anything is uploaded:
 * - a 2.4:1 frame = exactly the store page cover from 640 px up (STORE-COVER-1, T2 above it); the seller drags the
 *   picture (mouse or touch) and zooms (slider, or + / - keys; arrow keys move). The chosen part always fills the frame;
 * - the dashed box is the safe zone (lib/banner-crop.ts safeZone: the phone's middle 2/3, minus what the 520 px laptop
 *   limit trims); T3 under it says text belongs inside; the note says the logo covers the corner;
 * - a small 16:10 phone preview (T5) shows exactly what phones show;
 * - "Şəkli bütöv göstər" (letterbox): the whole picture, centred on a blurred copy of itself (no white bands);
 * - "Tətbiq et" draws the result on a canvas: one 2400 x 1000 JPEG on a solid background (transparent PNG areas
 *   become that colour, never black), handed to the caller, which uploads it through its existing route.
 * Pictures narrower than 1200 px are refused (T4). Only the newly chosen local file is used (no remote image in a
 * canvas). Texts: lib/banner-crop-text.ts and the existing "Tətbiq et", "Ləğv et", "Şəkil faylı oxunmadı".
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { buttonClass } from "@/components/ui/button";
import { BANNER_CROP_TEXT as TEXT } from "@/lib/banner-crop-text";
import {
  BANNER_BACKGROUND, BANNER_JPEG_QUALITY, BANNER_OUTPUT, BLUR_SAMPLE, MAX_ZOOM, backdropSource, clampCrop, drawArguments, initialCrop,
  isPictureTooSmall, keyCrop, mayLookBlurry, panCrop, phonePlacement, previewPlacement, safeZone, zoomCrop, type CropState, type ImageSize,
} from "@/lib/banner-crop";

const UNREADABLE = "Şəkil faylı oxunmadı";

type Props = {
  file: File;
  onCancel: () => void;
  /** The finished 2400 x 1000 JPEG. */
  onApply: (banner: File) => void;
  /** The picture could not be used (unreadable or too small); the tool is closed by the caller. */
  onError: (text: string) => void;
};

export default function BannerCropDialog({ file, onCancel, onApply, onError }: Props) {
  const titleId = useId(), instructionId = useId(), laptopId = useId(), phoneId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const callbacks = useRef({ onError });
  callbacks.current = { onError };
  const [src, setSrc] = useState<string | null>(null);
  const [size, setSize] = useState<ImageSize | null>(null);
  const [crop, setCrop] = useState<CropState>({ zoom: 1, centerX: 0, centerY: 0 });
  const [letterbox, setLetterbox] = useState(false);
  const [working, setWorking] = useState(false);

  // Read the chosen file locally (object URL); refuse a picture that is unreadable or narrower than 1200 px.
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    let alive = true;
    image.onload = () => {
      if (!alive) return;
      const natural = { width: image.naturalWidth, height: image.naturalHeight };
      if (isPictureTooSmall(natural)) { callbacks.current.onError(TEXT.tooSmallCover); return; }
      imageRef.current = image;
      setSize(natural);
      setCrop(initialCrop(natural));
      setSrc(url);
    };
    image.onerror = () => { if (alive) callbacks.current.onError(UNREADABLE); };
    image.src = url;
    return () => { alive = false; URL.revokeObjectURL(url); };
  }, [file]);

  useEffect(() => { if (size) frameRef.current?.focus(); }, [size]);

  const placement = size ? previewPlacement(size, crop, letterbox) : null;
  const phonePart = size ? phonePlacement(size, crop, letterbox) : null;
  const safe = safeZone();
  const blurry = size ? mayLookBlurry(size, crop, letterbox) : false;

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!size || letterbox) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const last = drag.current;
    if (!size || !last || last.pointerId !== event.pointerId) return;
    const dx = event.clientX - last.x, dy = event.clientY - last.y;
    drag.current = { ...last, x: event.clientX, y: event.clientY };
    const frameWidth = frameRef.current?.getBoundingClientRect().width ?? 1;
    setCrop((current) => panCrop(size, current, dx, dy, frameWidth));
  }
  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }
  function onFrameKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!size || letterbox) return;
    const next = keyCrop(size, crop, event.key);
    if (!next) return;
    event.preventDefault();
    setCrop(next);
  }

  function apply() {
    const image = imageRef.current;
    if (!size || !image || working) return;
    setWorking(true);
    const canvas = document.createElement("canvas");
    canvas.width = BANNER_OUTPUT.width;
    canvas.height = BANNER_OUTPUT.height;
    const context = canvas.getContext("2d");
    if (!context) { setWorking(false); onError(UNREADABLE); return; }
    context.fillStyle = BANNER_BACKGROUND;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    // STORE-COVER-1: letterbox sides get a blurred copy of the picture, not white bands. The middle part is drawn tiny
    // and stretched back (works in every browser; canvas filter is missing in older Safari).
    if (letterbox) {
      const sample = document.createElement("canvas");
      sample.width = BLUR_SAMPLE.width;
      sample.height = BLUR_SAMPLE.height;
      const small = sample.getContext("2d");
      if (small) {
        const source = backdropSource(size);
        small.fillStyle = BANNER_BACKGROUND;
        small.fillRect(0, 0, sample.width, sample.height);
        small.drawImage(image, source.x, source.y, source.width, source.height, 0, 0, sample.width, sample.height);
        context.drawImage(sample, 0, 0, canvas.width, canvas.height);
      }
    }
    context.drawImage(image, ...drawArguments(size, clampCrop(size, crop), letterbox));
    canvas.toBlob((blob) => {
      setWorking(false);
      if (!blob) { onError(UNREADABLE); return; }
      onApply(new File([blob], "banner.jpg", { type: "image/jpeg" }));
    }, "image/jpeg", BANNER_JPEG_QUALITY);
  }

  return <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/50 p-3 sm:p-6" onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onCancel(); } }}>
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={instructionId} data-banner-crop="" className="w-full max-w-4xl rounded-card bg-white p-4 shadow-card sm:p-6">
      <h2 id={titleId} className="font-semibold text-fg">{TEXT.title}</h2>
      <p id={instructionId} className="mt-1 text-sm text-fg-secondary">{TEXT.instruction}</p>
      <p id={laptopId} className="mt-4 text-sm font-medium text-fg">{TEXT.laptopPreview}</p>
      <div
        ref={frameRef}
        data-banner-crop-frame=""
        tabIndex={0}
        role="group"
        aria-label={TEXT.frameLabel}
        aria-describedby={instructionId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onFrameKey}
        className={`relative mt-1.5 aspect-[12/5] w-full touch-none select-none overflow-hidden rounded-control ring-1 ring-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${letterbox ? "" : "cursor-grab active:cursor-grabbing"}`}
        style={{ backgroundColor: BANNER_BACKGROUND }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview of the chosen file, never a remote image */}
        {src && letterbox && <img src={src} alt="" draggable={false} data-banner-crop-backdrop="" className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl"/>}
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview of the chosen file, never a remote image */}
        {src && placement && <img src={src} alt="" draggable={false} data-banner-crop-image="" className="pointer-events-none absolute max-w-none" style={{ left: `${placement.left}%`, top: `${placement.top}%`, width: `${placement.width}%`, height: `${placement.height}%` }}/>}
        <div data-banner-crop-safe="" className="pointer-events-none absolute border-2 border-dashed border-white shadow-[0_0_0_1px_rgba(18,46,46,.35),inset_0_0_0_1px_rgba(18,46,46,.35)]" style={{ left: `${safe.left}%`, width: `${safe.width}%`, top: `${safe.top}%`, height: `${safe.height}%` }}>
          <span className="absolute left-1/2 top-1 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-2 py-0.5 text-xs font-medium text-white">{TEXT.phoneArea}</span>
        </div>
      </div>
      <p className="mt-2 text-xs text-fg-muted">{TEXT.safeZone}</p>
      <p className="mt-1 text-xs text-fg-muted">{TEXT.logoCorner}</p>
      <p id={phoneId} className="mt-4 text-sm font-medium text-fg">{TEXT.phonePreview}</p>
      {/* The phone frame (16:10) = the middle 2/3 of the big frame, with the same numbers. */}
      <div role="img" aria-labelledby={phoneId} data-banner-crop-phone="" className="relative mt-1.5 aspect-[16/10] w-full max-w-[16rem] overflow-hidden rounded-control ring-1 ring-line" style={{ backgroundColor: BANNER_BACKGROUND }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview of the chosen file, never a remote image */}
        {src && letterbox && <img src={src} alt="" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-xl"/>}
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview of the chosen file, never a remote image */}
        {src && phonePart && <img src={src} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={{ left: `${phonePart.left}%`, top: `${phonePart.top}%`, width: `${phonePart.width}%`, height: `${phonePart.height}%` }}/>}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 sm:items-center">
        <label className="grid gap-1 text-sm font-medium text-fg">{TEXT.zoom}
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={crop.zoom} disabled={!size || letterbox} onChange={(event) => size && setCrop((current) => zoomCrop(size, current, Number(event.target.value)))} className="w-full accent-[#174746]"/>
        </label>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-fg">
          <input type="checkbox" checked={letterbox} disabled={!size} onChange={(event) => setLetterbox(event.target.checked)} className="h-5 w-5"/>{TEXT.letterbox}
        </label>
      </div>
      {blurry && <p role="status" className="mt-3 rounded-control bg-amber-50 p-3 text-sm text-amber-950">{TEXT.blurry}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} className={buttonClass({ variant: "secondary", size: "sm" })}>Ləğv et</button>
        <button type="button" disabled={!size || working} onClick={apply} className={buttonClass({ size: "sm" })}>Tətbiq et</button>
      </div>
    </div>
  </div>;
}
