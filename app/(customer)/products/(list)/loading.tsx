import { PRODUCT_GRID_WITH_SIDEBAR_CLASS } from "@/components/product-layout";
import { ProductCardSkeleton } from "@/components/product-card";
import { Skeleton, SkeletonRegion, SkeletonText } from "@/components/ui/skeleton";

/**
 * Product list while the server renders it: title, filter fields, category sidebar (from lg) and a card grid with the
 * page's own columns. The (list) route group keeps it off the product detail pages (/products/[productId]).
 * DESIGN-PRO-1 phase 4: the same places and heights as the page, so the products do not move when it arrives.
 */
export default function ProductListLoading() {
  return <SkeletonRegion label="Məhsullar yüklənir…" className="container pb-10 pt-4 sm:pt-7 md:pb-14">
    <Skeleton rounded="full" className="h-4 w-36" />
    <Skeleton rounded="full" className="mt-1 h-8 w-56 max-w-full lg:h-9" />
    <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-12 lg:border-y lg:border-line lg:py-4">
      <Skeleton className="col-span-2 h-[50px] lg:col-span-3" />
      <Skeleton rounded="full" className="col-span-2 -mb-1 h-[18px] w-28 sm:-mb-2 lg:hidden" />
      <Skeleton className="col-span-2 h-[50px] sm:col-span-1 lg:col-span-3" />
      <Skeleton className="h-[50px] lg:col-span-2" />
      <Skeleton className="h-[50px] lg:col-span-2" />
      <Skeleton className="h-[50px] lg:col-span-2" />
      <Skeleton className="h-[50px] sm:col-span-2 lg:col-span-12 lg:w-36" />
    </div>
    <Skeleton className="mt-2 h-[50px] sm:mt-3 lg:hidden" />
    <div className="lg:mt-6 lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-6">
      <div className="hidden border-r border-line pr-3 lg:block">
        <SkeletonText lines={8} />
      </div>
      <div className={`mt-4 lg:mt-0 ${PRODUCT_GRID_WITH_SIDEBAR_CLASS}`}>
        {Array.from({ length: 8 }, (_, index) => <ProductCardSkeleton key={index} />)}
      </div>
    </div>
  </SkeletonRegion>;
}
