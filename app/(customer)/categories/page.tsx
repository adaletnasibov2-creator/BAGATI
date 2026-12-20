import Link from "next/link";
import { productCardSelect } from "@/lib/product-card-select";
import { loadProductRatings } from "@/lib/product-ratings";
import { prisma } from "@/lib/prisma";
import { filterEligiblePublicProducts } from "@/lib/store-eligibility";
import { publicProductVisibilityWhere } from "@/lib/store-visibility";
import { ProductGrid, type DisplayProduct } from "@/components/product-grid";
import { CategoryIcon } from "@/components/category-icon";
import { EmptyState } from "@/components/state-panel";
import { calculateEffectivePrice, productPromotions } from "@/lib/promotion-pricing";
import { getPublicCategoryData } from "@/lib/public-category-tree";
import { categoryBreadcrumbs, categoryHref, categorySiblingLinks, findCategoryBySlug, isPublicCategory } from "@/lib/category-tree";
import { CategoryEmptyState } from "@/components/category-empty-state";
import { categoryScopeWhere } from "@/lib/category-where";
import { categorySharePreviewMetadata } from "@/lib/share-preview";
import { absoluteSiteUrl } from "@/lib/category-seo";
import { getSiteSettings } from "@/lib/site-settings";
import { CategoryGlyph } from "@/components/category-icon";
import { CategoryBreadcrumbs } from "@/components/category-breadcrumbs";
import type { Metadata } from "next";
export const dynamic = "force-dynamic";
// REGION-ALL-PRODUCTS-1 (owner decision 2026-12-19): products of every city, always; an old ?city= link is ignored.
// DESIGN-PRO-1 phase 4 (look only): the pale rings of the home page's category circles.
const RINGS = ["ring-tile-1", "ring-tile-2", "ring-tile-3", "ring-tile-4", "ring-tile-5", "ring-tile-6", "ring-tile-7", "ring-tile-8"];
type Props = { searchParams: Promise<{ category?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { category: slug } = await searchParams;
  // SEO-TITLES-1: + index and the canonical URL, now that /categories is in the sitemap (title and description unchanged).
  if (!slug) { const canonical = absoluteSiteUrl("/categories"); return { title: "Kateqoriyalar", description: "BAGATI kataloqunun bütün kateqoriyaları və alt kateqoriyaları.", robots: { index: true, follow: true }, ...(canonical ? { alternates: { canonical } } : {}) }; }
  const [data, settings] = await Promise.all([getPublicCategoryData(), getSiteSettings()]);
  const lookup = findCategoryBySlug(data.rows, slug);
  // A deactivated category is "not found" publicly: its name never appears in the title.
  const found = lookup && isPublicCategory(data.rows, lookup.category.id) ? lookup : null;
  const visibleCount = found ? data.tree.flatMap((top) => [top, ...top.children]).find((node) => node.id === found.category.id)?.count ?? 0 : 0;
  // Canonical points at the clean /products?category=<slug> URL for the same listing.
  // SMALL-FIXES-1 D: + share preview (og/twitter) for a public category only; a hidden one stays bare.
  return categorySharePreviewMetadata({ category: found?.category ?? null, parent: found?.parent ?? null, visibleCount, siteName: settings.siteName });
}

export default async function CategoriesPage({ searchParams }: Props) {
  const { category: slug } = await searchParams;
  const now = new Date();
  // Only categories with visible products (same rules as the product list); empty ones are hidden.
  const data = await getPublicCategoryData();
  const categories = data.tree;
  const found = findCategoryBySlug(data.rows, slug);
  const selected = found && found.category.isActive && (!found.parent || found.parent.isActive) ? found.category : null;
  // A top-level lists itself and its subcategories; a subcategory only itself.
  const productRows = (selected ? await prisma.product.findMany({ where: { ...publicProductVisibilityWhere(), category: categoryScopeWhere(selected.slug) }, select: productCardSelect(now) /* only what the cards render (SCALE-FIX-2 A5) */, orderBy: { createdAt: "desc" }, take: 16 }) : null);
  const eligibleProductRows = productRows ? await filterEligiblePublicProducts(productRows, prisma, now) : null;
  const products = eligibleProductRows?.map((product: any) => { const effective=calculateEffectivePrice(product.price,product.discountPrice,productPromotions(product.promotionProducts,product.store.id),now); return {...product,storeId:product.store.id,effectivePrice:effective.unitPrice.toFixed(2),campaignName:effective.promotion?.name||null}; }) || null;
  const ratings = await loadProductRatings(prisma, (eligibleProductRows ?? []).map((product) => product.id)); // REVIEWS-1
  return <main className="container pb-10 pt-4 sm:pt-7 md:pb-14">
    <header className="max-w-2xl">
      <p className="text-kicker uppercase text-gold-700">BAGATI kataloqu</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Kateqoriyalar</h1>
      <p className="mt-1.5 text-sm text-fg-secondary">Mağazalarda təqdim olunan kateqoriyalar arasından axtardığınızı seçin.</p>
    </header>
    {selected && products && <section className="mt-4 border-t border-line pt-3 sm:mt-6"><CategoryBreadcrumbs crumbs={categoryBreadcrumbs(selected, found?.parent ?? null, (parentSlug) => `/categories?category=${parentSlug}`)} className="mb-1" /><div className="flex flex-wrap items-end justify-between gap-x-3"><div><p className="text-kicker uppercase text-gold-700">Kateqoriya</p><h2 className="mt-1 text-xl font-semibold tracking-tight text-fg">{selected.name}</h2></div><Link href={categoryHref(selected.slug)} className="inline-flex min-h-11 items-center rounded-sm text-sm font-semibold text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Bütün məhsullara bax →</Link></div><div className="mt-3">{products.length ? <ProductGrid products={products as DisplayProduct[]} ratings={ratings}emptyTitle="Bu kateqoriyada məhsul yoxdur" emptyDetail="Başqa kateqoriyalara baxa bilərsiniz."/> : <CategoryEmptyState links={categorySiblingLinks(categories, selected.id)} hrefFor={(slug) => `/categories?category=${slug}`} />}</div></section>}
    {categories.length ? <div className="mt-4 grid border-t border-line sm:mt-6 sm:grid-cols-2 sm:gap-3 sm:border-0 lg:grid-cols-3 lg:gap-4 xl:grid-cols-4">{categories.map((item) => {
      const selectedCategory = slug === item.slug || item.children.some((child) => child.slug === slug);
      return <section key={item.id} className={`group min-w-0 border-b py-2 transition-colors duration-200 motion-reduce:transition-none sm:rounded-card sm:border sm:p-3 ${selectedCategory ? "border-line bg-primary-subtle sm:border-primary" : "border-line bg-white sm:hover:border-brand-300"}`}>
        <Link href={`/categories?category=${item.slug}`} aria-current={selectedCategory ? "page" : undefined} className="flex min-h-16 items-center gap-3.5 rounded-control px-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
          <CategoryIcon category={item} size="large" className={`!h-14 !w-14 !rounded-full !shadow-none ring-4 ${RINGS[categories.indexOf(item) % RINGS.length]}`} />
          <span className="flex w-full min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 text-base font-semibold leading-5 text-fg group-hover:text-primary">{item.name}</span>
            <span aria-hidden="true" className="text-lg text-fg-muted transition-transform group-hover:translate-x-0.5 group-hover:text-primary motion-reduce:transition-none">›</span>
          </span>
        </Link>
        {item.children.length > 0 && <div className="flex flex-wrap gap-1.5 pb-1 pl-[4.625rem] pt-1 sm:mt-2 sm:border-t sm:border-line sm:pb-0 sm:pl-0 sm:pt-3">{item.children.map((child) => <Link key={child.id} href={`/categories?category=${child.slug}`} aria-current={slug === child.slug ? "page" : undefined} className={`inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors motion-reduce:transition-none sm:min-h-9 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${slug === child.slug ? "bg-primary text-white" : "bg-surface-page text-fg-secondary hover:bg-primary-tint hover:text-primary"}`}><CategoryGlyph category={child} size={14} /><span className="truncate">{child.name}</span>{child.count ? <span className="opacity-70">{child.count}</span> : null}</Link>)}</div>}
      </section>;
    })}</div> : <div className="mt-5 [&>div]:rounded-card [&>div]:border-line"><EmptyState title="Kateqoriyalar əlavə olunur" detail="Məhsullar kateqoriyalara ayrıldıqca burada görünəcək."/></div>}
  </main>;
}
