"use client";

import { useEffect, useRef, useState } from "react";
import { ImageOff, Maximize2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { PHOTOS_VIEW_TEXT as T } from "@/lib/photos-view-text";

/** PHOTOS-VIEW-1: a small product photo that opens large; a file that cannot be shown says so (a colour photo: icon only). */
export function PhotoButton({ url, index, total, onOpen, className, iconOnly = false }: { url: string; index: number; total: number; onOpen: () => void; className?: string; iconOnly?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <button type="button" data-photo-open={url} aria-label={T.open(index + 1, total)} onClick={onOpen} className={cx("cursor-zoom-in overflow-hidden bg-surface-sunken", className)}>
    {failed
      ? <span data-photo-broken="" className="grid h-full w-full place-content-center justify-items-center gap-1 p-1 text-center text-xs text-fg-muted"><ImageOff aria-hidden="true" size={20}/>{!iconOnly && T.broken}</span>
      // eslint-disable-next-line @next/next/no-img-element -- the uploaded file, also from the CDN; shown as before
      : <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-full w-full object-cover"/>}
  </button>;
}

const shape = "grid h-11 min-w-11 place-items-center rounded-full border border-line-strong bg-white px-2 text-sm font-semibold transition-colors disabled:opacity-40";
const button = cx(shape, "text-fg hover:border-primary hover:text-primary"), danger = cx(shape, "text-danger hover:border-danger");

type Props = {
  url: string; index: number; total: number;
  /** A photo is uploading: the list must not change now (PHOTOS-VIEW-1 F1). */
  busy: boolean;
  /** "Bu şəkil silinsin?" is asked on this card. */
  asking: boolean;
  onOpen: () => void; onMove: (direction: -1 | 1) => void; onAsk: (asking: boolean) => void; onRemove: () => void;
};

/**
 * PHOTOS-VIEW-1: one photo card of a product form. The whole photo opens it large; the buttons are under it, so nothing
 * covers the photo. "Sil" asks first, on the card itself.
 */
export function PhotoTile({ url, index, total, busy, asking, onOpen, onMove, onAsk, onRemove }: Props) {
  const keep = useRef<HTMLButtonElement>(null), remove = useRef<HTMLButtonElement>(null), asked = useRef(false);
  useEffect(() => {
    if (asking) keep.current?.focus(); else if (asked.current) remove.current?.focus();
    asked.current = asking;
  }, [asking]);
  return <li data-photo-tile="" className="grid min-w-0 content-start gap-1.5" onKeyDown={(event) => { if (asking && event.key === "Escape") { event.preventDefault(); onAsk(false); } }}>
    <div className={cx("relative aspect-square overflow-hidden rounded-control border", index === 0 ? "border-primary ring-1 ring-primary" : "border-line")}>
      <PhotoButton url={url} index={index} total={total} onOpen={onOpen} className="absolute inset-0 h-full w-full"/>
      {index === 0 && <span className="pointer-events-none absolute left-1.5 top-1.5"><Badge tone="primary" className="shadow-subtle">Əsas şəkil</Badge></span>}
      {asking
        ? <p role="alert" className="absolute inset-x-0 bottom-0 bg-white px-2 py-2 text-center text-sm font-semibold text-fg">{T.removeQuestion}</p>
        : <span aria-hidden="true" className="pointer-events-none absolute bottom-1.5 right-1.5 grid h-7 w-7 place-items-center rounded-full bg-white/95 text-fg shadow-subtle ring-1 ring-inset ring-line"><Maximize2 size={14}/></span>}
    </div>
    {asking
      ? <div className="flex flex-wrap gap-0.5 sm:gap-1">
        <button ref={keep} type="button" onClick={() => onAsk(false)} className={cx(button, "flex-auto")}>Ləğv et</button>
        <button type="button" aria-label="Şəkli sil" disabled={busy} onClick={onRemove} className={cx(danger, "flex-auto")}>Sil</button>
      </div>
      : <div className="flex flex-wrap gap-0.5 sm:gap-1">
        <button type="button" disabled={busy || index === 0} aria-label="Şəkli sola çək" onClick={() => onMove(-1)} className={button}>←</button>
        <button type="button" disabled={busy || index === total - 1} aria-label="Şəkli sağa çək" onClick={() => onMove(1)} className={button}>→</button>
        <button ref={remove} type="button" disabled={busy} aria-label="Şəkli sil" onClick={() => onAsk(true)} className={cx(danger, "ml-auto")}>Sil</button>
      </div>}
  </li>;
}
