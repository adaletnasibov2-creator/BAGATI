"use client";

import type { DragEvent, ReactNode } from "react";
import { Camera } from "lucide-react";
import { PhotoButton, PhotoUploadRow, PhotoUploadThumb } from "@/components/vendor-photo-tile";
import type { UploadItem } from "@/lib/photo-upload";
import { VARIANTS_UX_TEXT as T } from "@/lib/variants-ux-text";

const button = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-line-strong bg-white px-4 text-sm font-semibold text-fg transition-colors hover:border-primary hover:text-primary";

/**
 * VARIANTS-UX-1 commit 5: the photos of one colour in one slim line (components/vendor-image-uploader.tsx does the
 * uploading). The button is a file input, so a phone offers its camera and its gallery; on a computer files can also be
 * dropped on the line. PHOTOS-VIEW-1: a tap on a photo opens it large, with "Əsas şəkil et" and "Sil" there; nothing is
 * removed by a single tap. A file on its way is a small photo with its percentage, a failed one a row with its reason.
 */
export function ColourPhotoLine({ title, label, photos, items, messages, previewOf, isSmall, onFiles, onView, onRetry, onCancel }: {
  title: ReactNode; label: string; photos: readonly string[]; items: readonly UploadItem[]; /** The lines under it (what was not added). */ messages: ReactNode;
  previewOf: (url: string) => string; /** A small photo has a yellow frame; the note is in `messages`. */ isSmall: (url: string) => boolean; onFiles: (files: File[]) => void; onView: (index: number) => void; onRetry: (id: number) => void; onCancel: (id: number) => void;
}) {
  const drop = (event: DragEvent) => { event.preventDefault(); onFiles(Array.from(event.dataTransfer.files)); };
  return <div data-colour-photos="" onDragOver={(event) => event.preventDefault()} onDrop={drop} className="grid min-w-0 gap-2 rounded-control border border-line bg-white p-2.5">
    <div data-photo-list="" className="flex min-w-0 flex-wrap items-center gap-2.5">
      <span className="flex min-w-16 items-center gap-2 break-words text-sm font-semibold text-fg">{title}</span>
      {photos.length > 0 && <span role="group" aria-label={label} className="contents">{photos.map((url, index) => <PhotoButton key={`${url}-${index}`} url={url} src={previewOf(url)} index={index} total={photos.length} onOpen={() => onView(index)} iconOnly slot className={`h-14 w-14 shrink-0 rounded-control ${isSmall(url) ? "border-2 border-gold-700" : "border border-line"}`}/>)}</span>}
      {items.filter((item) => item.status !== "failed").map((item) => <PhotoUploadThumb key={item.id} item={item}/>)}
      <label className={`${button} relative cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus`}>
        <Camera size={18} aria-hidden="true"/>{photos.length || items.length ? T.addMorePhotos : T.addPhoto}
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple aria-label={`${label}: ${T.addPhoto}`} onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; onFiles(files); }} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"/>
      </label>
    </div>
    {items.filter((item) => item.status === "failed").map((item) => <PhotoUploadRow key={item.id} item={item} onRetry={() => onRetry(item.id)} onCancel={() => onCancel(item.id)}/>)}
    {messages}
  </div>;
}
