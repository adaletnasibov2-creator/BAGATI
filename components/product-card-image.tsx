"use client";

import Image from "next/image";
import { useState } from "react";
import { ImageOff } from "lucide-react";

// SMALL-FIXES-2 (G): no blur placeholder. It was a flat #EEF3F0 rectangle, the colour the photo frame already has
// (components/product-card.tsx bg-surface-sunken = --bagati-section #eef3f0), and next/image wrote it as about 0.85 KB of
// inline style on every photo of every list page.

export default function ProductCardImage({
  src,
  secondarySrc,
  alt,
  sizes,
}: {
  src: string | null | undefined;
  secondarySrc?: string | null;
  alt: string;
  sizes: string;
}) {
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const primarySrc = [src, secondarySrc].find((image) => image && !failedSources.includes(image));
  const hoverSrc = src && secondarySrc && secondarySrc !== src && primarySrc === src && !failedSources.includes(secondarySrc)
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
      <Image
        src={primarySrc}
        alt={alt}
        fill
        unoptimized={remote(primarySrc)}
        sizes={sizes}
        onError={() => setFailedSources((current) => [...current, primarySrc])}
        className={`object-cover transition-[opacity,transform] duration-300 ease-out motion-reduce:transition-none ${hoverSrc ? "group-hover:opacity-0" : "motion-safe:group-hover:scale-[1.03]"}`}
      />
      {hoverSrc && (
        <Image
          src={hoverSrc}
          alt=""
          aria-hidden="true"
          fill
          unoptimized={remote(hoverSrc)}
          sizes={sizes}
          onError={() => setFailedSources((current) => [...current, hoverSrc])}
          className="pointer-events-none object-cover opacity-0 transition-opacity duration-300 ease-out group-hover:opacity-100 motion-reduce:transition-none"
        />
      )}
    </>
  );
}
