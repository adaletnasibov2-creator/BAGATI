/**
 * Home page data (SCALE-FIX-2 B3): banners, featured/popular/new/discounted shelves, the campaign shelf, campaigns and
 * the stores strip, cached in this process for HOME_PAGE_CACHE_TTL_MS.
 *
 * REGION-ALL-PRODUCTS-1 (owner decision 2026-12-19): always all cities. The page has no city parameter, so a visitor's
 * city can never hide a product or a store here.
 *
 * Before: about 15 Prisma calls (about 60 SQL statements in 5 waves) on every home visit; home was the slowest page in
 * the SCALE-1 load test. The queries, filters, order and eligibility rules below are the ones the page ran before.
 *
 * What is NOT in the cache:
 *   - anything per visitor: the home page reads no session, cookie or header. The signed-in header lives in the
 *     layout and favourites live in the browser, so the cached value is the same for every visitor;
 *   - site settings and the category tree: they have their own 30 s caches, invalidated when they are saved;
 *   - prices of the regular shelves: the page computes them at render time from the cached rows (a campaign that ends
 *     stops applying at once). The "Kampaniyada" shelf keeps its price from the load time (at most one TTL old).
 *
 * Freshness: an admin banner or homepage-selection save calls invalidateHomePageCache(), so this process shows it on
 * the next request. Other changes (products, stock, stores, campaigns, banner start/end times) show within the TTL.
 * Same multi-process note as lib/public-category-tree.ts: with several app processes, an invalidation reaches only
 * the process that handled the save; the others catch up within the TTL.
 *
 * Fallback: if the cache layer itself fails, the page reads straight from the database, as before. A failing database
 * read is not retried here (it surfaces as before, through the error page), so an outage does not double the load.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { createKeyedTtlCache, type KeyedTtlCache } from "@/lib/keyed-ttl-cache";
import { publicProductVisibilityWhere, publicStoreVisibilityWhere } from "@/lib/store-visibility";
import { selectHomepageCampaignProducts, type HomepageCampaign, type SelectedHomepageCampaignProduct } from "@/lib/homepage-campaign-products";
import { findHomepageCampaignProductBatches } from "@/lib/homepage-campaign-query";
import { resolvePublicStoreEligibility } from "@/lib/store-eligibility";
import { loadProductRatings, type ProductRating } from "@/lib/product-ratings";
import { productCardPromotionLinks, productCardScalarSelect, productCardStoreNameSelect } from "@/lib/product-card-select";

export const HOME_PAGE_CACHE_TTL_MS = 30_000;
/** One entry: the same data for every visitor. */
export const HOME_PAGE_CACHE_KEY = "home";
/** Stores in the strip when the admin selected none: up to 12, every city first (mixStoreCities). */
export const HOME_STORES_LIMIT = 12;

export type HomeStore = {
  id: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  city: { name: string };
  /** STORE-HOURS: information-only dot on the home store cards (decided in the browser, so the 30 s cache is fine). */
  openingTime: string | null;
  closingTime: string | null;
};
export type HomeProduct = {
  id: string;
  storeId: string;
  name: string;
  price: Prisma.Decimal;
  discountPrice: Prisma.Decimal | null;
  images: string[];
  store: { id: string; name: string };
  promotionProducts: { promotion: { id: string; storeId: string | null; name: string; startsAt: Date; endsAt: Date; isActive: boolean; discountType: string | null; discountValue: Prisma.Decimal | null } }[];
  inventory: { variantId?: string | null; quantity: number; reserved: number; lowStockThreshold: number }[];
  variants: { isActive: boolean; inventory: { quantity: number; reserved: number; lowStockThreshold: number }[] }[];
};
export type HomeBanner = { id: string; title: string; description: string; imageUrl: string; buttonLabel: string; href: string; startsAt: Date; endsAt: Date; isActive: boolean; sortOrder: number };
type PopularOrderRow = { productId: string; _sum: { quantity: number | null } };

export type HomePageData = {
  banners: HomeBanner[];
  featuredProducts: HomeProduct[];
  popular: HomeProduct[];
  newestVisible: HomeProduct[];
  promotionalById: Map<string, SelectedHomepageCampaignProduct>;
  discounted: HomeProduct[];
  eligibleCampaigns: HomepageCampaign[];
  homepageStores: HomeStore[];
  /** True when the stores strip shows the admin's selection (heading "Seçilmiş mağazalar"). */
  storesAreFeatured: boolean;
  hasHomepageContent: boolean;
  /** REVIEWS-1: stars of the shelf products that have real reviews (product id -> average and count). */
  ratings: Map<string, ProductRating>;
};

export function availableStock(inventory: HomeProduct["inventory"], variants: { inventory: HomeProduct["inventory"] }[] = []) {
  const rows = variants.length ? variants.flatMap((variant) => variant.inventory) : inventory.filter((row) => row.variantId == null);
  return rows.reduce((total, row) => total + Math.max(0, row.quantity - row.reserved), 0);
}

/**
 * DESIGN-POLISH-1B: the same products, the sold-out ones after the others; inside both groups the order stays. Called on the
 * ten products a shelf shows, so it never changes WHICH products are shown.
 */
export function soldOutLast<T extends Pick<HomeProduct, "inventory" | "variants">>(products: readonly T[]): T[] {
  const soldOut = (product: T) => availableStock(product.inventory, product.variants) <= 0;
  return [...products.filter((product) => !soldOut(product)), ...products.filter(soldOut)];
}

/**
 * A home shelf card (SCALE-FIX-2 A5): the card's columns only, the store's name and id (no PRO badge on home), stock
 * rows with the low-stock threshold, and only promotions that are on and not ended (lib/product-card-select.ts).
 */
export function homeProductCardSelect(now: Date) {
  return {
    ...productCardScalarSelect,
    store: { select: productCardStoreNameSelect },
    inventory: { select: { variantId: true, quantity: true, reserved: true, lowStockThreshold: true } },
    variants: { where: { isActive: true }, select: { isActive: true, inventory: { select: { quantity: true, reserved: true, lowStockThreshold: true } } } },
    promotionProducts: productCardPromotionLinks(now),
  } satisfies Prisma.ProductSelect;
}

/**
 * REGION-ALL-PRODUCTS-1: the stores of the strip. One store of every city first, then the other stores by name, no store
 * twice, at most `limit`. So a city with many stores cannot push the other cities off the home page.
 */
export function mixStoreCities<T extends { id: string }>(onePerCity: readonly T[], byName: readonly T[], limit = HOME_STORES_LIMIT): T[] {
  return [...new Map([...onePerCity, ...byName].map((store) => [store.id, store])).values()].slice(0, limit);
}

const homeStoreSelect = {
  id: true,
  name: true,
  description: true,
  logoUrl: true,
  latitude: true,
  longitude: true,
  openingTime: true,
  closingTime: true,
  city: { select: { name: true } },
} satisfies Prisma.StoreSelect;

/** The database reads of the home page: every public store and product, whatever the city (REGION-ALL-PRODUCTS-1). */
export async function loadHomePageData(db: PrismaClient, now: Date): Promise<HomePageData> {
  const storeFilter = publicStoreVisibilityWhere();
  const productFilter = publicProductVisibilityWhere();

  const [cityStores, storesByName, newest, popularRows, discountCandidates, campaigns, promotionalCampaigns, banners, featuredProductLinks, featuredStoreLinks] = await Promise.all([
    db.store.findMany({ where: storeFilter, distinct: ["cityId"], take: HOME_STORES_LIMIT, orderBy: [{ name: "asc" }, { id: "asc" }], select: homeStoreSelect }),
    db.store.findMany({ where: storeFilter, take: HOME_STORES_LIMIT, orderBy: [{ name: "asc" }, { id: "asc" }], select: homeStoreSelect }),
    db.product.findMany({
      where: productFilter,
      take: 10,
      orderBy: { createdAt: "desc" },
      select: homeProductCardSelect(now),
    }),
    db.orderItem.groupBy({
      by: ["productId"],
      where: { storeOrder: { status: "DELIVERED", store: storeFilter } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: "desc" } },
      take: 10,
    }),
    db.product.findMany({
      where: { ...productFilter, discountPrice: { not: null } },
      take: 40,
      // id breaks createdAt ties (bulk-created products share a timestamp), so the shelf is the same on every request.
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: homeProductCardSelect(now),
    }),
    db.promotion.findMany({
      where: {
        isActive: true,
        startsAt: { lte: now },
        endsAt: { gte: now },
        OR: [{ storeId: null }, { store: storeFilter }],
      },
      select: {
        id: true,
        storeId: true,
        name: true,
        startsAt: true,
        endsAt: true,
        isActive: true,
        discountType: true,
        discountValue: true,
        store: { select: { name: true, isActive: true, status: true, subscription: { select: { status: true, currentPeriodEnd: true, plan: { select: { slug: true, isActive: true } } } } } },
      },
      orderBy: { endsAt: "asc" },
      take: 4,
    }),
    db.promotion.findMany({
      where: {
        storeId: { not: null }, isActive: true, startsAt: { lte: now }, endsAt: { gte: now }, store: storeFilter,
        products: { some: { product: { status: "ACTIVE", store: storeFilter, OR: [
          { variants: { none: { isActive: true } }, inventory: { some: { variantId: null, quantity: { gt: db.inventory.fields.reserved } } } },
          { variants: { some: { isActive: true, inventory: { some: { quantity: { gt: db.inventory.fields.reserved } } } } } },
        ] } } },
      },
      select: { id: true, storeId: true, name: true, startsAt: true, endsAt: true, isActive: true, discountType: true, discountValue: true, store: { select: { name: true } } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: 8,
    }),
    db.homeBanner.findMany({
      where: { isActive: true, startsAt: { lte: now }, endsAt: { gte: now } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
      take: 8,
    }),
    db.homepageFeaturedProduct.findMany({ orderBy: { position: "asc" }, select: { productId: true }, take: 12 }),
    db.homepageFeaturedStore.findMany({ orderBy: { position: "asc" }, select: { storeId: true }, take: 12 }),
  ]) as [HomeStore[], HomeStore[], HomeProduct[], PopularOrderRow[], HomeProduct[], HomepageCampaign[], HomepageCampaign[], HomeBanner[], { productId: string }[], { storeId: string }[]];

  const stores = mixStoreCities(cityStores, storesByName);

  // One query for all campaigns (was one per campaign); first 10 per campaign, same filter and order.
  const campaignProductsByPromotion = await findHomepageCampaignProductBatches(db, promotionalCampaigns, storeFilter, 10);

  const featuredProductIds = featuredProductLinks.map((item) => item.productId);
  const featuredStoreIds = featuredStoreLinks.map((item) => item.storeId);

  const [popularProductsResult, featuredProductsResult, selectedStores] = await Promise.all([
    popularRows.length
      ? db.product.findMany({
        where: { ...productFilter, id: { in: popularRows.map((row) => row.productId) } },
        select: homeProductCardSelect(now),
      })
      : Promise.resolve([]),
    featuredProductIds.length
      ? db.product.findMany({
          where: { ...productFilter, id: { in: featuredProductIds } },
          select: homeProductCardSelect(now),
        })
      : Promise.resolve([]),
    featuredStoreIds.length
      ? db.store.findMany({
          where: { ...storeFilter, id: { in: featuredStoreIds } },
          select: homeStoreSelect,
        })
      : Promise.resolve([]),
  ]);
  const homepageEligibilityStoreIds = await resolvePublicStoreEligibility([
    ...stores.map((store) => store.id),
    ...newest.map((product) => product.storeId),
    ...discountCandidates.map((product) => product.storeId),
    ...(popularProductsResult as HomeProduct[]).map((product) => product.storeId),
    ...(featuredProductsResult as HomeProduct[]).map((product) => product.storeId),
    ...selectedStores.map((store) => store.id),
    ...campaigns.flatMap((campaign) => campaign.storeId ? [campaign.storeId] : []),
    ...promotionalCampaigns.flatMap((campaign) => campaign.storeId ? [campaign.storeId] : []),
    ...campaignProductsByPromotion.flatMap((batch) => batch.map((row) => row.product.storeId)),
  ], db, now);
  const eligibleStores = stores.filter((store) => homepageEligibilityStoreIds.has(store.id));
  const eligibleNewest = newest.filter((product) => homepageEligibilityStoreIds.has(product.storeId));
  const eligibleDiscountCandidates = discountCandidates.filter((product) => homepageEligibilityStoreIds.has(product.storeId));
  const eligibleCampaigns = campaigns.filter((campaign) => !campaign.storeId || homepageEligibilityStoreIds.has(campaign.storeId));
  const eligiblePromotionalCampaignEntries = promotionalCampaigns.flatMap((campaign, index) =>
    campaign.storeId && homepageEligibilityStoreIds.has(campaign.storeId)
      ? [{
        campaign,
        products: campaignProductsByPromotion[index].filter((row) => homepageEligibilityStoreIds.has(row.product.storeId)),
      }]
      : [],
  );
  const popularProducts = (popularProductsResult as HomeProduct[]).filter((product) => homepageEligibilityStoreIds.has(product.storeId));
  const featuredProductsById = (featuredProductsResult as HomeProduct[]).filter((product) => homepageEligibilityStoreIds.has(product.storeId));
  const eligibleSelectedStores = selectedStores.filter((store) => homepageEligibilityStoreIds.has(store.id));
  const popularById = new Map(popularProducts.map((product) => [product.id, product]));
  const featuredProductsByIdMap = new Map(featuredProductsById.map((product) => [product.id, product]));
  const featuredProducts = featuredProductIds.flatMap((id) => {
    const product = featuredProductsByIdMap.get(id);
    return product ? [product] : [];
  });
  const selectedStoresById = new Map(eligibleSelectedStores.map((store) => [store.id, store]));
  const featuredStores = featuredStoreIds.flatMap((id) => {
    const store = selectedStoresById.get(id);
    return store ? [store] : [];
  });
  const homepageStores = featuredStores.length ? featuredStores : eligibleStores;
  const promotionalById = selectHomepageCampaignProducts(
    eligiblePromotionalCampaignEntries.map(({ campaign }) => campaign),
    eligiblePromotionalCampaignEntries.map(({ products }) => products.map((row) => row.product)),
    now,
    10,
  );
  const promotedIds = new Set(promotionalById.keys());
  const popular = popularRows.flatMap((row) => {
    const product = popularById.get(row.productId);
    return product && !promotedIds.has(product.id) && !featuredProductIds.includes(product.id) ? [product] : [];
  });
  const newestVisible = eligibleNewest.filter((product) => !promotedIds.has(product.id));
  const discounted = eligibleDiscountCandidates
    .filter(
      (product) =>
        product.discountPrice !== null &&
        Number(product.discountPrice) > 0 &&
        Number(product.discountPrice) < Number(product.price) &&
        !promotedIds.has(product.id),
    )
    .slice(0, 10);
  const hasHomepageContent = homepageStores.length > 0
    || featuredProducts.length > 0
    || popular.length > 0
    || newestVisible.length > 0
    || discounted.length > 0
    || promotionalById.size > 0
    || eligibleCampaigns.length > 0;
  const ratings = await loadProductRatings(db, [...[...featuredProducts, ...popular, ...newestVisible, ...discounted].map((product) => product.id), ...promotionalById.keys()]);

  return {
    banners,
    featuredProducts,
    popular: soldOutLast(popular),
    newestVisible: soldOutLast(newestVisible),
    promotionalById,
    discounted: soldOutLast(discounted),
    eligibleCampaigns,
    homepageStores,
    storesAreFeatured: featuredStores.length > 0,
    hasHomepageContent,
    ratings,
  };
}

export type HomePageDataReaderDeps = {
  load: (now: Date) => Promise<HomePageData>;
  clock?: () => number;
  log?: (line: string) => void;
  /** Tests only: a cache to use instead of a new one. */
  cache?: KeyedTtlCache<string, HomePageData>;
};

export function createHomePageDataReader(deps: HomePageDataReaderDeps) {
  const clock = deps.clock ?? Date.now;
  const log = deps.log ?? ((line: string) => console.error(line));
  const cache = deps.cache ?? createKeyedTtlCache<string, HomePageData>({ ttlMs: HOME_PAGE_CACHE_TTL_MS, maxKeys: 1, clock });
  // Errors thrown by the database read itself (as opposed to the cache layer).
  const loadErrors = new WeakSet<object>();
  const load = async () => {
    try {
      return await deps.load(new Date(clock()));
    } catch (error) {
      if (error && typeof error === "object") loadErrors.add(error);
      throw error;
    }
  };
  return {
    async read(): Promise<HomePageData> {
      try {
        return await cache.get(HOME_PAGE_CACHE_KEY, load);
      } catch (error) {
        if (error && typeof error === "object" && loadErrors.has(error)) throw error;
        const name = error instanceof Error ? error.name : "unknown";
        log(JSON.stringify({ event: "home_page_cache.failed", error: name }));
        return deps.load(new Date(clock()));
      }
    },
    invalidate: () => cache.invalidate(),
    size: () => cache.size(),
  };
}

/** Kept on globalThis so route handlers and pages share one instance even if the bundler duplicates this module. */
const globalForHomeCache = globalThis as unknown as { bagatiHomePageReader?: ReturnType<typeof createHomePageDataReader> };
function homePageReader() {
  return globalForHomeCache.bagatiHomePageReader ??= createHomePageDataReader({
    load: async (now) => {
      const { prisma } = await import("@/lib/prisma");
      return loadHomePageData(prisma, now);
    },
  });
}

export function getHomePageData(): Promise<HomePageData> {
  return homePageReader().read();
}

/** Call after a committed admin save of home banners or the homepage selections. */
export function invalidateHomePageCache(): void {
  homePageReader().invalidate();
}
