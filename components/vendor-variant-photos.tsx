"use client";

import { useState, type DragEvent, type ReactNode } from "react";
import { Camera } from "lucide-react";
import { SELLER_PANEL_3_TEXT } from "@/lib/seller-panel-3";
import { VARIANTS_UX_TEXT as T } from "@/lib/variants-ux-text";
import { PHOTOS_VIEW_TEXT as PHOTOS } from "@/lib/photos-view-text";

const button = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-line-strong bg-white px-4 text-sm font-semibold text-fg transition-colors hover:border-primary hover:text-primary";

/**
 * VARIANTS-UX-1 commit 5: the photos of one colour in one slim line (components/vendor-image-uploader.tsx does the
 * uploading). The button is a file input, so a phone offers its camera and its gallery; on a computer files can also be
 * dropped on the line. A tap on a photo shows what can be done with it; nothing is removed by a single tap.
 */
export function ColourPhotoLine({ title, label, urls, busy, message, failed, onFiles, onMakeCover, onRemove, onView }: {
  title: ReactNode; label: string; urls: string[]; busy: boolean; message: string; /** A message about a photo that was not added; a success is seen as the photo itself. */ failed: boolean;
  onFiles: (files: File[]) => void; onMakeCover: (index: number) => void; onRemove: (index: number) => void;
  /** PHOTOS-VIEW-1: the tapped photo opens large. */ onView: (index: number) => void;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const index = opened === null ? -1 : urls.indexOf(opened);
  const drop = (event: DragEvent) => { event.preventDefault(); if (!busy) onFiles(Array.from(event.dataTransfer.files)); };
  return <div data-colour-photos="" onDragOver={(event) => event.preventDefault()} onDrop={drop} className="grid min-w-0 gap-2 rounded-control border border-line bg-white p-2.5">
    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
      <span className="flex min-w-16 items-center gap-2 break-words text-sm font-semibold text-fg">{title}</span>
      {urls.length > 0 && <span role="group" aria-label={label} className="contents">{urls.map((url, position) => <button key={`${url}-${position}`} type="button" data-photo-open={url} aria-label={PHOTOS.open(position + 1, urls.length)} onClick={() => { setOpened(url); onView(position); }} className={`h-14 w-14 shrink-0 cursor-zoom-in overflow-hidden rounded-control border bg-surface-sunken ${position === index ? "border-primary ring-2 ring-primary" : "border-line"}`}>
        <img src={url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover"/>
      </button>)}</span>}
      <label className={`${button} relative cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus ${busy ? "opacity-70" : ""}`}>
        <Camera size={18} aria-hidden="true"/>{busy ? "Yüklənir…" : urls.length ? T.addMorePhotos : T.addPhoto}
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} aria-label={`${label}: ${T.addPhoto}`} onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; onFiles(files); }} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait"/>
      </label>
    </div>
    {index >= 0 && <div className="flex flex-wrap gap-2">
      {index > 0 && <button type="button" disabled={busy} onClick={() => { setOpened(null); onMakeCover(index); }} className={button}>{SELLER_PANEL_3_TEXT.makeCover}</button>}
      <button type="button" disabled={busy} aria-label="Şəkli sil" onClick={() => { setOpened(null); onRemove(index); }} className={`${button} text-danger hover:border-danger hover:text-danger`}>Sil</button>
    </div>}
    {message && <p role="status" className={failed ? "text-sm font-medium text-danger" : "sr-only"}>{message}</p>}
  </div>;
}
