import { Prisma, type PrismaClient } from "@prisma/client";
import { isPublicStoreEligible, type PublicStoreCandidate } from "@/lib/public-store-eligibility";
import type { PublicStoreEligibilityMemo } from "@/lib/public-store-eligibility-memo";
import { publicStoreEligibilityBaseWhere } from "@/lib/seller-legal-policy";
import { categoryScopeWhere } from "@/lib/category-where";
import { activeComplimentaryEntitlementSelect } from "@/lib/subscription-entitlements";
import { isPriceSort, productCatalogOrderBy, type ProductCatalogOrderBy, type ProductCatalogSort } from "@/lib/catalog-sort";
import { productInStockWhere, type InStockFieldSource } from "@/lib/product-in-stock-where";
import { productCardPromotionLinks } from "@/lib/product-card-select";
import { calculateEffectivePrice, productPromotions, type PromotionPriceInput } from "@/lib/promotion-pricing";

export const PUBLIC_PRODUCT_CATALOG_BATCH_SIZE = 100;
export const PUBLIC_PRODUCT_CATALOG_MAX_PAGE_SIZE = 50;
/** Candidate rows scanned by one cursor request (plus at most one probe row). */
export const PUBLIC_PRODUCT_CATALOG_MAX_SCAN_ROWS = 500;

const candidateSelect = {
  id: true,
  status: true,
  name: true,
  createdAt: true,
  listPrice: true,
  store: {
    select: {
      id: true,
      status: true,
      isActive: true,
      legalInfoApproved: true,
      adminManaged: true,
      city: { select: { isActive: true } },
      vendor: {
        select: {
          sellerType: true,
          legalName: true,
          voen: true,
          legalAddress: true,
          user: { select: { isActive: true } },
        },
      },
      subscription: {
        select: {
          status: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          plan: { select: { isActive: true, slug: true } },
        },
      },
      complimentaryEntitlements: activeComplimentaryEntitlementSelect,
    },
  },
} satisfies Prisma.ProductSelect;

/**
 * SEARCH-FILTERS-1: columns the exact price-range check needs (the card price = calculateEffectivePrice of these).
 * Read only when a price filter is on.
 */
function priceCheckSelect(now: Date) {
  return {
    storeId: true,
    price: true,
    discountPrice: true,
    promotionProducts: productCardPromotionLinks(now),
  } satisfies Prisma.ProductSelect;
}

type DecimalLike = Prisma.Decimal | number | string;
type CandidateRecord = Omit<Prisma.ProductGetPayload<{ select: typeof candidateSelect }>, "listPrice"> & { listPrice?: DecimalLike | null };
/** Present only when the query asked for `priceCheck` (a price filter is on). */
export type CandidatePriceFields = {
  storeId: string;
  price: DecimalLike;
  discountPrice: DecimalLike | null;
  promotionProducts: Array<{ promotion: PromotionPriceInput }>;
};
export type PublicProductCatalogCandidate = CandidateRecord & { store: PublicStoreCandidate } & Partial<CandidatePriceFields>;
export type ProductCursor =
  | { sort: "name"; name: string; id: string }
  | { sort: "newest"; createdAt: Date; id: string }
  | { sort: "price_asc" | "price_desc"; price: string; id: string };

type Direction = "after" | "before";
const CURSOR_PRICE_PATTERN = /^\d{1,10}\.\d{2}$/;

export function encodeProductCatalogCursor(cursor: ProductCursor, direction: Direction, recovery = false): string {
  const value = cursor.sort === "name"
    ? { s: cursor.sort, d: direction, n: cursor.name, i: cursor.id, r: recovery }
    : cursor.sort === "newest"
      ? { s: cursor.sort, d: direction, t: cursor.createdAt.toISOString(), i: cursor.id, r: recovery }
      : { s: cursor.sort, d: direction, p: cursor.price, i: cursor.id, r: recovery };
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function decodeProductCatalogCursor(value: string): { cursor: ProductCursor; direction: Direction; recovery: boolean } | null {
  if (!value || value.length > 1024) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof parsed.i !== "string" || parsed.i.length < 1 || parsed.i.length > 128
      || (parsed.r !== undefined && typeof parsed.r !== "boolean")
      || (parsed.d !== "after" && parsed.d !== "before")) return null;
    if (parsed.s === "name" && typeof parsed.n === "string" && parsed.n.length <= 500) {
      return { cursor: { sort: "name", name: parsed.n, id: parsed.i }, direction: parsed.d, recovery: parsed.r === true };
    }
    if (parsed.s === "newest" && typeof parsed.t === "string") {
      const createdAt = new Date(parsed.t);
      if (Number.isFinite(createdAt.getTime()) && createdAt.toISOString() === parsed.t) {
        return { cursor: { sort: "newest", createdAt, id: parsed.i }, direction: parsed.d, recovery: parsed.r === true };
      }
    }
    if ((parsed.s === "price_asc" || parsed.s === "price_desc") && typeof parsed.p === "string" && CURSOR_PRICE_PATTERN.test(parsed.p)) {
      return { cursor: { sort: parsed.s, price: parsed.p, id: parsed.i }, direction: parsed.d, recovery: parsed.r === true };
    }
  } catch { /* malformed public cursor */ }
  return null;
}

export type PublicProductCatalogFilters = {
  citySlug?: string | null;
  storeId?: string | null;
  categorySlug?: string | null;
  query?: string | null;
  searchFields?: "name" | "catalog";
  /** SEARCH-FILTERS-1: normalised amounts from lib/catalog-filters.ts ("12.50"), on the price the card shows. */
  minPrice?: string | null;
  maxPrice?: string | null;
  /** SEARCH-FILTERS-1: only products a buyer can add now (lib/product-in-stock-where.ts). */
  inStock?: boolean;
};

export type PublicProductCatalogQuery = {
  where: Prisma.ProductWhereInput;
  orderBy: ProductCatalogOrderBy;
  take: number;
  /** SEARCH-FILTERS-1: also read the price columns and current campaign links (a price filter is on). */
  priceCheck?: { now: Date };
};

export type PublicProductCatalogClient<T extends { id: string }> = {
  findCandidates(query: PublicProductCatalogQuery): Promise<PublicProductCatalogCandidate[]>;
  findRecords(ids: string[]): Promise<T[]>;
  /** Column reference source for the in-stock filter (the Prisma clients set it). */
  inStockFields?: InStockFieldSource;
};

function hasPriceFilter(filters: PublicProductCatalogFilters): boolean {
  return Boolean(filters.minPrice || filters.maxPrice);
}

/**
 * SQL pre-filter of the price range: "listPrice" in range, OR a campaign is on now (its price is computed from the base
 * price, so it can be inside the range while "listPrice" is not). The exact check on the card price runs in code
 * (productInPriceRange); this only narrows the scan and never drops a product the card would show in range.
 */
function priceRangeWhere(filters: PublicProductCatalogFilters, now: Date): Prisma.ProductWhereInput {
  const range: Prisma.DecimalNullableFilter<"Product"> = {};
  if (filters.minPrice) range.gte = filters.minPrice;
  if (filters.maxPrice) range.lte = filters.maxPrice;
  return {
    OR: [
      { listPrice: range },
      { promotionProducts: { some: { promotion: { isActive: true, startsAt: { lte: now }, endsAt: { gte: now } } } } },
    ],
  };
}

/** The exact check: the price the card shows (calculateEffectivePrice, same inputs as the card) is inside the range. */
export function productInPriceRange(
  candidate: Partial<CandidatePriceFields>,
  filters: Pick<PublicProductCatalogFilters, "minPrice" | "maxPrice">,
  now: Date,
): boolean {
  if (candidate.price === undefined || candidate.storeId === undefined) throw new Error("PUBLIC_PRODUCT_CATALOG_PRICE_FIELDS_MISSING");
  const shown = calculateEffectivePrice(
    candidate.price,
    candidate.discountPrice ?? null,
    productPromotions(candidate.promotionProducts ?? [], candidate.storeId),
    now,
  ).unitPrice;
  if (filters.minPrice && shown.lt(filters.minPrice)) return false;
  if (filters.maxPrice && shown.gt(filters.maxPrice)) return false;
  return true;
}

export function publicProductCatalogCandidateWhere(
  filters: PublicProductCatalogFilters = {},
  now = new Date(),
  inStockFields?: InStockFieldSource,
): Prisma.ProductWhereInput {
  const storeFilters: Prisma.StoreWhereInput[] = [publicStoreEligibilityBaseWhere(now)];
  if (filters.citySlug) storeFilters.push({ city: { isActive: true, slug: filters.citySlug } });
  if (filters.storeId) storeFilters.push({ id: filters.storeId });

  const where: Prisma.ProductWhereInput = {
    status: "ACTIVE",
    store: { is: { AND: storeFilters } },
  };
  if (filters.categorySlug) {
    // A top-level slug includes its subcategories; a subcategory slug only itself (lib/category-where.ts).
    where.category = categoryScopeWhere(filters.categorySlug);
  }
  if (filters.query) {
    const textFields = filters.searchFields === "catalog"
      ? [
        { name: { contains: filters.query, mode: "insensitive" as const } },
        { description: { contains: filters.query, mode: "insensitive" as const } },
        { sku: { contains: filters.query, mode: "insensitive" as const } },
      ]
      : [{ name: { contains: filters.query, mode: "insensitive" as const } }];
    where.OR = textFields;
  }
  // SEARCH-FILTERS-1: extra conditions inside the same public filter (status ACTIVE + store base filter above), added
  // only when set, so the filter without them is exactly the previous one.
  const extra: Prisma.ProductWhereInput[] = [];
  if (hasPriceFilter(filters)) extra.push(priceRangeWhere(filters, now));
  if (filters.inStock) {
    if (!inStockFields) throw new Error("PUBLIC_PRODUCT_CATALOG_STOCK_FIELDS_MISSING");
    extra.push(productInStockWhere(inStockFields));
  }
  if (extra.length) where.AND = extra;
  return where;
}

export function publicProductCatalogCursorResponse<T>(page: {
  items: T[];
  pageSize: number;
  hasNext: boolean;
  hasPrevious: boolean;
  nextCursor: string | null;
  previousCursor: string | null;
}) {
  return {
    items: page.items,
    pageSize: page.pageSize,
    hasNext: page.hasNext,
    hasPrevious: page.hasPrevious,
    nextCursor: page.nextCursor,
    previousCursor: page.previousCursor,
  };
}

type CatalogPrismaClient = (Pick<PrismaClient, "product"> | Pick<Prisma.TransactionClient, "product">) & Partial<InStockFieldSource>;

function inStockFieldsOf(client: CatalogPrismaClient): InStockFieldSource | undefined {
  return client.inventory ? { inventory: client.inventory } as InStockFieldSource : undefined;
}

export function createPrismaPublicProductCatalogClient<I extends Prisma.ProductInclude>(
  client: CatalogPrismaClient,
  include: I,
): PublicProductCatalogClient<Prisma.ProductGetPayload<{ include: I }>> {
  return {
    findCandidates: ({ where, orderBy, take, priceCheck }) => client.product.findMany({
      where,
      select: priceCheck ? { ...candidateSelect, ...priceCheckSelect(priceCheck.now) } : candidateSelect,
      orderBy,
      take,
    }) as Promise<PublicProductCatalogCandidate[]>,
    findRecords: (ids) => client.product.findMany({
      where: { id: { in: ids } },
      include,
    }),
    inStockFields: inStockFieldsOf(client),
  };
}

/** CLEANUP-2: the candidate columns without the store's eligibility fields (those come from the request memo). */
const candidateWithoutStoreSelect = {
  id: true,
  status: true,
  name: true,
  createdAt: true,
  listPrice: true,
  storeId: true,
} satisfies Prisma.ProductSelect;

/**
 * A store row that is gone between the product read and the store read (no snapshot transaction). It fails
 * isPublicStoreEligible at the first check, so the product is skipped exactly like a product of an ineligible store.
 */
function unavailableStoreCandidate(id: string): PublicStoreCandidate {
  return {
    id, status: "UNAVAILABLE", isActive: false, legalInfoApproved: false, adminManaged: false,
    city: { isActive: false },
    vendor: { user: { isActive: false }, sellerType: null, legalName: null, voen: null, legalAddress: null },
    subscription: null,
    complimentaryEntitlements: [],
  };
}

/**
 * Same as createPrismaPublicProductCatalogClient, but the page rows are read with a `select` (only the columns the page
 * renders, e.g. lib/product-card-select.ts) instead of full rows. The select must include `id`.
 *
 * CLEANUP-2: with `stores` (the request's store-eligibility memo), the candidate query reads only the product columns
 * and each candidate's store row comes from the memo, which reads only stores it has not seen in this request (the
 * store-filter scan on the same page already loaded them). The rows are the same fields as the nested select, so
 * isPublicStoreEligible gives the same answer. Without `stores`: unchanged nested select.
 */
export function createPrismaPublicProductCatalogSelectClient<S extends Prisma.ProductSelect & { id: true }>(
  client: CatalogPrismaClient,
  select: S,
  stores?: Pick<PublicStoreEligibilityMemo, "load">,
): PublicProductCatalogClient<Prisma.ProductGetPayload<{ select: S }> & { id: string }> {
  return {
    findCandidates: stores
      ? async ({ where, orderBy, take, priceCheck }) => {
        const products = await client.product.findMany({
          where,
          select: priceCheck ? { ...candidateWithoutStoreSelect, ...priceCheckSelect(priceCheck.now) } : candidateWithoutStoreSelect,
          orderBy,
          take,
        });
        const storesById = await stores.load(products.map((product) => product.storeId));
        // storeId stays on the row only when the price check needs it (productInPriceRange).
        return products.map(({ storeId, ...product }) => ({
          ...product,
          ...(priceCheck ? { storeId } : {}),
          store: storesById.get(storeId) ?? unavailableStoreCandidate(storeId),
        })) as PublicProductCatalogCandidate[];
      }
      : ({ where, orderBy, take, priceCheck }) => client.product.findMany({
        where,
        select: priceCheck ? { ...candidateSelect, ...priceCheckSelect(priceCheck.now) } : candidateSelect,
        orderBy,
        take,
      }) as Promise<PublicProductCatalogCandidate[]>,
    findRecords: (ids) => client.product.findMany({
      where: { id: { in: ids } },
      select,
    }) as unknown as Promise<(Prisma.ProductGetPayload<{ select: S }> & { id: string })[]>,
    inStockFields: inStockFieldsOf(client),
  };
}

function orderByFor(sort: ProductCatalogSort, direction: Direction = "after"): PublicProductCatalogQuery["orderBy"] {
  const order = productCatalogOrderBy(sort);
  if (direction === "after") return order;
  if (sort === "name") return [{ name: "desc" }, { id: "desc" }];
  if (sort === "price_asc") return [{ listPrice: "desc" }, { id: "desc" }];
  if (sort === "price_desc") return [{ listPrice: "asc" }, { id: "asc" }];
  return [{ createdAt: "asc" }, { id: "asc" }];
}

function cursorWhere(cursor: ProductCursor, direction: Direction = "after"): Prisma.ProductWhereInput {
  const after = direction === "after";
  if (cursor.sort === "name") {
    return {
      OR: [
        { name: { [after ? "gt" : "lt"]: cursor.name } },
        { name: cursor.name, id: { [after ? "gt" : "lt"]: cursor.id } },
      ],
    };
  }
  if (cursor.sort === "newest") {
    return {
      OR: [
        { createdAt: { [after ? "lt" : "gt"]: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { [after ? "lt" : "gt"]: cursor.id } },
      ],
    };
  }
  // price_asc pages forward to higher prices, price_desc to lower ones; id breaks ties in the same direction.
  const forward = (cursor.sort === "price_asc") === after ? "gt" : "lt";
  return {
    OR: [
      { listPrice: { [forward]: cursor.price } },
      { listPrice: cursor.price, id: { [forward]: cursor.id } },
    ],
  };
}

function cursorFor(candidate: PublicProductCatalogCandidate, sort: ProductCatalogSort): ProductCursor {
  if (sort === "name") return { sort, name: candidate.name, id: candidate.id };
  if (isPriceSort(sort)) {
    if (candidate.listPrice === null || candidate.listPrice === undefined) throw new Error("PUBLIC_PRODUCT_CATALOG_LIST_PRICE_MISSING");
    return { sort, price: new Prisma.Decimal(candidate.listPrice).toFixed(2), id: candidate.id };
  }
  return { sort, createdAt: candidate.createdAt, id: candidate.id };
}

export async function findPublicProductCatalogPage<T extends { id: string }>(
  client: PublicProductCatalogClient<T>,
  filters: PublicProductCatalogFilters,
  options: {
    sort: ProductCatalogSort;
    now?: Date;
    offset?: number;
    cursor?: string;
    paginate?: boolean;
    limit: number;
    exactTotal?: boolean;
    batchSize?: number;
    maxScanRows?: number;
    /**
     * Callers that read without a snapshot transaction (plain reads, so no pool connection is held for the whole scan)
     * set this: a product that disappears between the candidate scan and the record read is left out of the page
     * instead of failing the request. Paging is unaffected, because cursors come from the scanned candidates.
     * Default false: inside a RepeatableRead transaction a missing record is a bug and still throws.
     */
    allowMissingRecords?: boolean;
  },
): Promise<{ items: T[]; pageSize: number; total: number | null; hasNext: boolean; hasPrevious: boolean; nextCursor: string | null; previousCursor: string | null }> {
  const batchSize = options.batchSize ?? PUBLIC_PRODUCT_CATALOG_BATCH_SIZE;
  const maxScanRows = options.maxScanRows ?? PUBLIC_PRODUCT_CATALOG_MAX_SCAN_ROWS;
  const offset = options.offset ?? 0;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) {
    throw new RangeError("PUBLIC_PRODUCT_CATALOG_BATCH_SIZE_OUT_OF_RANGE");
  }
  if (!Number.isInteger(maxScanRows) || maxScanRows < 1 || maxScanRows > 5000) {
    throw new RangeError("PUBLIC_PRODUCT_CATALOG_SCAN_LIMIT_OUT_OF_RANGE");
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(options.limit) || options.limit < 1
    || options.limit > PUBLIC_PRODUCT_CATALOG_MAX_PAGE_SIZE
    || !Number.isSafeInteger(offset + options.limit)) {
    throw new RangeError("PUBLIC_PRODUCT_CATALOG_PAGINATION_OUT_OF_RANGE");
  }

  const parsedCursor = options.cursor === undefined ? null : decodeProductCatalogCursor(options.cursor);
  if (options.cursor !== undefined && (!parsedCursor || parsedCursor.cursor.sort !== options.sort)) {
    throw new RangeError("PUBLIC_PRODUCT_CATALOG_CURSOR_INVALID");
  }
  const cursorPaging = options.paginate === true || parsedCursor !== null;
  if (cursorPaging && options.exactTotal) throw new RangeError("PUBLIC_PRODUCT_CATALOG_CURSOR_EXACT_TOTAL_UNSUPPORTED");
  if (cursorPaging && options.offset) throw new RangeError("PUBLIC_PRODUCT_CATALOG_CURSOR_OFFSET_CONFLICT");
  const direction = parsedCursor?.direction ?? "after";
  const now = options.now ?? new Date();
  const candidateWhere = publicProductCatalogCandidateWhere(filters, now, client.inStockFields);
  // Price sorts page on "listPrice"; the trigger fills it on every write, so this only guards the cursor math.
  const baseWhere: Prisma.ProductWhereInput = isPriceSort(options.sort)
    ? { AND: [candidateWhere, { listPrice: { not: null } }] }
    : candidateWhere;
  const priceFilter = hasPriceFilter(filters);
  const priceCheck = priceFilter ? { now } : undefined;
  const orderBy = orderByFor(options.sort, direction);
  const selectedIds: string[] = [];
  const selectedCursors: ProductCursor[] = [];
  let eligibleCount = 0;
  let cursor: ProductCursor | undefined;
  let hasMore = false;
  let scanned = 0;
  let scanContinuation = false;
  const pageEnd = offset + options.limit;

  // Cursor pages have a strict candidate scan ceiling plus one continuation
  // probe. Legacy offset/exact-total callers intentionally retain their old
  // semantics and may scan the complete candidate set.
  while (true) {
    const take = cursorPaging ? Math.min(batchSize, maxScanRows - scanned) : batchSize;
    if (take < 1) break;
    const candidates = await client.findCandidates({
      where: { AND: [baseWhere, ...(cursor ? [cursorWhere(cursor, direction)] : []), ...(parsedCursor && !cursor ? [cursorWhere(parsedCursor.cursor, direction)] : [])] },
      orderBy,
      take,
      ...(priceCheck ? { priceCheck } : {}),
    });
    if (candidates.length === 0) break;

    for (const candidate of candidates) {
      cursor = cursorFor(candidate, options.sort);
      scanned += 1;
      if (candidate.status !== "ACTIVE" || !isPublicStoreEligible(candidate.store, now)) continue;
      if (priceFilter && !productInPriceRange(candidate, filters, now)) continue;

      if (cursorPaging) {
        if (selectedIds.length >= options.limit) { hasMore = true; break; }
        selectedIds.push(candidate.id);
        selectedCursors.push(cursorFor(candidate, options.sort));
      } else if (eligibleCount >= offset && eligibleCount < pageEnd) {
        selectedIds.push(candidate.id);
        selectedCursors.push(cursorFor(candidate, options.sort));
      }
      eligibleCount += 1;
      if (!options.exactTotal && !cursorPaging && selectedIds.length >= options.limit) break;
    }

    if (cursorPaging && hasMore) break;
    if (cursorPaging && scanned >= maxScanRows) {
      // A one-row probe distinguishes exhaustion from a bounded continuation.
      // The probe is not consumed; the next page starts after lastScanned.
      const probe = await client.findCandidates({
        where: { AND: [baseWhere, cursor ? cursorWhere(cursor, direction) : cursorWhere(parsedCursor!.cursor, direction)] },
        orderBy,
        take: 1,
        ...(priceCheck ? { priceCheck } : {}),
      });
      if (probe.length) { hasMore = true; scanContinuation = true; }
      break;
    }
    if (!options.exactTotal && !cursorPaging && selectedIds.length >= options.limit) break;
    if (candidates.length < take) break;
  }

  if (selectedIds.length === 0) {
    const continuation = hasMore && cursor ? encodeProductCatalogCursor(cursor, direction, parsedCursor?.recovery) : null;
    const recovery = parsedCursor && !parsedCursor.recovery
      ? encodeProductCatalogCursor(parsedCursor.cursor, direction === "after" ? "before" : "after", true)
      : null;
    const continueInRequestedDirection = continuation !== null;
    return {
      items: [],
      pageSize: options.limit,
      total: options.exactTotal ? eligibleCount : null,
      hasNext: direction === "after" ? continueInRequestedDirection : !continueInRequestedDirection && Boolean(recovery),
      hasPrevious: direction === "before" ? continueInRequestedDirection : !continueInRequestedDirection && Boolean(recovery),
      nextCursor: direction === "after" ? continuation : !continueInRequestedDirection ? recovery : null,
      previousCursor: direction === "before" ? continuation : !continueInRequestedDirection ? recovery : null,
    };
  }

  if (parsedCursor?.direction === "before") {
    selectedIds.reverse();
    selectedCursors.reverse();
  }
  const records = await client.findRecords(selectedIds);
  const recordsById = new Map(records.map((record) => [record.id, record]));
  const items = selectedIds.flatMap((id) => {
    const item = recordsById.get(id);
    return item === undefined ? [] : [item];
  });
  if (items.length !== selectedIds.length && !options.allowMissingRecords) {
    throw new Error("PUBLIC_PRODUCT_CATALOG_RESULT_CHANGED");
  }
  const isCursorPage = cursorPaging;
  const hasNext = isCursorPage ? (direction === "after" ? hasMore : Boolean(parsedCursor)) : false;
  const hasPrevious = isCursorPage ? (direction === "before" ? hasMore : Boolean(parsedCursor)) : false;
  const nextBoundary = direction === "after" && scanContinuation ? cursorForCandidateCursor(cursor, options.sort) : selectedCursors.at(-1)!;
  const previousBoundary = direction === "before" && scanContinuation ? cursorForCandidateCursor(cursor, options.sort) : selectedCursors[0];
  return {
    items,
    pageSize: options.limit,
    total: options.exactTotal ? eligibleCount : null,
    hasNext,
    hasPrevious,
    nextCursor: hasNext && selectedCursors.length ? encodeProductCatalogCursor(nextBoundary, "after", parsedCursor?.recovery) : null,
    previousCursor: hasPrevious && selectedCursors.length ? encodeProductCatalogCursor(direction === "before" && scanContinuation ? previousBoundary : selectedCursors[0], "before", parsedCursor?.recovery) : null,
  };
}

function cursorForCandidateCursor(cursor: ProductCursor | undefined, sort: ProductCatalogSort): ProductCursor {
  if (!cursor || cursor.sort !== sort) throw new Error("PUBLIC_PRODUCT_CATALOG_CURSOR_BOUNDARY_MISSING");
  return cursor;
}
