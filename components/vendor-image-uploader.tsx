"use client";

import { ChangeEvent, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import PhotoViewer from "@/components/photo-viewer";
import { usePhotoDrag } from "@/components/use-photo-drag";
import { PhotoTile, PhotoUploadTile } from "@/components/vendor-photo-tile";
import { ColourPhotoLine } from "@/components/vendor-variant-photos";
import { ImagePlus } from "lucide-react";
import { vendorNotice } from "@/components/vendor-form";
import { preparePhoto } from "@/lib/photo-shrink";
import { PHOTO_LIMIT, PhotoQueue, sendPhoto } from "@/lib/photo-upload";
import { PHOTOS_VIEW_TEXT } from "@/lib/photos-view-text";
import { SELLER_PANEL_3_TEXT } from "@/lib/seller-panel-3";

// SELLER-PANEL-3: coverAction = the product's own photos (more cards in a row on a computer).
// PHOTOS-VIEW-1: a tap on a photo opens it large (components/photo-viewer.tsx), with "Əsas şəkil et" (D2: no longer on the
// card) and "Sil" there. Both and the card buttons only change this list; "Sil" always asks first. Stage B: the list and the
// files on their way live in lib/photo-upload.ts: each file has its own card with its progress, its error and "Yenidən cəhd
// et", more files can be chosen meanwhile, and a photo removed during an upload stays removed (F1).
// ADMIN-PRODUCTS-2: endpointUrl (admin: /api/admin/stores/<id>/assets); without it the seller URL is used exactly as before.
// VARIANTS-UX-1 commit 5: `lineTitle` (the photos of one colour) shows the same uploader as one slim line; `onUploading`
// counts running uploads (+1 / -1), so the form can wait for them.
type Props = { storeId: string; initialUrls?: string[]; name?: string | null; label?: string; onChange?: (urls: string[]) => void; coverAction?: boolean; endpointUrl?: string; lineTitle?: ReactNode; onUploading?: (change: 1 | -1) => void };

export default function VendorImageUploader({ storeId, initialUrls = [], name = "images", label = "Məhsul şəkilləri", onChange, coverAction = false, endpointUrl, lineTitle, onUploading }: Props) {
  // An upload outlives many renders: it always talks to the form as it is now.
  const latest = useRef({ onChange, onUploading, url: "" });
  latest.current = { onChange, onUploading, url: endpointUrl ?? `/api/vendor/${storeId}/assets` };
  const [queue] = useState(() => new PhotoQueue(initialUrls, {
    prepare: preparePhoto,
    send: (file, onPercent, signal) => sendPhoto(latest.current.url, file, onPercent, signal),
    makePreview: (file) => URL.createObjectURL(file),
    releasePreview: (preview) => URL.revokeObjectURL(preview),
    onPhotos: (photos) => latest.current.onChange?.(photos),
    onBusy: (change) => latest.current.onUploading?.(change),
  }));
  const { photos, items, notices, finished } = useSyncExternalStore(queue.subscribe, queue.getState, queue.getState);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list, not the array object
  useEffect(() => queue.setPhotos(initialUrls), [initialUrls.join("|")]);
  useEffect(() => () => queue.stop(), [queue]);

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    queue.add(files);
  }
  // VARIANTS-UX-1 commit 3: the photos of an option sit in a half-width card on a computer: a card is at least 160 px there.
  const tiles = coverAction ? "grid-cols-2 min-[480px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5" : "grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]";

  const [viewing, setViewing] = useState<number | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const focusLater = (find: () => HTMLElement | null | undefined) => { requestAnimationFrame(() => find()?.focus()); };
  const uploadButton = () => box.current?.querySelector<HTMLElement>("input[type=file]") ?? null;
  /** The photo itself, else the one in its place, else the upload button. */
  function photoToFocus(url: string, index: number) {
    const all = [...(box.current?.querySelectorAll<HTMLElement>("[data-photo-open]") ?? [])];
    return all.find((item) => item.dataset.photoOpen === url) ?? all[Math.min(index, all.length - 1)] ?? uploadButton();
  }
  function removePhoto(index: number) {
    setAsking(null);
    if (photos.length === 1) setViewing(null);
    queue.remove(index);
  }
  function removeOnCard(index: number) {
    removePhoto(index);
    focusLater(() => photoToFocus("", index));
  }
  // Stage C: a photo is dragged (mouse, finger) or moved with the arrows (also the keyboard); the screen reader hears its place.
  const [place, setPlace] = useState("");
  const tellPlace = (index: number | null) => { if (index !== null) setPlace(PHOTOS_VIEW_TEXT.place(index + 1, queue.getState().photos.length)); };
  usePhotoDrag(box, { onStart: () => setAsking(null), onDrop: (url, from, to) => tellPlace(queue.moveTo(url, from, to)) });
  function moveOnCard(index: number, direction: -1 | 1) {
    setAsking(null);
    queue.move(index, direction);
    tellPlace(index + direction);
  }
  const view = (index: number) => { setAsking(null); setViewing(index); };
  const cancel = (id: number) => { queue.cancel(id); focusLater(uploadButton); };
  const retry = (id: number) => { queue.retry(id); focusLater(() => box.current?.querySelector<HTMLElement>(`[data-upload-id="${id}"] button`) ?? uploadButton()); };
  const viewer = viewing !== null && photos.length > 0 && <PhotoViewer photos={[...photos]} start={viewing} label={label} onClose={() => setViewing(null)} returnFocus={photoToFocus} edit={{ makeMainLabel: SELLER_PANEL_3_TEXT.makeCover, onMakeMain: (index) => queue.makeMain(index), onRemove: removePhoto }}/>;
  const line = lineTitle !== undefined;
  const messages = <>
    <p aria-live="polite" data-photo-place="" className="sr-only">{place}</p>
    {notices.length > 0 && <div role="alert" data-photo-notices="" className="grid gap-1 text-sm font-medium text-danger">{notices.map((notice) => <p key={notice}>{notice}</p>)}</div>}
    {line && photos.some((url) => queue.isSmall(url)) && <p role="status" data-photo-small="" className={vendorNotice}>{PHOTOS_VIEW_TEXT.small}</p>}
    {finished > 0 && <p role="status" className={line ? "sr-only" : "text-sm text-fg-secondary"}>{`${finished} şəkil yadda saxlanıldı.`}</p>}
  </>;

  if (line) return <div ref={box} className="min-w-0"><ColourPhotoLine title={lineTitle} label={label} photos={photos} items={items} messages={messages} previewOf={(url) => queue.previewOf(url)} isSmall={(url) => queue.isSmall(url)} onFiles={(files) => queue.add(files)} onView={view} onRetry={retry} onCancel={cancel}/>{viewer}</div>;
  // A moved photo keeps its card (and the keyboard focus on its button); the same photo twice has two keys.
  const cardKey = (url: string, index: number) => `${url}#${photos.slice(0, index).filter((other) => other === url).length}`;

  // Dropzone: the file input covers the whole box (transparent), so a click opens the picker and a dropped file goes
  // through the same onChange upload as before.
  return <section ref={box} className="grid min-w-0 gap-3">
    <div><h3 className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold text-fg">{label}<span data-photo-count="" className="font-medium tabular-nums text-fg-secondary">{PHOTOS_VIEW_TEXT.count(photos.length, PHOTO_LIMIT)}</span></h3><p className="mt-1 text-xs leading-5 text-fg-muted">{PHOTOS_VIEW_TEXT.hint}</p></div>
    {name && <input type="hidden" name={name} value={photos.join("\n")}/>}
    <label data-vendor-dropzone="" className="relative flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-control border-2 border-dashed border-line-strong bg-surface-page px-4 py-6 text-center transition-colors focus-within:border-primary focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus hover:border-primary hover:bg-primary-subtle">
      <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-full bg-white text-primary ring-1 ring-inset ring-brand-100"><ImagePlus size={20}/></span>
      <span className="text-sm font-semibold text-primary">Şəkil seç və yüklə</span>
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={upload} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"/>
    </label>
    {messages}
    {photos.length + items.length > 0 ? <ul aria-label={label} data-photo-list="" className={`grid gap-3 ${tiles}`}>
      {photos.map((url, index) => <PhotoTile key={cardKey(url, index)} url={url} src={queue.previewOf(url)} small={queue.isSmall(url)} index={index} total={photos.length} asking={asking === index} onOpen={() => view(index)} onMove={(direction) => moveOnCard(index, direction)} onAsk={(ask) => setAsking(ask ? index : null)} onRemove={() => removeOnCard(index)}/>)}
      {items.map((item) => <PhotoUploadTile key={`upload-${item.id}`} item={item} onRetry={() => retry(item.id)} onCancel={() => cancel(item.id)}/>)}
    </ul> : <p className="text-sm text-fg-muted">Şəkil yoxdur. Məhsulda “Şəkil yoxdur” görünəcək.</p>}
    {viewer}
  </section>;
}
