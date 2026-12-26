"use client";

// A client component since SCALE-FIX-3 (B2): the server sends each card's props (about 0.3 KB) instead of its rendered
// element tree with every class string (about 2.9 KB per card, 140 KB of payload for the 48 cards of /products). The
// HTML is the same. The card code was already in the browser bundle (the favourites page renders it).
import Link from "next/link";
import { useState } from "react";
import { PRODUCT_CARD_IMAGE_SIZES } from "@/components/product-layout";
import { FavoriteToggle } from "@/components/favorite-toggle";
import ProductCardImage from "@/components/product-card-image";
import { QuickAddToCart } from "@/components/quick-add-to-cart";
import { badgeClass } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { getProductDiscount } from "@/lib/product-card-pricing";
import { formatPrice } from "@/lib/price";
import type { ProductRating } from "@/lib/product-ratings";
import { REVIEW_TEXT } from "@/lib/review-text";

type ProductCardProps = {
  id: string;
  name: string;
  price: string;
  store: string;
  storeHref?: string;
  storeIsPro?: boolean;
  campaignName?: string | null;
  discountLabel?: string | null;
  image?: string | null;
  secondaryImage?: string | null;
  originalPrice?: string | null;
  badge?: "Yeni" | null;
  stock?: number;
  lowStockThreshold?: number;
  variantCount?: number;
  /** REVIEWS-1: only for a product with at least one real review (lib/product-ratings.ts); nothing is shown without it. */
  rating?: ProductRating | null;
};

/** In-card focus ring: 2 px primary green drawn inside the element (cards clip overflow). */
const insetFocus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-focus";

/** Corner badge on the photo: solid sale red for a discount or campaign, brand green for "Yeni". */
const photoBadge = "pointer-events-none absolute left-2 top-2 max-w-[calc(100%-3.5rem)] rounded-md px-1.5 py-1 text-xs font-bold leading-none text-white";

/**
 * The one product card of the public site (home shelves, /products and search, /categories, /deals,
 * /new-products, store pages, favourites). DESIGN-PRO-1: no frame; the photo fills a rounded square and carries the discount
 * badge, the heart and the round cart button; below it the price (sale red and larger than the struck-through old price),
 * the name, then the stars and the store. DESIGN-POLISH-1B: the lines under the name are one block with a fixed minimum height
 * right below the name; hover and press are CSS only (`.bagati-product-card` in app/globals.css), and the second photo is asked
 * for at the first mouse hover. A sold-out product has a muted photo and name.
 */
export function ProductCard({ id, name, price, originalPrice, store, storeHref, storeIsPro, campaignName, discountLabel, image, secondaryImage, badge, stock, lowStockThreshold, variantCount, rating }: ProductCardProps) {
  const { discounted, percentOff } = getProductDiscount(price, originalPrice);
  const badgeLabel = discounted
    ? discountLabel || (percentOff ? `−${percentOff}%` : "Endirim")
    : campaignName
      ? discountLabel || "Kampaniya"
      : badge;
  // Same rule as the cart button (components/quick-add-to-cart.tsx).
  const soldOut = stock !== undefined && stock <= 0;
  const [hovered, setHovered] = useState(false);

  return (
    // relative: contains every sr-only (position:absolute) text of the card, so a card scrolled out of a carousel never widens the page.
    <article className="bagati-product-card group relative flex h-full min-w-0 flex-col" onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(true); }}>
      <div className="relative overflow-hidden rounded-card">
        <Link
          href={`/products/${id}`}
          aria-label={`${name} məhsuluna bax`}
          className={cx("relative block aspect-square overflow-hidden rounded-card bg-surface-sunken transition-[filter] duration-150 active:brightness-95 motion-reduce:transition-none focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-focus", soldOut && "opacity-60")}
        >
          <ProductCardImage
            src={image}
            secondarySrc={secondaryImage}
            alt={name}
            sizes={PRODUCT_CARD_IMAGE_SIZES}
            showSecond={hovered}
          />
        </Link>
        {badgeLabel && (
          <span className={cx(photoBadge, discounted || campaignName ? "bg-sale" : "bg-primary")}>
            {badgeLabel}
          </span>
        )}
        <div className="absolute right-0.5 top-0.5">
          <FavoriteToggle productId={id} compact />
        </div>
        <QuickAddToCart productId={id} stock={stock} />
      </div>

      <div className="flex flex-col pt-2">
        {/* Both prices share one line; only very long prices wrap (nothing is cut off). */}
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <p className={cx("text-[1.0625rem] font-bold leading-6 tabular-nums tracking-tight sm:text-lg sm:leading-6", discounted ? "text-sale" : "text-fg")}>
            {formatPrice(price)}
          </p>
          {discounted && (
            <del className="text-[0.75rem] tabular-nums text-fg-muted sm:text-xs">
              <span className="sr-only">Əvvəlki qiymət: </span>
              {formatPrice(originalPrice)}
            </del>
          )}
        </div>
        <Link
          href={`/products/${id}`}
          className={cx("mt-0.5 line-clamp-2 rounded-sm text-sm leading-5 transition-colors group-hover:text-primary", soldOut ? "text-fg-muted" : "text-fg-body", insetFocus, "focus-visible:outline-offset-0")}
        >
          {name}
        </Link>
        {/* One block right under the name: store line, then variants and low stock side by side when they fit. The minimum height
            is these two lines (24 + 18 px), so a card without the second line is as tall as its neighbour. */}
        <div className="mt-0.5 flex min-h-[2.625rem] flex-wrap content-start items-center gap-x-2">
          {/* Stars and store: the store name moves to its own line when both do not fit, so it is not cut off. */}
          <div className="flex w-full min-w-0 flex-wrap items-center gap-x-1.5 text-[0.75rem] leading-[1.125rem] text-fg-muted sm:gap-x-2 sm:text-xs">
            {rating ? <span role="img" aria-label={REVIEW_TEXT.summaryLabel(rating.average, rating.count)} className="shrink-0 font-medium text-fg-secondary"><span className="text-gold-700">★</span> {rating.average} ({rating.count})</span> : null}
            {storeHref ? (
              <Link
                href={storeHref}
                className={cx("block min-w-0 max-w-full truncate rounded-sm py-[3px] transition-colors hover:text-primary hover:underline", insetFocus, "focus-visible:outline-offset-0")}
              >
                {store}
              </Link>
            ) : (
              <p className="min-w-0 max-w-full truncate py-[3px]">
                {store}
              </p>
            )}
            {storeIsPro && (
              <span className={cx("shrink-0", badgeClass("neutral"))}>
                PRO mağaza
              </span>
            )}
          </div>
          {((variantCount !== undefined && variantCount > 0) || campaignName) && (
            <p className="line-clamp-2 text-xs text-fg-muted">
              {variantCount !== undefined && variantCount > 0 ? `${variantCount} variant seçimi` : null}
              {variantCount !== undefined && variantCount > 0 && campaignName ? " · " : null}
              {campaignName ? <span className="font-medium text-gold-700">{campaignName}</span> : null}
            </p>
          )}
          {stock !== undefined && stock > 0 && lowStockThreshold !== undefined && stock <= lowStockThreshold && (
            <p className="inline-flex items-center gap-1.5 text-xs font-medium text-gold-700">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-gold-400" />
              Az sayda qalıb
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

/** Same frame as ProductCard (rounded square photo, price, two name lines, store), for loading.tsx and client loading states. */
export function ProductCardSkeleton() {
  return (
    <div aria-hidden="true" className="flex h-full min-w-0 flex-col">
      <Skeleton rounded="card" className="aspect-square" />
      {/* min-h: price, two name lines and the block below them, as in the card. */}
      <div className="flex min-h-[7.25rem] flex-col gap-2 pt-3">
        <Skeleton rounded="full" className="h-5 w-1/2" />
        <SkeletonText lines={2} />
        <Skeleton rounded="full" className="h-3 w-2/5" />
      </div>
    </div>
  );
}
