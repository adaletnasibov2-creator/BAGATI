import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { absoluteSiteUrl } from "@/lib/category-seo";
import { filterEligiblePublicProducts } from "@/lib/store-eligibility";
import { publicProductVisibilityWhere } from "@/lib/store-visibility";
import { ProductGrid, type DisplayProduct } from "@/components/product-grid";
import { calculateEffectivePrice, productPromotions } from "@/lib/promotion-pricing";
import { productCardSelect } from "@/lib/product-card-select";
import { loadProductRatings } from "@/lib/product-ratings";
export const dynamic = "force-dynamic";
// SEO-TITLES-1: the page's own heading as <title> (root template adds the site name) and the clean canonical URL.
export function generateMetadata(): Metadata {
  const canonical = absoluteSiteUrl("/new-products");
  return { title: "Yeni məhsullar", robots: { index: true, follow: true }, ...(canonical ? { alternates: { canonical } } : {}) };
}
// REGION-ALL-PRODUCTS-1 (owner decision 2026-12-19): products of every city, always; an old ?city= link is ignored.
export default async function NewProductsPage() {
  const now = new Date();
  const rows = await prisma.product.findMany({ where: publicProductVisibilityWhere(), select: productCardSelect(now) /* only what the cards render (SCALE-FIX-2 A5) */, orderBy: { createdAt: "desc" }, take: 48 });
  const eligibleRows = await filterEligiblePublicProducts(rows, prisma, now);
  const products = eligibleRows.map((product: any) => { const effective=calculateEffectivePrice(product.price,product.discountPrice,productPromotions(product.promotionProducts,product.store.id),now); return {...product,storeId:product.store.id,effectivePrice:effective.unitPrice.toFixed(2),campaignName:effective.promotion?.name||null} }) as DisplayProduct[];
  const ratings = await loadProductRatings(prisma, products.map((product) => product.id)); // REVIEWS-1
  return <div className="container pb-10 pt-4 sm:pt-7 md:pb-14"><p className="text-kicker uppercase text-gold-700">Kataloqa son əlavə olunanlar</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Yeni məhsullar</h1><p className="mt-1.5 text-sm text-fg-secondary">Məhsullar əlavə olunduğu tarixə görə sıralanır.</p><div className="mt-4 sm:mt-5"><ProductGrid products={products} ratings={ratings}emptyTitle="Yeni məhsul yoxdur"/></div></div>;
}
