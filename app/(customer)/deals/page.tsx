import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { absoluteSiteUrl } from "@/lib/category-seo";
import { filterEligiblePublicProducts, resolvePublicStoreEligibility } from "@/lib/store-eligibility";
import { publicProductVisibilityWhere, publicStoreVisibilityWhere } from "@/lib/store-visibility";
import { ProductGrid, type DisplayProduct } from "@/components/product-grid";
import { productCardScalarSelect, productCardStockSelect, productCardStoreSelect } from "@/lib/product-card-select";
import { loadProductRatings } from "@/lib/product-ratings";
import { DEALS_CAMPAIGN_PRODUCT_LIMIT, DEALS_PRODUCT_LIMIT, dealsCampaignHref, dealsCampaignParam, groupDealsCampaignProducts } from "@/lib/deals-campaigns";

export const dynamic = "force-dynamic";

// SEO-TITLES-1: the page's own heading as <title> ("… | {site}" via the root template) and the clean canonical URL
// (?campaign= points here). The description stays the site default.
export function generateMetadata(): Metadata {
  const canonical = absoluteSiteUrl("/deals");
  return { title: "Endirimlər və kampaniyalar", robots: { index: true, follow: true }, ...(canonical ? { alternates: { canonical } } : {}) };
}

// REGION-ALL-PRODUCTS-1 (owner decision 2026-12-19): deals of every city, always; an old ?city= link is ignored.
async function loadDeals(campaignId: string | null, now: Date) {
  const [candidates, campaigns] = await Promise.all([
    campaignId ? Promise.resolve([]) : prisma.product.findMany({
      where: { ...publicProductVisibilityWhere(), discountPrice: { not: null } },
      // Only what the cards render (SCALE-FIX-2 A5); updatedAt only orders the query.
      select: { ...productCardScalarSelect, store: { select: productCardStoreSelect }, ...productCardStockSelect },
      orderBy: { updatedAt: "desc" }, take: 100,
    }),
    prisma.promotion.findMany({
      where: { ...(campaignId ? { id: campaignId } : {}), storeId: { not: null }, isActive: true, startsAt: { lte: now }, endsAt: { gte: now }, store: publicStoreVisibilityWhere(), products: { some: { product: { status: "ACTIVE", OR: [{ inventory: { some: { variantId: null, quantity: { gt: 0 } } } }, { variants: { some: { isActive: true, inventory: { some: { quantity: { gt: 0 } } } } } }], store: publicStoreVisibilityWhere() } } } },
      include: {
        store: { select: { name: true, isActive: true, status: true, subscription: { select: { status: true, currentPeriodEnd: true, plan: { select: { slug: true, isActive: true } } } } } },
        products: {
          where: { product: { status: "ACTIVE", OR: [{ inventory: { some: { variantId: null, quantity: { gt: 0 } } } }, { variants: { some: { isActive: true, inventory: { some: { quantity: { gt: 0 } } } } } }], store: publicStoreVisibilityWhere() } },
          include: { product: { select: { ...productCardScalarSelect, store: { select: productCardStoreSelect }, ...productCardStockSelect } } },
          // Order in which products were added to the campaign; id breaks ties (one create adds them all at once).
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }], take: 24,
    }),
  ]);
  const [eligibleCandidates, eligibleCampaignStoreIds] = await Promise.all([
    filterEligiblePublicProducts(candidates, prisma, now),
    resolvePublicStoreEligibility(campaigns.flatMap((campaign) => campaign.storeId ? [campaign.storeId] : []), prisma, now),
  ]);
  const eligibleCampaigns = campaigns.filter((campaign) => campaign.storeId && eligibleCampaignStoreIds.has(campaign.storeId));
  const deals: DisplayProduct[] = eligibleCandidates.filter((product: any) => product.discountPrice !== null && Number(product.discountPrice) > 0 && Number(product.discountPrice) < Number(product.price));
  const { groups, promotedIds } = groupDealsCampaignProducts(eligibleCampaigns, now, campaignId ? null : DEALS_CAMPAIGN_PRODUCT_LIMIT);
  const manualDeals = deals.filter(product => !promotedIds.has(product.id)).slice(0, DEALS_PRODUCT_LIMIT);
  return { eligibleCampaigns, groups, manualDeals };
}

export default async function DealsPage({ searchParams }: { searchParams: Promise<{ campaign?: string | string[] }> }) {
  const { campaign: campaignParam } = await searchParams;
  const now = new Date();
  const requested = dealsCampaignParam(campaignParam);
  // ?campaign=<id> shows that one campaign with all its products; an unknown, ended or empty one falls back to the full page.
  const single = requested ? await loadDeals(requested, now) : null;
  const campaignId = single?.groups.length ? requested : null;
  const { eligibleCampaigns, groups, manualDeals } = campaignId && single ? single : await loadDeals(null, now);
  const ratings = await loadProductRatings(prisma, [...groups.flatMap((group) => group.products), ...(campaignId ? [] : manualDeals)].map((product) => product.id)); // REVIEWS-1
  return <div className="container pb-10 pt-4 sm:pt-7 md:pb-14">
    <p className="text-kicker uppercase text-gold-700">Mağazaların təqdim etdiyi</p>
    <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Endirimlər və kampaniyalar</h1>
    <p className="mt-1.5 max-w-2xl text-sm text-fg-secondary">Aktiv kampaniyalar və məhsul səhifələrində qeyd olunan endirimli qiymətlər.</p>
    {eligibleCampaigns.length > 0 && <section aria-labelledby="campaigns-title" className="mt-5"><h2 id="campaigns-title" className="text-lg font-semibold tracking-tight text-fg">Hazırda aktiv kampaniyalar</h2><div className="mt-2.5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{eligibleCampaigns.map((campaign: any) => { const value = Number(campaign.discountValue); const discount = campaign.discountType === "PERCENT" && value > 0 ? `${value}% endirim` : campaign.discountType === "FIXED" && value > 0 ? `${value.toFixed(2)} ₼ endirim` : null; return <article key={campaign.id} className="min-w-0 rounded-card border border-line bg-white p-4"><p className="truncate text-xs text-fg-muted">{campaign.store?.name}</p><h3 className="mt-1 line-clamp-2 text-body font-semibold text-fg">{campaign.name}</h3>{discount && <p className="mt-2 w-fit rounded-md bg-sale px-2 py-1 text-sm font-bold text-white">{discount}</p>}<p className="mt-2 text-xs text-fg-muted">{campaign.startsAt.toLocaleDateString("az-AZ")} – {campaign.endsAt.toLocaleDateString("az-AZ")}</p></article>; })}</div>{groups.length > 0 && <div className="mt-6"><h3 className="text-base font-semibold text-fg">Kampaniyadakı məhsullar</h3>{groups.map(({ campaign, products, total }) => <div key={campaign.id} className="mt-3 border-t border-line pt-1" data-campaign-products={campaign.id}><div className="mb-1.5 flex min-h-11 items-center justify-between gap-3"><h4 className="min-w-0 text-sm font-semibold text-fg">{campaign.name}{campaign.store?.name ? <span className="font-normal text-fg-muted"> · {campaign.store.name}</span> : null}</h4>{!campaignId && total > products.length && <a href={dealsCampaignHref(campaign.id)} className="inline-flex min-h-11 shrink-0 items-center rounded-sm text-sm font-semibold text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Hamısına bax ({total})</a>}</div><ProductGrid products={products} ratings={ratings}/></div>)}</div>}</section>}
    {campaignId ? <p className="mt-5"><a href="/deals" className="inline-flex min-h-11 shrink-0 items-center rounded-sm text-sm font-semibold text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">← Bütün endirimlər və kampaniyalar</a></p> : <section aria-labelledby="discount-products-title" className="mt-6"><h2 id="discount-products-title" className="text-lg font-semibold tracking-tight text-fg">Endirimli məhsullar</h2><div className="mt-3"><ProductGrid products={manualDeals} ratings={ratings}emptyTitle="Hazırda endirimli məhsul yoxdur" emptyDetail="Mağazalar endirimli qiymət qeyd etdikdə məhsullar burada görünəcək."/></div></section>}
  </div>;
}
