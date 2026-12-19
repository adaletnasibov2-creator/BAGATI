/**
 * REGION-ALL-PRODUCTS-1 (owner decision 2026-12-19): a city is only a store filter that the buyer chooses on purpose.
 *
 * - The address of the store list (/stores?city=<slug>) is the ONLY place where the choice lives. Nothing is saved in or
 *   read from the browser, a cookie, the profile, the device location or the IP address, and there is no default city.
 * - Products are never narrowed by city: the product pages ignore ?city= (old links keep working and show everything).
 */
export const STORES_PATH = "/stores";

type CitySlug = { slug: string };
type ReadableParams = { get(name: string): string | null };

/** The city the buyer chose, or null (= all cities). Only /stores has one; ?city= on any other page means nothing. */
export function chosenStoreCity<T extends CitySlug>(pathname: string | null, params: ReadableParams, cities: readonly T[]): T | null {
  if (pathname !== STORES_PATH) return null;
  const slug = params.get("city");
  return slug ? cities.find((city) => city.slug === slug) ?? null : null;
}

/** Where a choice in the city menu leads: that city's stores, or all stores (null). A store search (?q=) is kept, the page cursor is not. */
export function storeCityHref(pathname: string | null, params: ReadableParams, slug: string | null): string {
  const next = new URLSearchParams();
  const query = pathname === STORES_PATH ? params.get("q") : null;
  if (query) next.set("q", query);
  if (slug) next.set("city", slug);
  return `${STORES_PATH}${next.size ? `?${next.toString()}` : ""}`;
}
