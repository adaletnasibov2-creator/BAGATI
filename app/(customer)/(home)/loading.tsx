import { HERO_BOX } from "@/components/home/hero-box";
import { PRODUCT_SHELF_TRACK_CLASS } from "@/components/product-layout";
import { ProductCardSkeleton } from "@/components/product-card";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

/**
 * Home page while the server renders it, in the same order and sizes as the real page (DESIGN-PRO-1): the category circles,
 * the banner box and one product shelf. From 1024 px the banner is
 * first. At least one screen high, so the footer is never seen and then pushed down. The (home) route group keeps this skeleton
 * to "/" only; a loading.tsx directly in
 * (customer) would also show on every other customer page.
 */
export default function HomeLoading() {
  return <SkeletonRegion label="Ana səhifə yüklənir…" className="min-h-screen overflow-hidden bg-white">
    <div className="flex flex-col">
      <div className="container pt-3.5 sm:pt-5 lg:order-2">
        <div className="-mx-3.5 flex gap-1 overflow-hidden px-2 sm:gap-3 lg:mx-0 lg:justify-between lg:gap-0 lg:px-0">
          {Array.from({ length: 12 }, (_, index) => <div key={index} className="flex w-[5.25rem] shrink-0 flex-col items-center gap-1.5 sm:w-24 sm:gap-2 lg:w-20">
            <Skeleton rounded="full" className="h-16 w-16 sm:h-[84px] sm:w-[84px] lg:h-[72px] lg:w-[72px]" />
            <Skeleton rounded="full" className="h-[1.0625rem] w-14 sm:h-5" />
          </div>)}
        </div>
      </div>
      <div className="container pt-3 sm:pt-5 lg:order-1">
        <div className={HERO_BOX}><Skeleton rounded="none" className="absolute inset-x-0 top-0 aspect-[4/1] lg:left-auto lg:h-full lg:w-1/2" /></div>
      </div>
    </div>
    <div className="container mt-2.5 pt-1 sm:mt-6 sm:py-5">
      <Skeleton className="mb-2.5 mt-1.5 h-8 w-56 sm:mb-4" />
      <div className={`overflow-hidden ${PRODUCT_SHELF_TRACK_CLASS}`}>
        {Array.from({ length: 6 }, (_, index) => <ProductCardSkeleton key={index} />)}
      </div>
    </div>
  </SkeletonRegion>;
}
