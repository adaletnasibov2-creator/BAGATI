"use client";

/**
 * STORE-COVER-1: the store cover picture inside a frame the caller sizes (relative, overflow-hidden). Used by the public
 * store page (components/storefront-branding.tsx), the seller store editor and the admin "Loqo və örtük şəkli" card.
 *
 * - Until the browser knows the picture's size (and without JavaScript) the picture is as wide as the frame and centred
 *   on a blurred copy of itself. On a laptop that already equals object-cover for every picture that is not wider than
 *   the frame, and shows a wide (old 4:1) cover whole, so laptops need no script at all.
 * - On phones (`phoneRules`, the public page only) a wide cover keeps its old look: its middle 75 %, full width, centred.
 * - Once loaded, a 2.4:1 or taller picture is switched to plain object-cover (lib/store-cover.ts coverFit): new covers
 *   fill the 16:10 phone frame. `onSize` tells the seller panel / admin card the size (for the T6 hint).
 * A picture that does not load shows `fallback` (the theme cover), like StorefrontImage.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { coverFit, type CoverFit } from "@/lib/store-cover";

type Props = {
  src: string;
  alt: string;
  fallback: ReactNode;
  /** The public page: below 640 px the frame is 16:10 and a wide cover shows its middle 75 %. */
  phoneRules?: boolean;
  priority?: boolean;
  onSize?: (size: { width: number; height: number }) => void;
};

export default function StoreCoverImage({ src, alt, fallback, phoneRules = false, priority = false, onSize }: Props) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<{ src: string; fit: CoverFit | null; failed: boolean }>({ src, fit: null, failed: false });
  const onSizeRef = useRef(onSize);
  onSizeRef.current = onSize;
  const current = state.src === src ? state : { src, fit: null, failed: false };

  function measure(image: HTMLImageElement | null) {
    if (!image || !image.complete || !image.naturalWidth) return;
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    setState({ src, fit: coverFit(size.width, size.height), failed: false });
    onSizeRef.current?.(size);
  }
  // The picture may finish loading before React attaches onLoad (server HTML, cached file): measure on mount too.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- measure() reads only the ref and the current src
  useEffect(() => { measure(imageRef.current); }, [src]);

  if (current.failed) return <>{fallback}</>;
  const fill = current.fit === "fill";
  const placement = fill
    ? "inset-0 h-full w-full object-cover"
    : `left-0 top-1/2 h-auto w-full -translate-y-1/2${phoneRules ? " max-sm:left-1/2 max-sm:w-[133.334%] max-sm:-translate-x-1/2" : ""}`;
  const failed = () => setState({ src, fit: null, failed: true });
  return <>
    {/* eslint-disable-next-line @next/next/no-img-element -- decorative blurred copy of the same file (one download) */}
    {!fill && <img src={src} alt="" aria-hidden="true" data-store-cover-backdrop="" decoding="async" className="pointer-events-none absolute inset-0 h-full w-full scale-110 select-none object-cover blur-2xl"/>}
    {/* eslint-disable-next-line @next/next/no-img-element -- the shop's own uploaded file, shown as it is (no resize service, like StorefrontImage's unoptimized next/image) */}
    <img
      ref={imageRef}
      src={src}
      alt={alt}
      data-store-cover-image=""
      data-fit={current.fit ?? "unknown"}
      decoding="async"
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      onLoad={(event) => measure(event.currentTarget)}
      onError={failed}
      className={`pointer-events-none absolute max-w-none select-none ${placement}`}
    />
  </>;
}
