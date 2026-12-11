/**
 * SEO-1: robots.txt rules and schema.org JSON-LD (Product on the product page, WebSite + Organization on the home
 * page). Pure: no database, no request. Pages pass only what they already show, after their own eligibility checks.
 *
 * Only real data: no rating, review, shipping, return or delivery claims, no brand (the product page does not show
 * one). URLs are absolute from APP_BASE_URL (lib/category-seo.ts absoluteSiteUrl, the same rule as the canonicals);
 * without a valid base the URL fields are left out.
 */
import type { MetadataRoute } from "next";
import { absoluteSiteUrl } from "@/lib/category-seo";
import { absoluteImageUrl, BRAND_LOGO_IMAGE } from "@/lib/share-preview";

// ---------------------------------------------------------------------------------------------------------------
// robots.txt

/**
 * Private or per-visitor areas. /admin is deliberately NOT listed: naming it would advertise the admin path
 * (lib/admin-surface.ts, scripts/admin-entry-hardening.test.ts); admin pages and APIs already send
 * X-Robots-Tag noindex and /api below covers /api/admin without naming it. /_next and images stay allowed (Google
 * needs them to render the pages).
 */
export const ROBOTS_DISALLOW = [
  "/api", "/vendor", "/account", "/cart", "/checkout", "/orders", "/favorites",
  "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/auth",
] as const;

export function robotsConfig(base: string | undefined = process.env.APP_BASE_URL): MetadataRoute.Robots {
  const sitemap = absoluteSiteUrl("/sitemap.xml", base);
  return {
    rules: { userAgent: "*", allow: "/", disallow: [...ROBOTS_DISALLOW] },
    ...(sitemap ? { sitemap } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// JSON-LD

export type JsonLd = Record<string, unknown>;

/**
 * JSON for a <script type="application/ld+json"> body. Seller-written text (names, descriptions) must never close
 * the script tag or open a comment/CDATA: "<", ">" and "&" become \u escapes (still the same JSON value), and the
 * two line separators that old JavaScript parsers reject are escaped as well.
 */
export function serializeJsonLd(data: JsonLd | JsonLd[]): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export const JSON_LD_DESCRIPTION_MAX = 5000;
const IN_STOCK = "https://schema.org/InStock";
const OUT_OF_STOCK = "https://schema.org/OutOfStock";

/** Plain text: whitespace collapsed, trimmed, at most 5000 characters; empty -> undefined. */
export function plainJsonLdText(value: string | null | undefined, max = JSON_LD_DESCRIPTION_MAX): string | undefined {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

export type ProductJsonLdInput = {
  id: string;
  name: string;
  description: string | null;
  images: string[];
  sku: string | null;
  storeName: string;
  /** Effective price the page shows for the product itself (calculateEffectivePrice(...).unitPrice), "12.50". */
  unitPrice: string;
  /** Product-level stock as the page computes it (no-variant products). */
  stock: number;
  /** All variants as the page builds them; inactive ones are ignored (the page never sells them). */
  variants: { isActive: boolean; available: number; unitPrice: string }[];
  base?: string;
};

/**
 * schema.org Product for one public product page. Offers follow the page:
 * - no variants: one Offer at the product price, InStock when stock > 0;
 * - variants: the active ones; one Offer when they all cost the same, else an AggregateOffer with lowPrice/highPrice;
 *   InStock when at least one active variant has stock. No active variant: one OutOfStock Offer at the product price.
 */
export function productJsonLd(input: ProductJsonLdInput): JsonLd {
  const base = input.base ?? process.env.APP_BASE_URL;
  const url = absoluteSiteUrl(`/products/${input.id}`, base) ?? undefined;
  const images = [...new Set(input.images.map((image) => absoluteImageUrl(image, base)).filter((image): image is string => Boolean(image)))];
  const description = plainJsonLdText(input.description);
  const seller = { "@type": "Organization", name: input.storeName };
  const offerBase = { priceCurrency: "AZN", ...(url ? { url } : {}), seller };

  const hasVariants = input.variants.length > 0;
  const active = input.variants.filter((variant) => variant.isActive);
  let offers: JsonLd;
  if (!hasVariants || active.length === 0) {
    const available = hasVariants ? false : input.stock > 0;
    offers = { "@type": "Offer", price: input.unitPrice, availability: available ? IN_STOCK : OUT_OF_STOCK, ...offerBase };
  } else {
    const prices = active.map((variant) => Number(variant.unitPrice));
    const low = Math.min(...prices);
    const high = Math.max(...prices);
    const availability = active.some((variant) => variant.available > 0) ? IN_STOCK : OUT_OF_STOCK;
    offers = low === high
      ? { "@type": "Offer", price: low.toFixed(2), availability, ...offerBase }
      : { "@type": "AggregateOffer", lowPrice: low.toFixed(2), highPrice: high.toFixed(2), offerCount: active.length, availability, ...offerBase };
  }

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name,
    ...(images.length ? { image: images } : {}),
    ...(description ? { description } : {}),
    ...(input.sku?.trim() ? { sku: input.sku.trim() } : {}),
    ...(url ? { url } : {}),
    offers,
  };
}

/**
 * PILOT-READY-1 item 3: schema.org BreadcrumbList from the page's own visible breadcrumb (the same crumbs, same order,
 * same names). Every linked crumb gets its absolute URL; the last crumb is the current page and, as Google allows,
 * has no `item`. Null without a valid APP_BASE_URL (no absolute URLs to give) or with fewer than two crumbs.
 */
export function breadcrumbJsonLd(crumbs: readonly { name: string; href: string | null }[], base: string | undefined = process.env.APP_BASE_URL): JsonLd | null {
  if (crumbs.length < 2 || !absoluteSiteUrl("/", base)) return null;
  const itemListElement: JsonLd[] = [];
  for (const [index, crumb] of crumbs.entries()) {
    const last = index === crumbs.length - 1;
    const item = crumb.href && !last ? absoluteSiteUrl(crumb.href, base) : null;
    if (!last && !item) return null;
    itemListElement.push({ "@type": "ListItem", position: index + 1, name: crumb.name, ...(item ? { item } : {}) });
  }
  return { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement };
}

export type StoreJsonLdInput = {
  id: string;
  name: string;
  description: string | null;
  /** Only images the page itself shows (owned store assets): logo, then banner. */
  images: (string | null)[];
  /** formatStoreAddress result (street with the city) and the city name, both as the page shows them. */
  address: string | null;
  cityName: string | null;
  coordinates: { latitude: number; longitude: number } | null;
  /** E.164 from normalizeAzPhone (the same number the page shows), else null. */
  telephone: string | null;
  /** Valid daily hours (storeHoursOf), else null. */
  hours: { openingTime: string; closingTime: string } | null;
  base?: string;
};

/**
 * STORE-FRONT-1: schema.org Store for one public store page, built only from what the page shows. No rating, no
 * price range, no email. Null without a valid APP_BASE_URL (no url to give). Hours are the same every day.
 */
export function storeJsonLd(input: StoreJsonLdInput): JsonLd | null {
  const base = input.base ?? process.env.APP_BASE_URL;
  const url = absoluteSiteUrl(`/stores/${input.id}`, base);
  if (!url) return null;
  const images = [...new Set(input.images.map((image) => (image ? absoluteImageUrl(image, base) : null)).filter((image): image is string => Boolean(image)))];
  const description = plainJsonLdText(input.description);
  const street = plainJsonLdText(input.address, 300);
  const city = plainJsonLdText(input.cityName, 120);
  const address = street || city
    ? { "@type": "PostalAddress", ...(street ? { streetAddress: street } : {}), ...(city ? { addressLocality: city } : {}), addressCountry: "AZ" }
    : null;
  const geo = input.coordinates && Number.isFinite(input.coordinates.latitude) && Number.isFinite(input.coordinates.longitude)
    ? { "@type": "GeoCoordinates", latitude: input.coordinates.latitude, longitude: input.coordinates.longitude }
    : null;
  return {
    "@context": "https://schema.org",
    "@type": "Store",
    "@id": `${url}#store`,
    name: input.name,
    url,
    ...(images.length ? { image: images } : {}),
    ...(description ? { description } : {}),
    ...(address ? { address } : {}),
    ...(geo ? { geo } : {}),
    ...(input.telephone ? { telephone: input.telephone } : {}),
    ...(input.hours ? { openingHours: `Mo-Su ${input.hours.openingTime}-${input.hours.closingTime}` } : {}),
  };
}

export const SITE_JSON_LD_NAME = "BAGATI";

/** WebSite + Organization for the home page; null without a valid APP_BASE_URL (no url to give). No SearchAction. */
export function homeJsonLd(base: string | undefined = process.env.APP_BASE_URL): JsonLd | null {
  const url = absoluteSiteUrl("/", base);
  if (!url) return null;
  const logo = absoluteImageUrl(BRAND_LOGO_IMAGE.path, base);
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": `${url}#website`, name: SITE_JSON_LD_NAME, url, publisher: { "@id": `${url}#organization` } },
      { "@type": "Organization", "@id": `${url}#organization`, name: SITE_JSON_LD_NAME, url, ...(logo ? { logo } : {}) },
    ],
  };
}
