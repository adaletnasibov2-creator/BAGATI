import Link from "next/link";
import { ArrowRight, ChevronRight, MapPin } from "lucide-react";
import { ProductCard } from "@/components/product-card";
import { CategoryIcon } from "@/components/category-icon";
import { CategoryStrip } from "@/components/home/category-strip";
import { HeroCarousel } from "@/components/home/hero-carousel";
import { ProductShelf } from "@/components/home/product-shelf";
import { HomeSectionHeading } from "@/components/home/section-heading";
import { StoreStrip } from "@/components/home/store-strip";
import { TrustRow } from "@/components/home/trust-row";
import { calculateEffectivePrice } from "@/lib/promotion-pricing";
import { productPromotions } from "@/lib/promotion-pricing";
import { getSiteSettings } from "@/lib/site-settings";
import { getPublicCategoryData } from "@/lib/public-category-tree";
import type { HomepageCampaign } from "@/lib/homepage-campaign-products";
import { availableStock, getHomePageData, HOME_STORES_LIMIT, type HomeProduct } from "@/lib/home-page-data";
import type { ProductRating } from "@/lib/product-ratings";
import type { Metadata } from "next";
import { getSetting } from "@/lib/settings/read";
import { SETTING_KEYS } from "@/lib/settings/registry";
import { canonicalMetadata, homeSharePreviewMetadata } from "@/lib/share-preview";
import { homeJsonLd, serializeJsonLd } from "@/lib/structured-data";

export const dynamic = "force-dynamic";

/**
 * SMALL-FIXES-1 D: share preview (og:* / twitter:*) for the home page from the existing settings only (same cached
 * reads as the root layout). The <title> and description stay the root defaults; og:url is the site root.
 */
export async function generateMetadata(): Promise<Metadata> {
  const [settings, description, ogTitle, ogDescription] = await Promise.all([
    getSiteSettings(),
    getSetting<string>(SETTING_KEYS.seoDefaultDescription),
    getSetting<string>(SETTING_KEYS.seoDefaultOgTitle),
    getSetting<string>(SETTING_KEYS.seoDefaultOgDescription),
  ]);
  // SMALL-FIXES-2: + rel=canonical to the site root (= og:url), absolute from APP_BASE_URL, left out without a valid base.
  return { ...homeSharePreviewMetadata({ siteName: settings.siteName, description: description ?? null, ogTitle: ogTitle ?? null, ogDescription: ogDescription ?? null }), ...canonicalMetadata("/") };
}

/** DESIGN-PRO-1: pale rings of the category circles, used in turn (tailwind.config.ts `tile`; decoration only). */
const CATEGORY_RINGS = ["bg-tile-1", "bg-tile-2", "bg-tile-3", "bg-tile-4", "bg-tile-5", "bg-tile-6", "bg-tile-7", "bg-tile-8"];

/** The tinted sale section: edge to edge on phones, a rounded box in the page width from 1024 px. */
const SALE_SECTION = "mt-2.5 bg-sale-tint pb-1 sm:mt-6 lg:mx-auto lg:w-[min(1440px,calc(100%-56px))] lg:rounded-feature";

/**
 * Order (DESIGN-PRO-1): categories, banner, then products at once (discounts, campaigns, the admin's choice, popular, new),
 * so a phone shows whole product cards on its first screen; the trust points and stores follow. From 1024 px the banner comes
 * before the categories (DESIGN-PRO-1-FIX-1, `lg:order-*`); phones and tablets keep the approved order.
 */
export default async function HomePage() {
  // REGION-ALL-PRODUCTS-1: products and stores of every city, for every visitor; an old ?city= link is ignored here.
  // Shelves, banners, campaigns and stores come from a 30 s cache (lib/home-page-data.ts, SCALE-FIX-2 B3);
  // nothing per visitor is in it. Categories and settings keep their own 30 s caches.
  const [categories, settings, home] = await Promise.all([
    // Top-levels with visible products, in sortOrder (hidden when empty; owner decision 2026-11-15).
    getPublicCategoryData().then((data) => data.tree),
    getSiteSettings(),
    getHomePageData(),
  ]);
  const { banners, featuredProducts, popular, newestVisible, promotionalById, discounted, eligibleCampaigns, homepageStores, storesAreFeatured, hasHomepageContent, ratings } = home;
  // SEO-1: WebSite + Organization (name, url, logo); left out without a valid APP_BASE_URL. No SearchAction.
  const siteJsonLd = homeJsonLd();

  return (
    <div className="overflow-hidden bg-white pb-2 text-fg">
      {siteJsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(siteJsonLd) }}/>}
      <div className="flex flex-col">
        {categories.length > 0 && <section className="container pt-3.5 sm:pt-5 lg:order-2" aria-labelledby="categories-title">
          <h2 id="categories-title" className="sr-only">Nə axtarırsan?</h2>
          <CategoryStrip label="Məhsul kateqoriyaları">
            {categories.map((category, index) => (
              // min-w-min: a tile is never narrower than the longest word of its name, so no word is broken in the middle.
              <Link key={category.id} href={`/products?category=${encodeURIComponent(category.slug)}`} className="group flex w-[5.25rem] min-w-min shrink-0 flex-col items-center gap-1.5 rounded-card text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus sm:w-24 sm:gap-2 lg:w-auto lg:max-w-36 lg:flex-[1_0_5rem]">
                <span className={`block h-16 w-16 shrink-0 rounded-full p-1 transition-transform duration-200 ease-out motion-safe:group-active:scale-95 motion-reduce:transition-none sm:h-[84px] sm:w-[84px] sm:p-1.5 lg:h-[72px] lg:w-[72px] lg:p-1 ${CATEGORY_RINGS[index % CATEGORY_RINGS.length]}`}>
                  <CategoryIcon category={category} size="large" round />
                </span>
                <span className="line-clamp-2 px-0.5 text-xs font-medium leading-[1.0625rem] text-fg transition-colors group-hover:text-primary sm:text-sm sm:leading-5 lg:text-[0.8125rem] lg:leading-[1.125rem]">{category.name}</span>
              </Link>
            ))}
          </CategoryStrip>
        </section>}

        <section className="container pt-3 sm:pt-5 lg:order-1">
          <HeroCarousel banners={banners} />
        </section>
      </div>

      {discounted.length > 0 && (
        <div className={SALE_SECTION}>
          <ProductShelf id="discounted-products" eyebrow="Real qiymət fərqi ilə" title="Endirimli məhsullar" href="/deals" actionLabel="Hamısına bax" count={discounted.length}>
            <HomeProductCards products={discounted} ratings={ratings} />
          </ProductShelf>
        </div>
      )}
      {promotionalById.size > 0 && (
        <div className={SALE_SECTION}>
          <ProductShelf id="campaign-products" eyebrow="Mağazaların aktiv təklifləri" title="Kampaniyada" href="/deals" actionLabel="Hamısına bax" count={Math.min(promotionalById.size, 10)}>
            {[...promotionalById.values()].slice(0, 10).map(({ product, campaign, price, basePrice, discountLabel }) => (
              <div key={product.id} className="min-w-0 snap-start">
                <ProductCard
                  id={product.id}
                  name={product.name}
                  price={price}
                  originalPrice={basePrice}
                  store={product.store.name}
                  storeHref={`/stores/${product.store.id}`}
                  campaignName={campaign.name}
                  discountLabel={discountLabel}
                  image={product.images[0]}
                  secondaryImage={product.images[1]}
                  stock={availableStock(product.inventory, product.variants)}
                  lowStockThreshold={Math.max(0, ...(product.variants.length ? product.variants.flatMap((variant: any) => variant.inventory) : product.inventory).map((row: any) => row.lowStockThreshold))}
                  variantCount={product.variants.filter((variant: any) => variant.inventory.some((row: any) => row.quantity > row.reserved)).length || undefined}
                  rating={ratings.get(product.id)}
                />
              </div>
            ))}
          </ProductShelf>
        </div>
      )}

      {featuredProducts.length > 0 && (
        <ProductShelf id="featured-products" eyebrow="BAGATI seçimi" title="Seçilmiş məhsullar" href="/products" actionLabel="Hamısına bax" count={featuredProducts.length}>
          <HomeProductCards products={featuredProducts} ratings={ratings} />
        </ProductShelf>
      )}
      {popular.length > 0 && (
        <ProductShelf id="popular-products" eyebrow="Çatdırılmış sifarişlər əsasında" title="Populyar məhsullar" href="/products" actionLabel="Hamısına bax" count={Math.min(popular.length, 10)}>
          <HomeProductCards products={popular.slice(0, 10)} ratings={ratings} />
        </ProductShelf>
      )}
      {newestVisible.length > 0 && (
        <ProductShelf id="new-products" eyebrow="Mağazaların son əlavələri" title="Yeni məhsullar" href="/new-products" actionLabel="Hamısına bax" count={Math.min(newestVisible.length, 10)}>
          <HomeProductCards products={newestVisible.slice(0, 10)} ratings={ratings} />
        </ProductShelf>
      )}

      <TrustRow />

      {eligibleCampaigns.length > 0 && (
        <section className="py-3 sm:py-5" aria-labelledby="campaigns-title">
          <div className="container">
            <HomeSectionHeading id="campaigns-title" eyebrow="Mağazaların aktiv təklifləri" title="Kampaniyalar" href="/deals" />
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
              {eligibleCampaigns.map((campaign) => <CampaignCard key={campaign.id} campaign={campaign} />)}
            </div>
          </div>
        </section>
      )}

      {homepageStores.length > 0 && (
        <section className="mt-3 bg-surface-page py-5 sm:mt-5 sm:py-8" aria-labelledby="stores-title">
          <div className="container">
            <HomeSectionHeading id="stores-title" eyebrow={storesAreFeatured ? "BAGATI seçimi" : "Bütün mağazalar"} title={storesAreFeatured ? "Seçilmiş mağazalar" : "Mağazalar"} href="/stores" wrapOnPhone>
              <Link href="/stores/map" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-line-strong bg-white px-4 text-sm font-semibold text-fg-body transition-[border-color,color,transform] motion-safe:active:scale-95 hover:border-primary hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none">
                <MapPin aria-hidden="true" size={16} /><span className="hidden sm:inline">Xəritəyə bax</span><span className="sr-only sm:hidden">Xəritəyə bax</span>
              </Link>
            </HomeSectionHeading>
            <StoreStrip stores={homepageStores.slice(0, storesAreFeatured ? 4 : HOME_STORES_LIMIT)} />
          </div>
        </section>
      )}

      <section className="container pt-6 sm:pt-10" aria-labelledby="seller-cta-title">
        <div className="bagati-on-dark relative isolate overflow-hidden rounded-feature bg-primary px-5 py-6 text-white sm:flex sm:items-center sm:justify-between sm:gap-8 sm:px-10 sm:py-10">
          {/* Decorative gold line-art arcs (CSS only). */}
          <span aria-hidden="true" className="absolute -right-20 -top-28 -z-10 h-80 w-80 rounded-full border border-[rgba(199,154,82,0.45)] sm:right-[6%] sm:h-[26rem] sm:w-[26rem]" />
          <span aria-hidden="true" className="absolute -right-6 -top-14 -z-10 h-52 w-52 rounded-full border border-[rgba(199,154,82,0.28)] sm:right-[14%] sm:h-72 sm:w-72" />
          <div className="max-w-2xl">
            <p className="hidden text-kicker uppercase text-gold-200 sm:block">
              BAGATI-də satıcı ol
            </p>
            <h2 id="seller-cta-title" className="text-h2 text-white sm:mt-2 sm:font-bold">Mağazanı BAGATI-də aç</h2>
            <p className="mt-2 text-body text-white/85">Müraciətə başla və mağazan üçün hesab yarat.</p>
          </div>
          <Link href="/vendor/apply" className="mt-6 inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-gold-100 px-6 text-body font-semibold text-fg shadow-subtle transition-colors hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bagati-gold motion-reduce:transition-none sm:mt-0">
            Satıcı ol<ArrowRight aria-hidden="true" size={16} />
          </Link>
        </div>
      </section>

      {!hasHomepageContent && (
        <section className="container pb-9 pt-1 sm:pb-12">
          <div className="rounded-card border border-line bg-white p-6 sm:p-8">
            <p className="text-kicker uppercase text-gold-700">{settings.siteName}</p>
            <h2 className="mt-2 text-h2 text-fg">{settings.homeIntroTitle}</h2>
            <p className="mt-2 max-w-2xl text-body text-fg-secondary">{settings.homeIntroDescription}</p>
            <Link href={settings.homeIntroLinkUrl} className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-full bg-primary px-6 text-body font-semibold text-white transition-colors hover:bg-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none">
              {settings.homeIntroLinkLabel}<ChevronRight aria-hidden="true" size={16} />
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}


function HomeProductCards({ products, ratings }: { products: HomeProduct[]; ratings: ReadonlyMap<string, ProductRating> }) {
  return products.map((product) => {
    const effective = calculateEffectivePrice(product.price, product.discountPrice, productPromotions(product.promotionProducts, product.store.id));
    const hasDiscount = effective.unitPrice.lt(effective.basePrice);
    return (
      <div key={product.id} className="min-w-0 snap-start">
        <ProductCard
          id={product.id}
          name={product.name}
          price={effective.unitPrice.toFixed(2)}
          originalPrice={hasDiscount ? effective.basePrice.toFixed(2) : null}
          store={product.store.name}
          storeHref={`/stores/${product.store.id}`}
          campaignName={effective.promotion?.name}
          image={product.images[0]}
          secondaryImage={product.images[1]}
          stock={availableStock(product.inventory, product.variants)}
          lowStockThreshold={Math.max(0, ...(product.variants.length ? product.variants.flatMap((variant) => variant.inventory) : product.inventory).map((row) => row.lowStockThreshold))}
          variantCount={product.variants.filter((variant: any) => variant.inventory.some((row: any) => row.quantity > row.reserved)).length || undefined}
          rating={ratings.get(product.id)}
        />
      </div>
    );
  });
}

function CampaignCard({ campaign }: { campaign: HomepageCampaign }) {
  const discount = campaignDiscount(campaign);
  return (
    <Link href="/deals" className="group flex flex-col rounded-card border border-line bg-white p-5 transition-[background-color,box-shadow,border-color] duration-200 hover:border-brand-300 hover:shadow-card active:bg-primary-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none">
      <p className="truncate text-kicker uppercase text-gold-700">{campaign.store?.name ?? "BAGATI kampaniyası"}</p>
      <h3 className="mt-2 line-clamp-2 min-h-10 text-body font-semibold leading-5 text-fg group-hover:text-primary">{campaign.name}</h3>
      {discount && <p className="mt-3 w-fit rounded-md bg-sale px-2 py-1 text-sm font-bold text-white">{discount}</p>}
      <p className="mt-auto pt-4 text-xs text-fg-muted">{campaign.startsAt.toLocaleDateString("az-AZ")} – {campaign.endsAt.toLocaleDateString("az-AZ")}</p>
    </Link>
  );
}

function campaignDiscount(campaign: HomepageCampaign) {
  const value = Number(campaign.discountValue);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (campaign.discountType === "PERCENT") return `${value}% endirim`;
  if (campaign.discountType === "FIXED") return `${value.toFixed(2)} ₼ endirim`;
  return null;
}
