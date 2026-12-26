"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type TouchEvent } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, ImageOff } from "lucide-react";
import { cx, focusRing } from "@/components/ui/cx";
import { usePhotoViewer } from "@/components/use-photo-viewer";

/**
 * Product gallery (DESIGN-T6): one square main image (fixed aspect ratio, so no layout shift while images load),
 * previous/next buttons and a counter when there are several images, and a thumbnail strip. Keyboard: Tab to the strip,
 * then ArrowLeft/ArrowRight/Home/End move between thumbnails and show that image (roving tabindex).
 * DESIGN-POLISH-3: from 1024 px the stage is 4:5 and the strip stands at its left (ArrowUp/ArrowDown work there too). The
 * room of the strip and the height limits are the --gallery-* values of app/globals.css.
 */
export default function ProductGallery({ images, name }: { images: string[]; name: string }) {
  const [selected, setSelected] = useState(0);
  const [failedImages, setFailedImages] = useState<string[]>([]);
  /** Width / height of every photo that has loaded: an unknown one still shows the shimmer. */
  const [shapes, setShapes] = useState<Record<string, number>>({});
  const thumbs = useRef<(HTMLButtonElement | null)[]>([]);
  const image = images[selected];
  const imageFailed = Boolean(image && failedImages.includes(image));
  const markImageFailed = (url: string) => setFailedImages(current => current.includes(url) ? current : [...current, url]);
  const many = images.length > 1;
  const shape = image ? shapes[image] : undefined;
  /** 3:4 and 4:5 photos nearly fill the 4:5 stage, so they need no soft copy there. */
  const fillsStage = shape !== undefined && shape >= 0.72 && shape <= 0.88;

  function show(index: number, focus = false) {
    const next = (index + images.length) % images.length;
    setSelected(next);
    if (focus) thumbs.current[next]?.focus();
  }

  function onThumbKey(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = { ArrowRight: selected + 1, ArrowLeft: selected - 1, Home: 0, End: images.length - 1 };
    if (window.matchMedia?.("(min-width: 1024px)").matches) { keys.ArrowDown = keys.ArrowRight; keys.ArrowUp = keys.ArrowLeft; }
    if (!(event.key in keys)) return;
    event.preventDefault();
    show(keys[event.key], true);
  }

  // The selected thumbnail comes into view, also after a swipe. Only the strip moves, never the page.
  useEffect(() => {
    const thumb = thumbs.current[selected], strip = thumb?.parentElement;
    if (!thumb || !strip) return;
    const a = thumb.getBoundingClientRect(), b = strip.getBoundingClientRect();
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    strip.scrollBy({ left: a.left + a.width / 2 - b.left - b.width / 2, top: a.top + a.height / 2 - b.top - b.height / 2, behavior: reduce ? "auto" : "smooth" });
  }, [selected]);

  const arrow = cx("absolute top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/95 text-fg shadow-subtle ring-1 ring-inset ring-line transition-colors hover:bg-white hover:text-primary", focusRing);
  const alt = many ? `${name}, ${selected + 1}-ci şəkil` : name;

  // CUSTOMER-GALLERY-1: tap / click the photo -> full-screen viewer. PHOTOS-VIEW-1 stage C (D6): the shared one
  // (components/photo-viewer.tsx), view only: zoom, swipe, arrows, keys; Back closes only the photo. It releases the page's
  // scroll lock whatever removes it (F2), the gallery follows the photo shown there, and the focus returns to the photo.
  const large = usePhotoViewer();
  const zoom = useRef<HTMLButtonElement>(null);
  const touchX = useRef<number | null>(null);
  function onTouchStart(event: TouchEvent<HTMLElement>) { touchX.current = event.touches[0]?.clientX ?? null; }
  function onTouchEnd(event: TouchEvent<HTMLElement>) {
    const start = touchX.current; touchX.current = null;
    const end = event.changedTouches[0]?.clientX;
    if (!many || start === null || end === undefined || Math.abs(end - start) < 50) return;
    show(selected + (end < start ? 1 : -1));
  }
  // CUSTOMER-GALLERY-2: the whole photo shows and the stage is never taller than the screen allows. DESIGN-PRO-1 phase 2: the
  // stage has one shape (square, 4:5 from 1024 px: DESIGN-POLISH-3) whatever the photo's own shape, so the description under it
  // never moves while a photo loads; a soft copy of the photo fills the rest.
  return <div className="relative min-w-0">
    <div className="relative flex aspect-square max-h-[var(--gallery-max,680px)] items-center justify-center overflow-hidden rounded-card bg-surface-sunken text-sm text-fg-muted max-sm:-mx-[14px] max-sm:w-[calc(100%+28px)] max-sm:rounded-none sm:w-full lg:ml-[var(--gallery-strip,0px)] lg:aspect-[4/5] lg:max-h-none lg:w-auto" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {/* DESIGN-POLISH-3: the product cards' shimmer until the photo is there (components/product-card-image.tsx). */}
      {image && !imageFailed && shape === undefined && <span aria-hidden="true" className="bagati-skeleton absolute inset-0"/>}
      {/* DESIGN-PRO-1 phase 2: a photo of another shape stands on a soft copy of itself (the same file: one download), so no
          empty band shows above or below it. */}
      {image && !imageFailed && <span aria-hidden="true" className={cx("absolute inset-0", fillsStage && "lg:hidden")}><Image key={image} src={image} alt="" fill sizes="(min-width: 1024px) 55vw, 100vw" unoptimized={/^https?:\/\//i.test(image)} className="scale-125 object-cover opacity-60 blur-3xl"/></span>}
      {image && !imageFailed ? <button ref={zoom} type="button" onPointerEnter={large.preload} onClick={() => void large.open(images, selected)} className="absolute inset-0 cursor-zoom-in rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-focus max-sm:rounded-none">
        <Image
          key={image}
          src={image}
          alt={alt}
          fill
          decoding="sync"
          priority={selected === 0}
          sizes="(min-width: 1024px) 55vw, 100vw"
          unoptimized={/^https?:\/\//i.test(image)}
          onError={() => markImageFailed(image)}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            setShapes((current) => ({ ...current, [image]: naturalWidth / naturalHeight || 1 }));
            large.preload();
          }}
          className="object-contain"
        />
      </button> : <div className="text-center"><ImageOff aria-hidden="true" size={30} className="mx-auto text-fg-muted"/><p className="mt-3">Şəkil yoxdur</p></div>}
      {many && <>
        <button type="button" aria-label="Əvvəlki şəkil" onClick={() => show(selected - 1)} className={cx(arrow, "left-3")}><ChevronLeft aria-hidden="true" size={20}/></button>
        <button type="button" aria-label="Növbəti şəkil" onClick={() => show(selected + 1)} className={cx(arrow, "right-3")}><ChevronRight aria-hidden="true" size={20}/></button>
        <span aria-live="polite" className="absolute bottom-3 right-3 rounded-full bg-white/95 px-2.5 py-1 text-xs font-medium text-fg-body shadow-subtle ring-1 ring-inset ring-line">{selected + 1} / {images.length}</span>
      </>}
    </div>
    {many && <div role="group" aria-label="Məhsul şəkilləri" onKeyDown={onThumbKey} className="-mx-1 mt-3 flex gap-2 max-sm:mt-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin] lg:absolute lg:-inset-y-1 lg:-left-1 lg:m-0 lg:w-[88px] lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto lg:p-1 lg:[scrollbar-width:none]">
      {images.map((url, index) => <button
        key={`${url}-${index}`}
        ref={(node) => { thumbs.current[index] = node; }}
        type="button"
        tabIndex={selected === index ? 0 : -1}
        aria-label={`${index + 1}-ci şəkli göstər`}
        aria-pressed={selected === index}
        onClick={() => show(index)}
        className={cx("relative h-14 w-14 shrink-0 overflow-hidden rounded-control border-2 bg-surface-sunken transition-colors motion-reduce:transition-none sm:h-20 sm:w-20", focusRing, selected === index ? "border-primary" : "border-transparent hover:border-brand-300")}
      >{failedImages.includes(url) ? <ImageOff aria-hidden="true" size={18} className="absolute inset-0 m-auto text-fg-muted"/> : <Image src={url} alt={name} fill sizes="80px" unoptimized={/^https?:\/\//i.test(url)} onError={() => markImageFailed(url)} className="object-contain p-1"/>}</button>)}
    </div>}
    {large.viewer({ photos: images, label: name, returnFocus: () => zoom.current, onShow: setSelected })}
  </div>;
}
