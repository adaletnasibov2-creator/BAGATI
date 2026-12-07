"use client";

import { useEffect, useRef, useState } from "react";
import { ImageOff, Maximize2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import type { UploadItem } from "@/lib/photo-upload";
import { PHOTOS_VIEW_TEXT as T } from "@/lib/photos-view-text";

/** A picture that cannot be shown is an icon, with the words where there is room for them. */
function Picture({ src, iconOnly = false, className }: { src: string; iconOnly?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  return failed
    ? <span data-photo-broken="" className="grid h-full w-full place-content-center justify-items-center gap-1 p-1 text-center text-xs text-fg-muted"><ImageOff aria-hidden="true" size={20}/>{!iconOnly && T.broken}</span>
    // eslint-disable-next-line @next/next/no-img-element -- the uploaded file, also from the CDN, or the file on this device
    : <img src={src} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setFailed(true)} className={cx("h-full w-full object-cover", className)}/>;
}

/**
 * PHOTOS-VIEW-1: a small product photo that opens large. `src`: the same picture from this device, while it is known. It can
 * be dragged to another place (components/use-photo-drag.ts); `slot`: the button itself is what moves (a colour photo).
 */
export function PhotoButton({ url, src, index, total, onOpen, className, iconOnly, slot = false }: { url: string; src: string; index: number; total: number; onOpen: () => void; className?: string; iconOnly?: boolean; slot?: boolean }) {
  return <button type="button" data-photo-open={url} data-photo-slot={slot ? "" : undefined} aria-label={T.open(index + 1, total)} onClick={onOpen} className={cx("cursor-zoom-in select-none overflow-hidden bg-surface-sunken [-webkit-touch-callout:none]", className)}><Picture key={src} src={src} iconOnly={iconOnly}/></button>;
}

const shape = "grid h-11 min-w-11 place-items-center rounded-full border border-line-strong bg-white px-2 text-sm font-semibold transition-colors disabled:opacity-40";
const button = cx(shape, "text-fg hover:border-primary hover:text-primary"), danger = cx(shape, "text-danger hover:border-danger");

type Props = {
  url: string; src: string; index: number; total: number;
  /** A photo of this visit that is too small to look good (P11). */
  small?: boolean;
  /** "Bu şəkil silinsin?" is asked on this card. */
  asking: boolean;
  onOpen: () => void; onMove: (direction: -1 | 1) => void; onAsk: (asking: boolean) => void; onRemove: () => void;
};

/**
 * PHOTOS-VIEW-1: one photo card of a product form. The whole photo opens it large; the buttons are under it, so nothing
 * covers the photo. "Sil" asks first, on the card itself.
 */
export function PhotoTile({ url, src, small = false, index, total, asking, onOpen, onMove, onAsk, onRemove }: Props) {
  const keep = useRef<HTMLButtonElement>(null), remove = useRef<HTMLButtonElement>(null), asked = useRef(false);
  useEffect(() => {
    if (asking) keep.current?.focus(); else if (asked.current) remove.current?.focus();
    asked.current = asking;
  }, [asking]);
  return <li data-photo-tile="" data-photo-slot="" className="grid min-w-0 content-start gap-1.5" onKeyDown={(event) => { if (asking && event.key === "Escape") { event.preventDefault(); onAsk(false); } }}>
    <div className={cx("relative aspect-square overflow-hidden rounded-control border", index === 0 ? "border-primary ring-1 ring-primary" : "border-line")}>
      <PhotoButton url={url} src={src} index={index} total={total} onOpen={onOpen} className="absolute inset-0 h-full w-full"/>
      {index === 0 && <span className="pointer-events-none absolute left-1.5 top-1.5"><Badge tone="primary" className="shadow-subtle">Əsas şəkil</Badge></span>}
      {asking
        ? <p role="alert" className="absolute inset-x-0 bottom-0 bg-white px-2 py-2 text-center text-sm font-semibold text-fg">{T.removeQuestion}</p>
        : <span aria-hidden="true" className="pointer-events-none absolute bottom-1.5 right-1.5 grid h-7 w-7 place-items-center rounded-full bg-white/95 text-fg shadow-subtle ring-1 ring-inset ring-line"><Maximize2 size={14}/></span>}
    </div>
    {asking
      ? <div className="flex flex-wrap gap-0.5 sm:gap-1">
        <button ref={keep} type="button" onClick={() => onAsk(false)} className={cx(button, "flex-auto")}>Ləğv et</button>
        <button type="button" aria-label="Şəkli sil" onClick={onRemove} className={cx(danger, "flex-auto")}>Sil</button>
      </div>
      : <div className="flex flex-wrap gap-0.5 sm:gap-1">
        <button type="button" disabled={index === 0} aria-label="Şəkli sola çək" onClick={() => onMove(-1)} className={button}>←</button>
        <button type="button" disabled={index === total - 1} aria-label="Şəkli sağa çək" onClick={() => onMove(1)} className={button}>→</button>
        <button ref={remove} type="button" aria-label="Şəkli sil" onClick={() => onAsk(true)} className={cx(danger, "ml-auto")}>Sil</button>
      </div>}
    {small && <p role="status" data-photo-small="" className="rounded-control border border-gold-200 bg-[#faf5ec] px-2 py-1.5 text-xs leading-5 text-gold-700">{T.small}</p>}
  </li>;
}

type UploadProps = { item: UploadItem; onRetry: () => void; onCancel: () => void };

/** How far a file is: "Gözləyir…" or "Yüklənir… 45%" with a bar. `small`: on a 56 px colour photo. */
function UploadProgress({ item, small = false }: { item: UploadItem; small?: boolean }) {
  return <span className={cx("absolute inset-x-0 bottom-0 grid bg-white text-center font-semibold text-fg", small ? "py-0.5 text-[10px] leading-3" : "gap-1.5 px-2 py-2 text-sm")}>
    {item.status === "waiting" ? T.waiting : small ? `${item.percent}%` : `Yüklənir… ${item.percent}%`}
    {item.status === "uploading" && <span role="progressbar" aria-label={item.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.percent} className={cx("block overflow-hidden bg-surface-sunken", small ? "h-1" : "h-1.5 rounded-full")}><span className="block h-full bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${item.percent}%` }}/></span>}
  </span>;
}

function UploadAnswers({ item, onRetry, onCancel }: UploadProps) {
  return <div className="flex flex-wrap gap-0.5 sm:gap-1">
    {item.canRetry && <button type="button" onClick={onRetry} className={cx(button, "flex-auto")}>Yenidən cəhd et</button>}
    <button type="button" aria-label="Şəkli sil" onClick={onCancel} className={cx(danger, "flex-auto")}>Sil</button>
  </div>;
}

/** PHOTOS-VIEW-1 stage B: the card of a file on its way. A failed file was never part of the product: "Sil" does not ask. */
export function PhotoUploadTile({ item, onRetry, onCancel }: UploadProps) {
  const failed = item.status === "failed";
  return <li data-photo-upload={item.status} data-upload-id={item.id} className="grid min-w-0 content-start gap-1.5">
    <div className={cx("relative aspect-square overflow-hidden rounded-control border bg-surface-sunken", failed ? "border-danger" : "border-line")}>
      <Picture key={item.preview} src={item.preview} className="opacity-60"/>
      {!failed && <UploadProgress item={item}/>}
    </div>
    {failed
      ? <><p role="alert" className="break-words text-xs leading-5 text-fg"><b className="block text-sm text-danger">{T.failed}</b>{item.reason}</p><UploadAnswers item={item} onRetry={onRetry} onCancel={onCancel}/></>
      : <button type="button" onClick={onCancel} className={button}>Ləğv et</button>}
  </li>;
}

/** The same in a colour line: a small photo while it is on its way. */
export function PhotoUploadThumb({ item }: { item: UploadItem }) {
  return <span data-photo-upload={item.status} data-upload-id={item.id} className="relative h-14 w-14 shrink-0 overflow-hidden rounded-control border border-line bg-surface-sunken"><Picture key={item.preview} src={item.preview} iconOnly className="opacity-60"/><UploadProgress item={item} small/></span>;
}

/** ... and a row under the line when it failed. */
export function PhotoUploadRow({ item, onRetry, onCancel }: UploadProps) {
  return <div data-photo-upload="failed" data-upload-id={item.id} className="flex min-w-0 flex-wrap items-center gap-2.5 rounded-control border border-danger p-2">
    <span className="h-14 w-14 shrink-0 overflow-hidden rounded-control bg-surface-sunken"><Picture src={item.preview} iconOnly/></span>
    <p role="alert" className="min-w-0 flex-[1_1_9rem] break-words text-xs leading-5 text-fg"><b className="block text-sm text-danger">{T.failed}</b>{item.reason}</p>
    <UploadAnswers item={item} onRetry={onRetry} onCancel={onCancel}/>
  </div>;
}
