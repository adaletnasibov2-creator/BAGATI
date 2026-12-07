"use client";

import { useRef } from "react";
import { usePhotoViewer } from "@/components/use-photo-viewer";
import { cx, focusRing } from "@/components/ui/cx";
import { PHOTOS_VIEW_TEXT } from "@/lib/photos-view-text";

/** PHOTOS-VIEW-1 F4: the 64 px photo of an ordered line; a tap shows the photos of the ordered colour large (view only). */
export function VendorOrderPhoto({ photos, name }: { photos: string[]; name: string }) {
  const large = usePhotoViewer(), thumb = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={thumb} type="button" data-order-photo="" aria-label={PHOTOS_VIEW_TEXT.open(1, photos.length)} onPointerEnter={large.preload} onClick={() => void large.open(photos, 0)} className={cx("block h-full w-full cursor-zoom-in", focusRing)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a 64 px thumbnail; next/image would add ~6 kB of client JS to this page */}
      <img src={photos[0]} alt={name} width={64} height={64} loading="lazy" className="h-full w-full object-cover"/>
    </button>
    {large.viewer({ photos, label: name, returnFocus: () => thumb.current })}
  </>;
}
