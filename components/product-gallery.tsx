"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type TouchEvent } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, ImageOff, X } from "lucide-react";
import { cx, focusRing, focusRingInverse } from "@/components/ui/cx";

/**
 * Product gallery (DESIGN-T6): one square main image (fixed aspect ratio, so no layout shift while images load),
 * previous/next buttons and a counter when there are several images, and a thumbnail strip. Keyboard: Tab to the strip,
 * then ArrowLeft/ArrowRight/Home/End move between thumbnails and show that image (roving tabindex).
 */
export default function ProductGallery({ images, name }: { images: string[]; name: string }) {
  const [selected, setSelected] = useState(0);
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const thumbs = useRef<(HTMLButtonElement | null)[]>([]);
  const image = images[selected];
  const imageFailed = Boolean(image && failedImages.includes(image));
  const markImageFailed = (url: string) => setFailedImages(current => current.includes(url) ? current : [...current, url]);
  const many = images.length > 1;

  function show(index: number, focus = false) {
    const next = (index + images.length) % images.length;
    setSelected(next);
    if (focus) thumbs.current[next]?.focus();
  }

  function onThumbKey(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = { ArrowRight: selected + 1, ArrowLeft: selected - 1, Home: 0, End: images.length - 1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    show(keys[event.key], true);
  }

  const arrow = cx("absolute top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/95 text-fg shadow-subtle ring-1 ring-inset ring-line transition-colors hover:bg-white hover:text-primary", focusRing);
  const alt = many ? `${name}, ${selected + 1}-ci şəkil` : name;

  // CUSTOMER-GALLERY-1: tap / click the photo -> full-screen viewer (native modal <dialog>: focus stays inside, Esc closes,
  // the page behind is inert). Arrow keys and swipe move between photos; focus returns to the photo on close.
  const viewer = useRef<HTMLDialogElement>(null);
  const zoom = useRef<HTMLButtonElement>(null);
  const touchX = useRef<number | null>(null);
  function openViewer() {
    if (!viewer.current || viewer.current.open) return;
    viewer.current.showModal();
    document.documentElement.style.overflow = "hidden";
  }
  function closeViewer() { viewer.current?.close(); }
  function onViewerClosed() { document.documentElement.style.overflow = ""; zoom.current?.focus(); }
  // PHOTOS-VIEW-1 F2: a gallery that goes away with its photo still open (the phone's Back button, another page) gets no
  // close event; without this the next page could not scroll. Only then: a lock of the menu is not this gallery's.
  useLayoutEffect(() => {
    const dialog = viewer.current;
    return () => { if (dialog?.open) document.documentElement.style.overflow = ""; };
  }, []);
  function onViewerKey(event: KeyboardEvent<HTMLDialogElement>) {
    if (!many || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    show(selected + (event.key === "ArrowRight" ? 1 : -1));
  }
  function onTouchStart(event: TouchEvent<HTMLElement>) { touchX.current = event.touches[0]?.clientX ?? null; }
  function onTouchEnd(event: TouchEvent<HTMLElement>) {
    const start = touchX.current; touchX.current = null;
    const end = event.changedTouches[0]?.clientX;
    if (!many || start === null || end === undefined || Math.abs(end - start) < 50) return;
    show(selected + (end < start ? 1 : -1));
  }
  // CUSTOMER-GALLERY-2: from 1024 px the stage follows the photo's own shape (its ratio, read when it loads; square until
  // then) and is never taller than the screen allows, so the whole photo shows on a laptop with no empty band above it.
  // Phones keep the square stage.
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const ratio = image ? ratios[image] ?? 1 : 1;
  const readRatio = (url: string, img: HTMLImageElement) => {
    if (!img.naturalWidth || !img.naturalHeight) return;
    const next = Math.min(2.5, Math.max(0.5, img.naturalWidth / img.naturalHeight));
    setRatios(current => current[url] === next ? current : { ...current, [url]: next });
  };
  const dark = cx("absolute grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white ring-1 ring-inset ring-white/25 transition-colors hover:bg-white/25", focusRingInverse);

  return <div className="min-w-0">
    <div style={{ "--photo-ratio": String(ratio) } as CSSProperties} className="relative flex aspect-square max-h-[680px] items-center justify-center overflow-hidden rounded-feature border border-line bg-surface-sunken text-sm text-fg-muted lg:aspect-[var(--photo-ratio)] lg:max-h-[max(20rem,calc(100dvh_-_18rem))]" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {image && !imageFailed ? <button ref={zoom} type="button" onClick={openViewer} className={cx("absolute inset-0 cursor-zoom-in rounded-feature", focusRing)}>
        <Image
          src={image}
          alt={alt}
          fill
          priority={selected === 0}
          sizes="(min-width: 1024px) 55vw, 100vw"
          unoptimized={/^https?:\/\//i.test(image)}
          onError={() => markImageFailed(image)}
          onLoad={event => readRatio(image, event.currentTarget)}
          className="object-contain p-3 sm:p-4"
        />
      </button> : <div className="text-center"><ImageOff aria-hidden="true" size={30} className="mx-auto text-fg-muted"/><p className="mt-3">Şəkil yoxdur</p></div>}
      {many && <>
        <button type="button" aria-label="Əvvəlki şəkil" onClick={() => show(selected - 1)} className={cx(arrow, "left-3")}><ChevronLeft aria-hidden="true" size={20}/></button>
        <button type="button" aria-label="Növbəti şəkil" onClick={() => show(selected + 1)} className={cx(arrow, "right-3")}><ChevronRight aria-hidden="true" size={20}/></button>
        <span aria-live="polite" className="absolute bottom-3 right-3 rounded-full bg-white/95 px-2.5 py-1 text-xs font-medium text-fg-body shadow-subtle ring-1 ring-inset ring-line">{selected + 1} / {images.length}</span>
      </>}
    </div>
    {many && <div role="group" aria-label="Məhsul şəkilləri" onKeyDown={onThumbKey} className="-mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
      {images.map((url, index) => <button
        key={`${url}-${index}`}
        ref={(node) => { thumbs.current[index] = node; }}
        type="button"
        tabIndex={selected === index ? 0 : -1}
        aria-label={`${index + 1}-ci şəkli göstər`}
        aria-pressed={selected === index}
        onClick={() => show(index)}
        className={cx("relative h-16 w-16 shrink-0 overflow-hidden rounded-control border-2 bg-surface-sunken transition-colors motion-reduce:transition-none sm:h-20 sm:w-20", focusRing, selected === index ? "border-primary" : "border-transparent hover:border-brand-300")}
      >{failedImages.includes(url) ? <ImageOff aria-hidden="true" size={18} className="absolute inset-0 m-auto text-fg-muted"/> : <Image src={url} alt="" fill sizes="80px" unoptimized={/^https?:\/\//i.test(url)} onError={() => markImageFailed(url)} className="object-contain p-1"/>}</button>)}
    </div>}
    <dialog ref={viewer} aria-label={name} onClose={onViewerClosed} onKeyDown={onViewerKey} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} className="m-0 h-[100dvh] max-h-none w-screen max-w-none bg-black/95 p-0 text-white backdrop:bg-black/80">
      <div className="relative h-full w-full">
        {image && !imageFailed && <Image src={image} alt={alt} fill sizes="100vw" unoptimized={/^https?:\/\//i.test(image)} className="object-contain p-4 sm:p-12"/>}
      </div>
      <button type="button" aria-label="Bağla" onClick={closeViewer} className={cx(dark, "right-3 top-3")}><X aria-hidden="true" size={22}/></button>
      {many && <>
        <button type="button" aria-label="Əvvəlki şəkil" onClick={() => show(selected - 1)} className={cx(dark, "left-3 top-1/2 -translate-y-1/2")}><ChevronLeft aria-hidden="true" size={24}/></button>
        <button type="button" aria-label="Növbəti şəkil" onClick={() => show(selected + 1)} className={cx(dark, "right-3 top-1/2 -translate-y-1/2")}><ChevronRight aria-hidden="true" size={24}/></button>
        <span aria-live="polite" className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-white/15 px-3 py-1 text-sm font-medium text-white ring-1 ring-inset ring-white/25">{selected + 1} / {images.length}</span>
      </>}
    </dialog>
  </div>;
}
