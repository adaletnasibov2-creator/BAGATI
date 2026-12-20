import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { absoluteSiteUrl } from "@/lib/category-seo";
import { headers } from "next/headers";
import { allowPublicSearch, limitedSearch } from "@/lib/public-search-rate-limit";
import { RATE_LIMITED_MESSAGE } from "@/lib/rate-limit-response";
import { createPrismaPublicStoreDiscoveryClient, decodeStoreDiscoveryCursor, findPublicStoreDiscoveryCursorPage } from "@/lib/public-store-discovery";
import { StoreCard } from "@/components/store-card";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonClass } from "@/components/ui/button";
import { controlClass } from "@/components/ui/field";
import { cx } from "@/components/ui/cx";
import { MapPinned, Store } from "lucide-react";
import { loadStoreCardFacts } from "@/lib/store-card-facts";
import Link from "next/link";
import { Prisma } from "@prisma/client";
import { normalizePublicSearchTerm, STORE_SEARCH_MAX_LENGTH } from "@/lib/search-term";
export const dynamic = "force-dynamic";
// SEO-TITLES-1: the page's own heading as <title> (root template adds the site name) and the clean canonical URL
// (search, city and paging parameters point here).
export function generateMetadata(): Metadata {
  const canonical = absoluteSiteUrl("/stores");
  return { title: "Mağazaları kəşf et", robots: { index: true, follow: true }, ...(canonical ? { alternates: { canonical } } : {}) };
}
export default async function StoresPage({ searchParams }: { searchParams: Promise<{ q?: string; city?: string; cursor?: string }> }) {
  const { q: rawQuery, city, cursor } = await searchParams;
  const search = normalizePublicSearchTerm(rawQuery, STORE_SEARCH_MAX_LENGTH);
  const q = search.value;
  // SEC-FIX-2 L8: a search (?q=) uses the in-process public-search budget (no DB call); over it, the search query is skipped.
  const searchLimited = Boolean(q) && !allowPublicSearch(await headers());
  const validCursor = cursor && decodeStoreDiscoveryCursor(cursor) ? cursor : undefined;
  const invalidCursor = Boolean(cursor && !validCursor);
  const page = await limitedSearch(searchLimited, () => prisma.$transaction(
    (tx) => findPublicStoreDiscoveryCursorPage(createPrismaPublicStoreDiscoveryClient(tx), { citySlug: city, query: q }, { cursor: validCursor }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  ));
  const pageHref = (value: string | null) => { const params = new URLSearchParams(); if (q) params.set("q", q); if (city) params.set("city", city); if (value) params.set("cursor", value); return `/stores${params.size ? `?${params.toString()}` : ""}`; };
  const stores = page.items;
  // STORE-FRONT-1: product count and verified badge per card (two small queries for this page; fails closed).
  const facts = await loadStoreCardFacts(prisma, stores.map((store) => store.id));
  // STORE-FRONT-1: current tokens, shared control/button styles with the visible focus ring; same texts and form.
  return <div className="container pb-10 pt-4 sm:pt-7 md:pb-14"><p className="text-kicker uppercase text-gold-700">Yerli mağazalar</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem]">Mağazaları kəşf et</h1>
    <div className="mt-4 flex flex-wrap items-center gap-2 sm:gap-3"><form action="/stores" role="search" className="flex min-w-0 gap-2 max-sm:basis-full sm:max-w-2xl sm:flex-1 sm:gap-3"><input name="q" maxLength={STORE_SEARCH_MAX_LENGTH} defaultValue={q} placeholder="Mağaza axtar" aria-label="Mağaza axtar" className={cx(controlClass(), "min-w-0 flex-1")}/>{city&&<input type="hidden" name="city" value={city}/>}<button className={buttonClass()}>Axtar</button></form><Link href="/stores/map" className={buttonClass({ variant: "secondary" })}><MapPinned aria-hidden="true" size={18}/>Xəritədə bax</Link></div>
    {search.tooLong && <p role="alert" className="mt-3 rounded-control border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{"Axtar\u0131\u015f s\u00f6z\u00fc " + STORE_SEARCH_MAX_LENGTH + " simvoldan uzun ola bilm\u0259z. Q\u0131sa axtar\u0131\u015f daxil edin."}</p>}
    {invalidCursor && <p role="alert" className="mt-3 rounded-control border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Səhifə keçidi etibarsızdır. İlk səhifə göstərilir.</p>}
    {searchLimited && <p role="alert" className="mt-3 rounded-control border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{RATE_LIMITED_MESSAGE}</p>}
    <p className="mt-3 text-sm text-fg-secondary">{stores.length} mağaza</p>
    {stores.length ? <><div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-4 xl:grid-cols-4">{stores.map(store => <StoreCard key={store.id} id={store.id} name={store.name} city={store.city.name} description={store.description} logoUrl={store.logoUrl} hasLocation={store.latitude!==null&&store.longitude!==null} openingTime={store.openingTime} closingTime={store.closingTime} productCount={facts.get(store.id)?.productCount ?? null} verified={facts.get(store.id)?.verified ?? false}/>)}</div>
      <nav aria-label="Mağaza səhifələri" className="mt-7 flex flex-wrap justify-between gap-3">
        {page.hasPrevious && page.previousCursor ? <Link rel="prev" href={pageHref(page.previousCursor)} className={buttonClass({ variant: "secondary", size: "sm" })}>← Əvvəlki mağazalar</Link> : <span/>}
        {page.hasNext && page.nextCursor ? <Link rel="next" href={pageHref(page.nextCursor)} className={buttonClass({ size: "sm" })}>Daha çox mağaza →</Link> : <span className="self-center text-xs text-fg-muted">Bütün uyğun mağazalar göstərildi</span>}
      </nav></> : <div className="mt-4"><EmptyState icon={<Store size={26}/>} title={q || city ? "Uyğun mağaza tapılmadı" : "Hazırda ictimai mağaza yoxdur"} description={q || city ? "Axtarış sözünü və ya şəhəri dəyişərək yenidən yoxlayın." : "Mağazalar admin təsdiqi, hüquqi yoxlama və satış şərtləri tamamlandıqdan sonra burada görünür."} action={(page.hasPrevious && page.previousCursor) || (page.hasNext && page.nextCursor) ? <div className="flex flex-wrap justify-center gap-2">{page.hasPrevious && page.previousCursor && <Link rel="prev" href={pageHref(page.previousCursor)} className={buttonClass({ variant: "secondary", size: "sm" })}>← Əvvəlki mağazalar</Link>}{page.hasNext && page.nextCursor && <Link rel="next" href={pageHref(page.nextCursor)} className={buttonClass({ size: "sm" })}>{"N\u00f6vb\u0259ti n\u0259tic\u0259l\u0259ri yoxla \u2192"}</Link>}</div> : undefined}/></div>}
  </div>;
}
