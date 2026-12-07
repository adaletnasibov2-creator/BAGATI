"use client";

import { ChangeEvent, useEffect, useRef, useState, type ReactNode } from "react";
import PhotoViewer from "@/components/photo-viewer";
import { PhotoTile } from "@/components/vendor-photo-tile";
import { ColourPhotoLine } from "@/components/vendor-variant-photos";
import { ImagePlus } from "lucide-react";
import { SELLER_PANEL_3_TEXT } from "@/lib/seller-panel-3";
import { PRODUCT_ENTRY_P3_TEXT, uploadFailureMessage } from "@/lib/product-entry-p3";

// SELLER-PANEL-3: coverAction = the product's own photos (more cards in a row on a computer).
// PHOTOS-VIEW-1: a tap on a photo opens it large (components/photo-viewer.tsx), with "Əsas şəkil et" (D2: no longer on the
// card) and "Sil" there. Both and the card buttons only change this list; "Sil" always asks first. While a photo is
// uploading the list cannot be changed, because the finished upload writes back the list it started with (F1, stage B).
// ADMIN-PRODUCTS-2: endpointUrl (admin: /api/admin/stores/<id>/assets); without it the seller URL is used exactly as before.
// PRODUCT-ENTRY-P3: productPhotos (the product's own gallery in the four product forms) uses G4b for the 12 limit; the
// colour photos of a variant keep the variant sentence. A failed file no longer stops the batch (G4c).
// VARIANTS-UX-1 commit 5: `lineTitle` (the photos of one colour) shows the same uploader as one slim line; `onUploading`
// counts running uploads (+1 / -1), so the form can wait for them.
type Props = { storeId: string; initialUrls?: string[]; name?: string | null; label?: string; onChange?: (urls: string[]) => void; coverAction?: boolean; endpointUrl?: string; productPhotos?: boolean; lineTitle?: ReactNode; onUploading?: (change: 1 | -1) => void };

export default function VendorImageUploader({ storeId, initialUrls = [], name = "images", label = "Məhsul şəkilləri", onChange, coverAction = false, endpointUrl, productPhotos = false, lineTitle, onUploading }: Props) {
  const [urls, setUrls] = useState(initialUrls);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => setUrls(initialUrls), [initialUrls.join("|")]);
  const update = (next: string[]) => { setUrls(next); onChange?.(next); };

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    void uploadFiles(files);
  }
  async function uploadFiles(files: File[]) {
    if (!files.length) return;
    setFailed(urls.length + files.length > 12);
    if (urls.length + files.length > 12) { setMessage(productPhotos ? PRODUCT_ENTRY_P3_TEXT.photoLimit : "Bir variant üçün ən çox 12 şəkil əlavə etmək olar."); return; }
    setBusy(true); setMessage(""); onUploading?.(1);
    const added: string[] = [];
    const failures: { file: string; reason: string }[] = [];
    try {
      for (const file of files) {
        try {
          const form = new FormData(); form.set("file", file);
          const response = await fetch(endpointUrl ?? `/api/vendor/${storeId}/assets`, { method: "POST", body: form });
          const result = await response.json();
          if (!response.ok || typeof result?.asset?.url !== "string") { failures.push({ file: file.name, reason: result?.error || "Yükləmə uğursuz oldu" }); continue; }
          added.push(result.asset.url as string);
        } catch {
          failures.push({ file: file.name, reason: "Yükləmə uğursuz oldu" });
        }
      }
      if (added.length) update([...urls, ...added]);
      setMessage(uploadFailureMessage(failures, added.length) ?? `${added.length} şəkil yadda saxlanıldı.`);
      setFailed(failures.length > 0);
    } finally { setBusy(false); onUploading?.(-1); }
  }

  function makeCover(index: number) {
    if (index <= 0 || index >= urls.length) return;
    update([urls[index], ...urls.filter((_, i) => i !== index)]);
  }
  // VARIANTS-UX-1 commit 3: the photos of an option sit in a half-width card on a computer: a card is at least 160 px there.
  const tiles = coverAction ? "grid-cols-2 min-[480px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5" : "grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]";

  function moveImage(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= urls.length) return;
    const next = [...urls]; [next[index], next[target]] = [next[target], next[index]]; update(next);
  }

  const [viewing, setViewing] = useState<number | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** The photo itself, else the one in its place, else the upload button. */
  function photoToFocus(url: string, index: number) {
    const all = [...(box.current?.querySelectorAll<HTMLElement>("[data-photo-open]") ?? [])];
    return all.find((item) => item.dataset.photoOpen === url) ?? all[Math.min(index, all.length - 1)] ?? box.current?.querySelector<HTMLElement>("input[type=file]") ?? null;
  }
  function removePhoto(index: number) {
    setAsking(null);
    if (urls.length === 1) setViewing(null);
    update(urls.filter((_, i) => i !== index));
  }
  function removeOnCard(index: number) {
    removePhoto(index);
    requestAnimationFrame(() => photoToFocus("", index)?.focus());
  }
  const view = (index: number) => { setAsking(null); setViewing(index); };
  const viewer = viewing !== null && urls.length > 0 && <PhotoViewer photos={urls} start={viewing} label={label} onClose={() => setViewing(null)} returnFocus={photoToFocus} edit={{ busy, makeMainLabel: SELLER_PANEL_3_TEXT.makeCover, onMakeMain: makeCover, onRemove: removePhoto }}/>;

  if (lineTitle !== undefined) return <div ref={box} className="min-w-0"><ColourPhotoLine title={lineTitle} label={label} urls={urls} busy={busy} message={message} failed={failed} onFiles={(files) => void uploadFiles(files)} onView={view}/>{viewer}</div>;
  // A moved photo keeps its card (and the keyboard focus on its button); the same photo twice has two keys.
  const cardKey = (url: string, index: number) => `${url}#${urls.slice(0, index).filter((other) => other === url).length}`;

  // Dropzone: the file input covers the whole box (transparent), so a click opens the picker and a dropped file goes
  // through the same onChange upload as before (same limits, same messages).
  return <section ref={box} className="grid min-w-0 gap-3">
    <div><h3 className="text-sm font-semibold text-fg">{label}</h3><p className="mt-1 text-xs leading-5 text-fg-muted">JPEG, PNG və ya WebP · hər fayl maksimum 5 MB · ən çox 12 şəkil</p></div>
    {name && <input type="hidden" name={name} value={urls.join("\n")}/>}
    <label data-vendor-dropzone="" className={`relative flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-control border-2 border-dashed px-4 py-6 text-center transition-colors focus-within:border-primary focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus ${busy ? "border-brand-200 bg-primary-subtle" : "border-line-strong bg-surface-page hover:border-primary hover:bg-primary-subtle"}`}>
      <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-full bg-white text-primary ring-1 ring-inset ring-brand-100"><ImagePlus size={20}/></span>
      <span className="text-sm font-semibold text-primary">{busy ? "Yüklənir…" : "Şəkil seç və yüklə"}</span>
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={upload} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait"/>
    </label>
    {message && <p role="status" className="text-sm text-fg-secondary">{message}</p>}
    {urls.length ? <ul aria-label={label} className={`grid gap-3 ${tiles}`}>{urls.map((url, index) => <PhotoTile key={cardKey(url, index)} url={url} index={index} total={urls.length} busy={busy} asking={asking === index} onOpen={() => view(index)} onMove={(direction) => { setAsking(null); moveImage(index, direction); }} onAsk={(ask) => setAsking(ask ? index : null)} onRemove={() => removeOnCard(index)}/>)}</ul> : <p className="text-sm text-fg-muted">Şəkil yoxdur. Məhsulda “Şəkil yoxdur” görünəcək.</p>}
    {viewer}
  </section>;
}
