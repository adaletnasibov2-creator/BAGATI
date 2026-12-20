import Link from "next/link";
import { headers } from "next/headers";
import { allowPublicSearch, limitedSearch } from "@/lib/public-search-rate-limit";
import { RATE_LIMITED_MESSAGE } from "@/lib/rate-limit-response";
import { PRODUCT_GRID_WITH_SIDEBAR_CLASS } from "@/components/product-layout";
import { CatalogSizeFilter } from "@/components/catalog-size-filter";
import { CategoryEmptyState } from "@/components/category-empty-state";
import { prisma } from "@/lib/prisma";
import { createPrismaPublicProductCatalogSelectClient, decodeProductCatalogCursor, findPublicProductCatalogPage } from "@/lib/public-product-catalog";
import { productListCardSelect } from "@/lib/product-card-select";
import { loadProductRatings } from "@/lib/product-ratings";
import { createPrismaPublicStoreDiscoveryClient, findPublicStoreDiscoveryCursorPage } from "@/lib/public-store-discovery";
import { publicStoreListingWhere } from "@/lib/store-visibility";
import { StoreFilterSelect } from "@/components/store-filter-select";
import { ProductCard } from "@/components/product-card";
import { EmptyState } from "@/components/state-panel";
import { calculateEffectivePrice, productPromotions } from "@/lib/promotion-pricing";
import { normalizeSearchCatalogSort } from "@/lib/catalog-sort";
import { relevanceSearchKey } from "@/lib/product-search-where";
import { loadSearchNameLookup } from "@/lib/search-name-lookup";
import { findSimilarProductIds } from "@/lib/product-search-fuzzy";
import { getPublicCategoryData } from "@/lib/public-category-tree";
import { categoryBreadcrumbs, categorySiblingLinks, findCategoryBySlug, isPublicCategory } from "@/lib/category-tree";
import { categorySharePreviewMetadata } from "@/lib/share-preview";
import { getSiteSettings } from "@/lib/site-settings";
import { CategoryFilterTree } from "@/components/category-filter-tree";
import { categoryFilterHref as buildCategoryFilterHref, type CategoryFilterLink } from "@/lib/category-filter-href";
import { CategoryBreadcrumbs } from "@/components/category-breadcrumbs";
import { NavigationWake } from "@/components/navigation-wake";
import type { Metadata } from "next";
import { buttonClass } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { controlClass } from "@/components/ui/field";
import { normalizePublicSearchTerm, PRODUCT_SEARCH_MAX_LENGTH } from "@/lib/search-term";
import { requestPublicStoreEligibility } from "@/lib/public-store-eligibility-memo";
import {
  activePanelFilterCount,
  CATALOG_FILTER_TEXTS as T,
  CATALOG_NOINDEX,
  catalogClearFiltersHref,
  catalogFilterChips,
  catalogHref as buildCatalogHref,
  catalogListIndexing,
  catalogSearchParamsWithoutCategory,
  formatChipAmount,
  parseCatalogFilters,
  SEARCH_QUALITY_TEXTS,
  withCatalogSizes,
  type CatalogListState,
} from "@/lib/catalog-filters";
import { offeredCatalogSizes, sizeFilterCategory } from "@/lib/catalog-size-facets";
import { sizesToSearch } from "@/lib/catalog-sizes";
import { canonicalMetadata } from "@/lib/share-preview";

export const dynamic = "force-dynamic";
// DESIGN-PRO-1 phase 4 (look only): the two openers (filters, categories) look like a field with a small arrow.
const OPENER = "flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-control px-3 text-sm font-semibold text-fg after:mr-1 after:h-2 after:w-2 after:shrink-0 after:-translate-y-0.5 after:rotate-45 after:border-b-2 after:border-r-2 after:border-fg-secondary group-open:after:translate-y-0.5 group-open:after:rotate-[225deg] sm:px-4 [&::-webkit-details-marker]:hidden";
// With fewer than five products the category list is only as tall as one row of cards (it scrolls, the chosen one first), so it leaves no empty area.
const FEW = "lg:[&:not(:has(article:nth-child(5)))>aside]:max-h-[25rem] lg:[&:not(:has(article:nth-child(5)))_nav>ul>li:has([aria-current=page])]:order-first";
// REGION-ALL-PRODUCTS-1 (owner decision 2026-12-19): products of every city, always. An old ?city= link opens the same full list.
type Props = { searchParams: Promise<{ q?: string; category?: string; store?: string; sort?: string; cursor?: string; minPrice?: string; maxPrice?: string; stock?: string; size?: string | string[] }> };

/**
 * Category pages (?category=<slug>) get their own title, description, canonical and noindex when empty.
 * SEARCH-FILTERS-1 (D4, lib/catalog-filters.ts catalogListIndexing): a search, or filters/sort/paging without a
 * category -> noindex, follow; plain /products -> canonical /products; category pages unchanged.
 * SIZE-2 D10: a category page with a chosen size -> noindex, follow, canonical to the category page. In a category without
 * the size filter ?size= changes nothing, so its page keeps its normal metadata.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const params = await searchParams;
  const q = normalizePublicSearchTerm(params.q, PRODUCT_SEARCH_MAX_LENGTH).value;
  const indexing = catalogListIndexing({
    q,
    category: params.category, store: params.store, cursor: params.cursor,
    sort: normalizeSearchCatalogSort(params.sort, Boolean(q)), filters: parseCatalogFilters(params),
  });
  if (indexing === "plain") return { title: "Məhsullar", ...canonicalMetadata("/products") };
  if (!params.category) return { title: "Məhsullar", ...CATALOG_NOINDEX };
  const [data, settings] = await Promise.all([getPublicCategoryData(), getSiteSettings()]);
  const lookup = findCategoryBySlug(data.rows, params.category);
  // A deactivated category is "not found" publicly: its name never appears in the title.
  const found = lookup && isPublicCategory(data.rows, lookup.category.id) ? lookup : null;
  const visibleCount = found ? data.tree.flatMap((top) => [top, ...top.children]).find((node) => node.id === found.category.id)?.count ?? 0 : 0;
  // SMALL-FIXES-1 D: + share preview (og/twitter) for a public category only; a hidden one stays bare.
  const categoryMetadata = categorySharePreviewMetadata({ category: found?.category ?? null, parent: found?.parent ?? null, visibleCount, siteName: settings.siteName });
  if (indexing === "size" && sizeFilterCategory(data.rows, params.category)) return { ...categoryMetadata, ...CATALOG_NOINDEX };
  // A search inside a category: the category title, but not indexed and no canonical.
  return indexing === "search" ? { title: categoryMetadata.title, ...CATALOG_NOINDEX } : categoryMetadata;
}
export default async function ProductsPage({ searchParams }: Props) {
  const params = await searchParams;
  const now = new Date();
  const search = normalizePublicSearchTerm(params.q, PRODUCT_SEARCH_MAX_LENGTH);
  const searchQuery = search.value;
  // SEC-FIX-2 L8: a search (?q=) uses the in-process public-search budget (no DB call); over it, the search query is skipped.
  const searchLimited = Boolean(searchQuery) && !allowPublicSearch(await headers());
  // SEARCH-QUALITY-1 (D2): with a search word the default sort is "relevance" (T1).
  const sort = normalizeSearchCatalogSort(params.sort, Boolean(searchQuery));
  // SEARCH-FILTERS-1: price range and "in stock" from the URL, validated and clamped (invalid values are ignored).
  const requested = parseCatalogFilters(params);
  // SIZE-2 S8-2: the sizes this category offers (null: no size filter here, then ?size= is ignored). Read
  // beside the other queries; only a chosen size has to wait for it, because it decides what is searched.
  const offeredSizesRead = offeredCatalogSizes(params.category, null);
  offeredSizesRead.catch(() => undefined); // reported where it is awaited; never an unhandled rejection if another read fails first
  const chosenSizes = requested.sizes && await offeredSizesRead ? requested.sizes : [];
  const sizes = chosenSizes.length ? sizesToSearch(chosenSizes, await offeredSizesRead) : undefined;
  const filters = withCatalogSizes(requested, chosenSizes);
  const panelFilterCount = activePanelFilterCount(filters);
  const listState: CatalogListState = { q: searchQuery, category: params.category, store: params.store, sort, filters };
  // Only what the cards render (SCALE-FIX-2 A5): no full rows, only promotions that are on and not ended.
  const productSelect = productListCardSelect(now);
  const decodedCursor = params.cursor ? decodeProductCatalogCursor(params.cursor) : null;
  // A relevance cursor also belongs to one search (another search's cursor is invalid, like a cursor of another sort).
  const cursorMatches = decodedCursor?.cursor.sort === sort
    && (decodedCursor.cursor.sort !== "relevance" || decodedCursor.cursor.searchKey === relevanceSearchKey(searchQuery));
  const cursor = cursorMatches ? params.cursor : undefined;
  const invalidCursor = Boolean(params.cursor && !cursor);
  // Plain reads, no interactive transactions (SCALE-FIX-1): before, the store list and the catalog each held a pool
  // connection in a RepeatableRead transaction for the whole scan, and under load other visitors got an error page
  // (P2028). Each query now holds a connection only while it runs; results, order, filters and paging are unchanged.
  // CLEANUP-2: one store-eligibility read per request. The store-filter scan hands its store rows to the request memo;
  // the product scan and the ?store= check take their stores from it and read only stores it has not seen.
  const storeEligibility = requestPublicStoreEligibility();
  // SEARCH-QUALITY-1 (D5): folded category / brand names (per-process cache), only for a search that runs.
  const searchLookup = searchQuery && !searchLimited ? await loadSearchNameLookup(prisma) : undefined;
  const [categoryData, storePage, selectedStore, products, offeredSizes] = await Promise.all([
    getPublicCategoryData(),
    findPublicStoreDiscoveryCursorPage(
      createPrismaPublicStoreDiscoveryClient(prisma, storeEligibility), {}, { pageSize: 20, allowMissingRecords: true },
    ),
    params.store ? prisma.store.findFirst({
      where: { id: params.store, ...publicStoreListingWhere({}, now) },
      select: { id: true, name: true },
    }) : Promise.resolve(null),
    limitedSearch(searchLimited, () => findPublicProductCatalogPage(
      createPrismaPublicProductCatalogSelectClient(prisma, productSelect, storeEligibility),
      {
        storeId: params.store,
        categorySlug: params.category,
        query: searchQuery,
        searchFields: "catalog",
        searchLookup,
        minPrice: filters.minPrice,
        maxPrice: filters.maxPrice,
        inStock: filters.inStock,
        sizes,
      }, { sort, now, limit: 48, paginate: true, allowMissingRecords: true, ...(cursor ? { cursor } : {}) },
    )),
    offeredSizesRead,
  ]);
  // SEARCH-QUALITY-1 (D3): the first page of a search found nothing -> similar names (pg_trgm only; [] without it),
  // read through the same public filters (category, store, price, stock, size), one page of at most 48, no paging.
  const similarIds = searchQuery && !searchLimited && !cursor && products.items.length === 0 && !products.hasNext && sizes?.length !== 0
    ? await findSimilarProductIds(prisma, searchQuery)
    : [];
  // Most similar first: the ids are taken in their similarity order, 48 at a time, until 48 visible products are found.
  const similarItems: (typeof products.items)[number][] = [];
  for (let start = 0; start < similarIds.length && similarItems.length < 48; start += 48) {
    const chunk = similarIds.slice(start, start + 48);
    const page = await findPublicProductCatalogPage(
      createPrismaPublicProductCatalogSelectClient(prisma, productSelect, storeEligibility),
      { storeId: params.store, categorySlug: params.category, onlyIds: chunk, minPrice: filters.minPrice, maxPrice: filters.maxPrice, inStock: filters.inStock, sizes },
      { sort: "newest", now, limit: 48, allowMissingRecords: true },
    );
    const rank = new Map(chunk.map((id, index) => [id, index]));
    similarItems.push(...[...page.items].sort((left, right) => rank.get(left.id)! - rank.get(right.id)!).slice(0, 48 - similarItems.length));
  }
  // REVIEWS-1: stars of the cards on this page (products without a real review are missing: nothing is shown).
  const ratings = await loadProductRatings(prisma, [...products.items, ...similarItems].map((product) => product.id));
  const eligibleSelectedStoreIds = selectedStore
    ? await storeEligibility.resolve([selectedStore.id], now)
    : new Set<string>();
  const visibleSelectedStore = selectedStore && eligibleSelectedStoreIds.has(selectedStore.id) ? selectedStore : null;
  // A deactivated category (or one under a deactivated parent) is not shown as selected: no name, no breadcrumb.
  const requestedCategory = findCategoryBySlug(categoryData.rows, params.category);
  const selectedCategory = requestedCategory && isPublicCategory(categoryData.rows, requestedCategory.category.id) ? requestedCategory : null;
  const categoryUnavailable = Boolean(params.category) && !selectedCategory;
  const storeOptions = storePage.items.map(({ id, name }) => ({ id, name }));
  if (visibleSelectedStore && !storeOptions.some(({ id }) => id === visibleSelectedStore.id)) storeOptions.unshift(visibleSelectedStore);
  // Paging links keep every selection (SEARCH-FILTERS-1: + price and stock, lib/catalog-filters.ts).
  const catalogHref = (value: string | null) => buildCatalogHref(listState, value);
  // Filter links keep search, store, price, stock and sort, drop the cursor, and change only the category (category first).
  const filterLink: CategoryFilterLink = {
    path: "/products",
    params: [...catalogSearchParamsWithoutCategory(listState)],
  };
  const chips = catalogFilterChips(listState);
  const showClear = chips.length > 0 || Boolean(params.store);
  const categoryFilterHref = (slug: string | null) => buildCategoryFilterHref(filterLink, slug);
  const filterTree = <CategoryFilterTree tree={categoryData.tree} selectedSlug={selectedCategory ? selectedCategory.category.slug : null} link={filterLink} />;
  const productCard = (product: (typeof products.items)[number]) => {
    const effective = calculateEffectivePrice(
      product.price,
      product.discountPrice,
      productPromotions(product.promotionProducts, product.store.id),
      now,
    );
    const discounted = effective.unitPrice.lt(effective.basePrice);
    const stockRows = product.variants.length
      ? product.variants.flatMap((variant) => variant.inventory)
      : product.inventory.filter((row) => row.variantId === null);
    const stock = stockRows.reduce((sum, row) => sum + row.quantity - row.reserved, 0);
    const variantCount = product.variants.filter((variant) =>
      variant.inventory.some((row) => row.quantity > row.reserved),
    ).length || undefined;
    return <ProductCard
      key={product.id}
      id={product.id}
      name={product.name}
      price={effective.unitPrice.toFixed(2)}
      originalPrice={discounted ? effective.basePrice.toFixed(2) : null}
      store={product.store.name}
      storeHref={`/stores/${product.store.id}`}
      campaignName={effective.promotion?.name}
      image={product.images[0]}
      secondaryImage={product.images[1]}
      stock={stock}
      variantCount={variantCount}
      rating={ratings.get(product.id)}
    />;
  };
  return <div className="container pb-10 pt-4 sm:pt-7 md:pb-14">
    <NavigationWake page={JSON.stringify(params)}/>
    {selectedCategory && <CategoryBreadcrumbs crumbs={categoryBreadcrumbs(selectedCategory.category, selectedCategory.parent)} className="mb-2" jsonLd />}
    <p className="text-kicker uppercase text-gold-700">BAGATI kataloqu</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem] [overflow-wrap:anywhere]">{searchQuery ? `“${searchQuery}” üçün nəticələr` : selectedCategory ? selectedCategory.category.name : "Məhsullar"}</h1>
    {search.tooLong && <p role="alert" className="mt-3 rounded-control border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{"Axtar\u0131\u015f s\u00f6z\u00fc " + PRODUCT_SEARCH_MAX_LENGTH + " simvoldan uzun ola bilm\u0259z. Q\u0131sa axtar\u0131\u015f daxil edin."}</p>}
    {invalidCursor && <p role="alert" className="mt-3 rounded-control border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Səhifə keçidi etibarsızdır. İlk səhifə göstərilir.</p>}
    {searchLimited && <p role="alert" className="mt-3 rounded-control border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{RATE_LIMITED_MESSAGE}</p>}
    {/* DESIGN-T10: shared control style and button (visible focus ring); texts, field names and the GET form unchanged. */}
    {/* DESIGN-PRO-1 phase 4, from 1024 px: search, store, sort and button in one row, the category and the filters in the second. */}
    <form action="/products" data-products-search-form="" className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-12 lg:items-start lg:border-y lg:border-line lg:py-4">
      <input name="q" maxLength={PRODUCT_SEARCH_MAX_LENGTH} defaultValue={searchQuery} placeholder="Məhsul axtar" className={cx(controlClass(), "col-span-2 lg:col-span-3")} aria-label="Məhsul axtar"/>
      {params.category ? <p className="col-span-2 flex min-h-12 min-w-0 items-center gap-2 rounded-control bg-primary-subtle pl-4 pr-0.5 text-sm text-fg lg:order-1 lg:col-span-4"><input type="hidden" name="category" value={params.category}/><span className="min-w-0 truncate">Kateqoriya: <b>{selectedCategory?.category.name ?? params.category}</b></span><Link href={categoryFilterHref(null)} aria-label="Kateqoriya filtrini sil" className={cx("ml-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-sm text-lg text-fg-muted hover:text-fg", focusRing)}>×</Link></p> : null}
      <StoreFilterSelect initialOptions={storeOptions} initialSelected={visibleSelectedStore?.id ?? ""} />
      {/* SEARCH-FILTERS-1: + the two price sorts; the visible sort label (T19) only on small screens (the select keeps its aria-label).
          SEARCH-QUALITY-1: the relevance option (T1) only with a search word, where it is the default; without one the
          newest option sends an empty value, so a new word typed into this form gets the search default too. */}
      <label className="relative block min-w-0 lg:col-span-2"><span aria-hidden="true" className="pointer-events-none absolute left-3 top-1.5 text-[0.75rem] leading-none text-fg-muted sm:left-4 lg:hidden">{T.sortLabel}</span><select name="sort" defaultValue={searchQuery || sort !== "newest" ? sort : ""} aria-label="Məhsulları sırala" className={cx(controlClass(), "cursor-pointer truncate max-lg:pb-1 max-lg:pt-5 max-sm:px-2 lg:px-3")}>{searchQuery && <option value="relevance">{SEARCH_QUALITY_TEXTS.sortRelevance}</option>}<option value={searchQuery ? "newest" : ""}>Ən yenilər</option><option value="price_asc">{T.sortPriceAsc}</option><option value="price_desc">{T.sortPriceDesc}</option><option value="name">Ad: A–Z</option></select></label>
      <button type="submit" className={cx(buttonClass({ pill: false }), "max-sm:px-2 max-sm:text-sm max-sm:[form:has([open])_&]:col-span-2 lg:col-span-2 lg:px-2")}>Axtar və filtrlə</button>
      {/* SEARCH-FILTERS-1: native <details> (opens without JavaScript); open when one of its filters is on. Its fields belong to this GET form. */}
      <details open={panelFilterCount > 0} data-catalog-filter-panel="" className={cx("group min-w-0 rounded-control border border-line-strong bg-white max-sm:open:col-span-2 sm:col-span-2 lg:order-2 lg:border-0", params.category ? "lg:col-span-8" : "lg:col-span-12")}>
        <summary className={cx(OPENER, "lg:w-fit lg:gap-3 lg:border lg:border-line-strong lg:hover:border-primary", focusRing)}>{panelFilterCount > 0 ? T.panelWithCount(panelFilterCount) : T.panel}</summary>
        <div className="grid gap-4 border-t border-line p-3 sm:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] sm:items-end sm:p-4 lg:mt-3 lg:rounded-card lg:border-0 lg:bg-surface-page">
          {/* SIZE-2 S8-3 (D9): only in a category that needs a size, with the sizes in stock there. */}
          {offeredSizes && <CatalogSizeFilter offered={offeredSizes} chosen={chosenSizes}/>}
          <fieldset className="grid min-w-0 gap-2">
            <legend className="mb-2 text-sm font-medium text-fg">{T.priceLegend}</legend>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid min-w-0 gap-1 text-xs font-medium text-fg-muted">{T.minLabel}<input name="minPrice" type="text" inputMode="decimal" autoComplete="off" maxLength={13} placeholder={T.minPlaceholder} defaultValue={filters.minPrice === null ? "" : formatChipAmount(filters.minPrice)} className={controlClass()}/></label>
              <label className="grid min-w-0 gap-1 text-xs font-medium text-fg-muted">{T.maxLabel}<input name="maxPrice" type="text" inputMode="decimal" autoComplete="off" maxLength={13} placeholder={T.maxPlaceholder} defaultValue={filters.maxPrice === null ? "" : formatChipAmount(filters.maxPrice)} className={controlClass()}/></label>
            </div>
            <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 text-sm text-fg"><input type="checkbox" name="stock" value="1" defaultChecked={filters.inStock} className={cx("h-5 w-5 shrink-0 accent-primary", focusRing)}/>{T.inStock}</label>
          </fieldset>
          <button type="submit" className={cx(buttonClass({ variant: "secondary", pill: false }), "sm:justify-self-start")}>{T.apply}</button>
        </div>
      </details>
    </form>
    {/* SEARCH-FILTERS-1: plain <a> (full page load, also without JavaScript). A Next <Link> that stays on /products did
        not commit in the 5433 browser check, on main as well (release-output/search-filters-1-report.md). */}
    {showClear && <ul aria-label={T.chipList} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      {chips.map((chip) => <li key={chip.key} className="inline-flex min-h-11 items-center gap-1 rounded-full bg-primary-subtle pl-3 text-fg-body"><span>{chip.label}</span><a href={chip.href} aria-label={chip.removeLabel} className={cx("inline-flex h-11 w-11 items-center justify-center rounded-full text-lg text-fg-muted hover:text-fg", focusRing)}>×</a></li>)}
      <li><a href={catalogClearFiltersHref(listState)} className={cx("inline-flex min-h-11 items-center rounded-sm px-1 font-medium text-primary hover:underline", focusRing)}>{T.clear}</a></li>
    </ul>}
    <details className="group mt-2 rounded-control border border-line-strong bg-white sm:mt-3 lg:hidden">
      <summary className={cx(OPENER, focusRing)}>Kateqoriyalar{selectedCategory ? `: ${selectedCategory.category.name}` : ""}</summary>
      <div className="border-t border-line p-2">{filterTree}</div>
    </details>
    <div className={cx("lg:mt-6 lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-6", FEW)}>
    <aside className="hidden border-line lg:sticky lg:top-32 lg:block lg:max-h-[calc(100dvh-9rem)] lg:self-start lg:overflow-y-auto lg:overscroll-contain lg:border-r lg:pr-3 lg:[scrollbar-width:thin]">{filterTree}</aside>
    <div className="min-w-0">
    {products.items.length ? <>
      <div className={cx("mt-4 lg:mt-0", PRODUCT_GRID_WITH_SIDEBAR_CLASS)}>{products.items.map(productCard)}</div>
      <nav aria-label="Məhsul səhifələri" className="mt-7 flex flex-wrap justify-between gap-3">
        {products.hasPrevious && products.previousCursor ? <Link rel="prev" href={catalogHref(products.previousCursor)} className={buttonClass({ variant: "secondary", size: "sm" })}>← Əvvəlki məhsullar</Link> : <span/>}
        {products.hasNext && products.nextCursor ? <Link rel="next" href={catalogHref(products.nextCursor)} className={buttonClass({ size: "sm" })}>Daha çox məhsul →</Link> : <span className="self-center text-xs text-fg-muted">Bütün uyğun məhsullar göstərildi</span>}
      </nav>
    </> : <div className="mt-4 lg:mt-0 [&>div]:rounded-card [&>div]:border-line">{selectedCategory && !searchQuery && !params.store && panelFilterCount === 0 && !products.hasPrevious
      ? <CategoryEmptyState links={categorySiblingLinks(categoryData.tree, selectedCategory.category.id)} />
      : categoryUnavailable && !searchQuery
        ? <CategoryEmptyState title="Bu kateqoriya hazırda mövcud deyil." detail="Bütün məhsullara və ya digər kateqoriyalara baxa bilərsiniz." links={categorySiblingLinks(categoryData.tree, "")} />
        : similarItems.length
          ? <section data-similar-products="" aria-labelledby="similar-products-title"><h2 id="similar-products-title" className="text-lg font-semibold tracking-tight text-fg [overflow-wrap:anywhere]">{SEARCH_QUALITY_TEXTS.similarHeading(searchQuery ?? "")}</h2><div className={cx("mt-4", PRODUCT_GRID_WITH_SIDEBAR_CLASS)}>{similarItems.map(productCard)}</div></section>
          : <EmptyState title="Məhsul tapılmadı" detail="Axtarış və filtrləri dəyişərək yenidən yoxlayın."/>}{products.hasPrevious && products.previousCursor && <Link rel="prev" href={catalogHref(products.previousCursor)} className={cx("mr-2 mt-4", buttonClass({ variant: "secondary", size: "sm" }))}>← Əvvəlki məhsullar</Link>}{products.hasNext && products.nextCursor && <Link rel="next" href={catalogHref(products.nextCursor)} className={cx("mt-4", buttonClass({ size: "sm" }))}>{"N\u00f6vb\u0259ti n\u0259tic\u0259l\u0259ri yoxla \u2192"}</Link>}</div>}
    </div>
    </div>
  </div>;
}
