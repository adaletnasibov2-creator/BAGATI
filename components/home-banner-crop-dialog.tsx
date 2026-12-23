"use client";

/**
 * ADMIN-BANNER-CROP-1: the home-banner crop tool of /admin/homepage. It opens after a banner file is chosen and before
 * anything is uploaded:
 * - a 2.4:1 frame = exactly the photo panel of the home banner on laptops (components/home/hero-box.ts); the admin drags
 *   the picture (mouse or touch) and zooms (slider, or + / - keys; arrow keys move). The chosen part always fills the
 *   frame (no empty space);
 * - a small 4:1 preview of phones and tablets: there the result stands whole in the middle of the strip, with a blurred
 *   copy on both sides, as the home page shows it;
 * - "Tətbiq et" draws the result on a canvas: one 1920 x 800 JPEG on a solid background (transparent PNG areas become
 *   that colour, never black), handed to the caller, which uploads it through the existing upload route;
 * - "Kəsmədən yüklə" hands back the chosen file unchanged (the upload as before this task).
 * Pictures narrower than 800 px are refused (B8). Only the newly chosen local file is used (no remote image in a canvas).
 * The chosen file itself is never changed. The store-banner tool (components/banner-crop-dialog.tsx) is separate.
 * Texts: H1-H6, B4, B8, B9 (lib/home-banner-crop-text.ts) and the existing "Tətbiq et", "Ləğv et", "Şəkil faylı oxunmadı".
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { buttonClass } from "@/components/ui/button";
import { HOME_BANNER_CROP_TEXT as TEXT } from "@/lib/home-banner-crop-text";
import {
  HOME_BANNER_BACKGROUND, HOME_BANNER_JPEG_QUALITY, HOME_BANNER_OUTPUT, HOME_MAX_ZOOM, homeClampCrop, homeDrawArguments,
  homeInitialCrop, homeKeyCrop, homeMayLookBlurry, homePanCrop, homePhonePhotoWidth, homePreviewPlacement, homeZoomCrop,
  isHomePictureTooSmall, type CropState, type ImageSize,
} from "@/lib/home-banner-crop";

const UNREADABLE = "Şəkil faylı oxunmadı";

type Props = {
  file: File;
  onCancel: () => void;
  /** The finished 1920 x 800 JPEG. */
  onApply: (banner: File) => void;
  /** "Kəsmədən yüklə": the chosen file, unchanged. */
  onUncut: (original: File) => void;
  /** The picture could not be used (unreadable or too small); the tool is closed by the caller. */
  onError: (text: string) => void;
};

export default function HomeBannerCropDialog({ file, onCancel, onApply, onUncut, onError }: Props) {
  const titleId = useId(), instructionId = useId(), phoneId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const callbacks = useRef({ onError });
  callbacks.current = { onError };
  const [src, setSrc] = useState<string | null>(null);
  const [size, setSize] = useState<ImageSize | null>(null);
  const [crop, setCrop] = useState<CropState>({ zoom: 1, centerX: 0, centerY: 0 });
  const [working, setWorking] = useState(false);

  // Read the chosen file locally (object URL); refuse a picture that is unreadable or narrower than 800 px.
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    let alive = true;
    image.onload = () => {
      if (!alive) return;
      const natural = { width: image.naturalWidth, height: image.naturalHeight };
      if (isHomePictureTooSmall(natural)) { callbacks.current.onError(TEXT.tooSmall); return; }
      imageRef.current = image;
      setSize(natural);
      setCrop(homeInitialCrop(natural));
      setSrc(url);
    };
    image.onerror = () => { if (alive) callbacks.current.onError(UNREADABLE); };
    image.src = url;
    return () => { alive = false; URL.revokeObjectURL(url); };
  }, [file]);

  useEffect(() => { if (size) frameRef.current?.focus(); }, [size]);

  const placement = size ? homePreviewPlacement(size, crop) : null;
  const blurry = size ? homeMayLookBlurry(size, crop) : false;
  const phoneWidth = homePhonePhotoWidth();
  const placed = placement ? { left: `${placement.left}%`, top: `${placement.top}%`, width: `${placement.width}%`, height: `${placement.height}%` } : undefined;

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!size) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const last = drag.current;
    if (!size || !last || last.pointerId !== event.pointerId) return;
    const dx = event.clientX - last.x, dy = event.clientY - last.y;
    drag.current = { ...last, x: event.clientX, y: event.clientY };
    const frameWidth = frameRef.current?.getBoundingClientRect().width ?? 1;
    setCrop((current) => homePanCrop(size, current, dx, dy, frameWidth));
  }
  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }
  function onFrameKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!size) return;
    const next = homeKeyCrop(size, crop, event.key);
    if (!next) return;
    event.preventDefault();
    setCrop(next);
  }

  function apply() {
    const image = imageRef.current;
    if (!size || !image || working) return;
    setWorking(true);
    const canvas = document.createElement("canvas");
    canvas.width = HOME_BANNER_OUTPUT.width;
    canvas.height = HOME_BANNER_OUTPUT.height;
    const context = canvas.getContext("2d");
    if (!context) { setWorking(false); onError(UNREADABLE); return; }
    context.fillStyle = HOME_BANNER_BACKGROUND;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, ...homeDrawArguments(size, homeClampCrop(size, crop)));
    canvas.toBlob((blob) => {
      setWorking(false);
      if (!blob) { onError(UNREADABLE); return; }
      onApply(new File([blob], "banner.jpg", { type: "image/jpeg" }));
    }, "image/jpeg", HOME_BANNER_JPEG_QUALITY);
  }

  return <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/50 p-3 sm:p-6" onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onCancel(); } }}>
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={instructionId} data-home-banner-crop="" className="w-full max-w-4xl rounded-card bg-white p-4 shadow-card sm:p-6">
      <h2 id={titleId} className="font-semibold text-fg">{TEXT.title}</h2>
      <p id={instructionId} className="mt-1 text-sm text-fg-secondary">{TEXT.instruction}</p>
      {/* aspect-ratio sizes the border box, so the frame has a ring (box-shadow), never a layout border: the inner box is exactly 2.4:1. */}
      <div
        ref={frameRef}
        data-home-banner-crop-frame=""
        tabIndex={0}
        role="group"
        aria-label={TEXT.frameLabel}
        aria-describedby={instructionId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onFrameKey}
        className="relative mt-4 aspect-[12/5] w-full cursor-grab touch-none select-none overflow-hidden rounded-control ring-1 ring-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:cursor-grabbing"
        style={{ backgroundColor: HOME_BANNER_BACKGROUND }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview of the chosen file, never a remote image */}
        {src && placed && <img src={src} alt="" draggable={false} data-home-banner-crop-image="" className="pointer-events-none absolute max-w-none" style={placed}/>}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 sm:items-start">
        <div>
          <p id={phoneId} className="text-sm font-medium text-fg">{TEXT.phonePreview}</p>
          {/* The 4:1 strip of phones and tablets: the result whole in the middle (60 % of the width), a blurred copy behind it. */}
          <div role="img" aria-labelledby={phoneId} data-home-banner-crop-phone="" className="relative mt-1.5 aspect-[4/1] w-full overflow-hidden rounded-control bg-brand-100 ring-1 ring-line">
            {src && placed && <>
              <div aria-hidden="true" className="absolute inset-x-0 top-1/2 aspect-[12/5] -translate-y-1/2 scale-125 overflow-hidden blur-md">
                {/* eslint-disable-next-line @next/next/no-img-element -- the same local blob: preview */}
                <img src={src} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={placed}/>
              </div>
              <div aria-hidden="true" data-home-banner-crop-phone-photo="" className="absolute inset-y-0 overflow-hidden" style={{ left: `${(100 - phoneWidth) / 2}%`, width: `${phoneWidth}%` }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the same local blob: preview */}
                <img src={src} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={placed}/>
              </div>
            </>}
          </div>
        </div>
        <label className="grid gap-1 text-sm font-medium text-fg">{TEXT.zoom}
          <input type="range" min={1} max={HOME_MAX_ZOOM} step={0.01} value={crop.zoom} disabled={!size} onChange={(event) => size && setCrop((current) => homeZoomCrop(size, current, Number(event.target.value)))} className="h-11 w-full accent-[#174746]"/>
        </label>
      </div>
      {blurry && <p role="status" className="mt-3 rounded-control bg-amber-50 p-3 text-sm text-amber-950">{TEXT.blurry}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} className={buttonClass({ variant: "secondary", size: "sm" })}>Ləğv et</button>
        <button type="button" disabled={!size || working} onClick={() => onUncut(file)} className={buttonClass({ variant: "secondary", size: "sm" })}>{TEXT.uncut}</button>
        <button type="button" disabled={!size || working} onClick={apply} className={buttonClass({ size: "sm" })}>Tətbiq et</button>
      </div>
    </div>
  </div>;
}
