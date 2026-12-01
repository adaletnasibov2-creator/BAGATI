/**
 * SEARCH-QUALITY-1: the ONE product text-search condition, used by /products, the store page, GET /api/products,
 * GET /api/products/cursor, the seller product list and the admin product list.
 *
 * It reads only the folded columns Product."searchName" (the name) and Product."searchText" (name + SKU + the first
 * 1 000 characters of the description), which the database trigger "Product_searchText_trigger" keeps; the app never
 * writes them. The search word is folded with the same table (lib/search-fold.ts), so a plain LIKE (no ILIKE) is
 * enough, and with the optional pg_trgm GIN indexes (release-output/search-quality-1/trgm.sql) PostgreSQL can use them.
 *
 * Every word must match (AND), in any order; a word matches when any of its forms (stem, k/q -> y/g form) is inside the
 * text, or (buyer pages, D5) when a category or brand name has a word starting with it.
 */
import type { Prisma } from "@prisma/client";
import { escapeSearchLike, foldSearchText, searchTokens, type PreparedSearch } from "@/lib/search-fold";

export type ProductSearchFields = "name" | "catalog";

/** Folded category / brand names (lib/search-name-lookup.ts). Only active categories with an active parent. */
export type SearchNameLookup = {
  categories: ReadonlyArray<{ id: string; parentId: string | null; folded: string }>;
  brands: ReadonlyArray<{ id: string; folded: string }>;
};

/** A word shorter than this does not match category / brand names (too many accidental hits). */
export const SEARCH_NAME_LOOKUP_MIN_LENGTH = 3;
/** Upper bound of one IN list. */
export const SEARCH_NAME_LOOKUP_MAX_IDS = 1000;

/** Matches no row: a search without any letter or digit (e.g. "%"). */
const NO_MATCH: Prisma.ProductWhereInput = { id: { in: [] } };

function wordStartsWith(folded: string, variant: string): boolean {
  return folded.startsWith(variant) || folded.includes(` ${variant}`);
}

/** Category ids whose name has a word starting with one of the variants; a top-level category brings its children. */
export function matchingCategoryIds(lookup: SearchNameLookup | undefined, variants: string[]): string[] {
  if (!lookup || variants.every((variant) => variant.length < SEARCH_NAME_LOOKUP_MIN_LENGTH)) return [];
  const hits = new Set<string>();
  for (const category of lookup.categories) {
    if (variants.some((variant) => variant.length >= SEARCH_NAME_LOOKUP_MIN_LENGTH && wordStartsWith(category.folded, variant))) hits.add(category.id);
  }
  for (const category of lookup.categories) if (category.parentId && hits.has(category.parentId)) hits.add(category.id);
  return [...hits].slice(0, SEARCH_NAME_LOOKUP_MAX_IDS);
}

export function matchingBrandIds(lookup: SearchNameLookup | undefined, variants: string[]): string[] {
  if (!lookup) return [];
  return lookup.brands
    .filter((brand) => variants.some((variant) => variant.length >= SEARCH_NAME_LOOKUP_MIN_LENGTH && wordStartsWith(brand.folded, variant)))
    .map((brand) => brand.id)
    .slice(0, SEARCH_NAME_LOOKUP_MAX_IDS);
}

function column(fields: ProductSearchFields): "searchName" | "searchText" {
  return fields === "name" ? "searchName" : "searchText";
}

/**
 * The text-search condition, or null when there is no search (empty input). A search without any word ("%", "-")
 * matches nothing.
 */
export function productSearchWhere(
  raw: string | null | undefined,
  options: { fields?: ProductSearchFields; lookup?: SearchNameLookup } = {},
): Prisma.ProductWhereInput | null {
  if (!raw || !raw.trim()) return null;
  const search = searchTokens(raw);
  if (search.tokens.length === 0) return NO_MATCH;
  const field = column(options.fields ?? "catalog");
  return {
    AND: search.tokens.map((token) => {
      const alternatives: Prisma.ProductWhereInput[] = token.variants.map((variant) => ({ [field]: { contains: escapeSearchLike(variant) } }));
      const categoryIds = matchingCategoryIds(options.lookup, token.variants);
      if (categoryIds.length) alternatives.push({ categoryId: { in: categoryIds } });
      const brandIds = matchingBrandIds(options.lookup, token.variants);
      if (brandIds.length) alternatives.push({ brandId: { in: brandIds } });
      return alternatives.length === 1 ? alternatives[0] : { OR: alternatives };
    }),
  };
}

/** Number of "Ən uyğun" buckets before the in-stock split. */
export const RELEVANCE_BUCKET_COUNT = 5;

/**
 * "Ən uyğun" buckets on the folded name (best first). Each entry is the bucket's own condition; the caller adds the
 * search condition itself, so bucket 4 ("everything else that matched": SKU, description, category or brand only) is
 * an empty condition. Buckets are made exclusive by relevanceSegments().
 *  0 name equals the search; 1 name starts with it; 2 every word starts a word of the name; 3 every word is inside the
 *  name; 4 the rest.
 */
export function relevanceBucketConditions(search: PreparedSearch): Prisma.ProductWhereInput[] {
  const whole = [...new Set([search.folded, search.stemmed].filter(Boolean))].map(escapeSearchLike);
  const everyToken = (condition: (variant: string) => Prisma.ProductWhereInput): Prisma.ProductWhereInput => ({
    AND: search.tokens.map((token) => ({ OR: token.variants.map((variant) => condition(escapeSearchLike(variant))) })),
  });
  return [
    { searchName: { in: [...new Set([search.folded, search.stemmed].filter(Boolean))] } },
    { OR: whole.map((value) => ({ searchName: { startsWith: value } })) },
    everyToken((variant) => ({ OR: [{ searchName: { startsWith: variant } }, { searchName: { contains: ` ${variant}` } }] })),
    everyToken((variant) => ({ searchName: { contains: variant } })),
    {},
  ];
}

/**
 * The scan segments of the "Ən uyğun" order: each bucket (exclusive of the earlier ones), split into in stock first and
 * then not in stock when `inStock` is given (10 segments), else 5 segments.
 */
export function relevanceSegments(search: PreparedSearch, inStock?: Prisma.ProductWhereInput): Prisma.ProductWhereInput[] {
  const conditions = relevanceBucketConditions(search);
  const exclusive = conditions.map((condition, index) => {
    const earlier = conditions.slice(0, index);
    const parts = [condition, ...(earlier.length ? [{ NOT: earlier }] : [])].filter((part) => Object.keys(part).length > 0);
    return parts.length === 1 ? parts[0] : { AND: parts };
  });
  if (!inStock) return exclusive;
  return exclusive.flatMap((bucket) => [{ AND: [bucket, inStock] }, { AND: [bucket, { NOT: [inStock] }] }]);
}

/** A short key of the search the relevance cursor belongs to (a cursor of another search is rejected). */
export function relevanceSearchKey(raw: string | null | undefined): string {
  const text = searchTokens(raw).stemmed;
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Folds one category / brand name for the lookup (same table as the columns). */
export function foldLookupName(name: string): string {
  return foldSearchText(name);
}
