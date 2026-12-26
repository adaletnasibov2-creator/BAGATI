"use client";

import Image from "next/image";
import { useState } from "react";
import { ImageOff } from "lucide-react";

// SMALL-FIXES-2 (G): no blur placeholder. It was a flat #EEF3F0 rectangle, the colour the photo frame already has
// (components/product-card.tsx bg-surface-sunken = --bagati-section #eef3f0), and next/image wrote it as about 0.85 KB of
// inline style on every photo of every list page.
// DESIGN-POLISH-1B: while the photo loads, the loading pages' own shimmer (.bagati-skeleton, still under reduced motion) lies
// behind it. The frame is a fixed square, so nothing moves when the photo arrives.

/** `showSecond` (the card sets it on the first mouse hover): only then is the second photo requested; it fades in once loaded. */
export default function ProductCardImage({
  src,
  secondarySrc,
  alt,
  sizes,
  showSecond = false,
}: {
  src: string | null | undefined;
  secondarySrc?: string | null;
  alt: string;
  sizes: string;
  showSecond?: boolean;
}) {
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const [loadedSources, setLoadedSources] = useState<string[]>([]);
  const primarySrc = [src, secondarySrc].find((image) => image && !failedSources.includes(image));
  const hoverSrc = showSecond && src && secondarySrc && secondarySrc !== src && primarySrc === src && !failedSources.includes(secondarySrc)
    ? secondarySrc
    : null;

  if (!primarySrc) {
    return (
      <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-surface-page to-surface-sunken text-xs text-fg-muted">
        <ImageOff aria-hidden="true" size={24} />
        <span>Şəkil yoxdur</span>
      </span>
    );
  }

  const remote = (image: string) => /^https?:\/\//i.test(image);

  return (
    <>
      {!loadedSources.includes(primarySrc) && <span aria-hidden="true" className="bagati-skeleton absolute inset-0" />}
      <Image
        src={primarySrc}
        alt={alt}
        fill
        unoptimized={remote(primarySrc)}
        sizes={sizes}
        onLoad={() => setLoadedSources((current) => [...current, primarySrc])}
        onError={() => setFailedSources((current) => [...current, primarySrc])}
        data-card-photo=""
        className="object-cover"
      />
      {hoverSrc && (
        <Image
          src={hoverSrc}
          alt={alt}
          aria-hidden="true"
          fill
          unoptimized={remote(hoverSrc)}
          sizes={sizes}
          onLoad={() => setLoadedSources((current) => [...current, hoverSrc])}
          onError={() => setFailedSources((current) => [...current, hoverSrc])}
          data-card-photo=""
          data-card-second={loadedSources.includes(hoverSrc) ? "ready" : "loading"}
          className="pointer-events-none bg-surface-sunken object-cover"
        />
      )}
    </>
  );
}
