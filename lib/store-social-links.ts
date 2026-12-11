/**
 * STORE-FRONT-1 commit 7: the store's optional social links and the map-link allow-list. Pure functions, used on save
 * (seller panel API, admin store API, store creation) and on display (public store page, product page).
 *
 * Social links: "@name" or a full link (the scheme may be left out; "http://" becomes "https://"). Saved as an https
 * link on the platform's own host, without user name, password or port, at most 300 characters. Website: any public
 * https host. An empty value clears the link. Anything else: V12 "Bu link {platforma} ünvanı deyil."
 *
 * Map links: https only, no credentials or port, and one of Google Maps (google.<tld>/maps, maps.google.<tld>, the short
 * links maps.app.goo.gl, goo.gl/maps and g.page), Yandex Maps (yandex.<tld>/maps), Apple Maps (maps.apple.com,
 * maps.apple) or OpenStreetMap (openstreetmap.org, osm.org). Anything else: V13.
 */
import { STOREFRONT_TEXT } from "@/lib/storefront-text";

export const STORE_SOCIAL_PLATFORMS = ["instagram", "facebook", "tiktok", "website"] as const;
export type StoreSocialPlatform = (typeof STORE_SOCIAL_PLATFORMS)[number];
export const STORE_SOCIAL_FIELDS: Record<StoreSocialPlatform, "instagramUrl" | "facebookUrl" | "tiktokUrl" | "websiteUrl"> = {
  instagram: "instagramUrl", facebook: "facebookUrl", tiktok: "tiktokUrl", website: "websiteUrl",
};
export const STORE_SOCIAL_URL_MAX = 300;
/** Raw input longer than this is refused before parsing (a pasted link with tracking parameters still fits). */
const RAW_INPUT_MAX = 1000;

const SOCIAL_HOSTS: Record<Exclude<StoreSocialPlatform, "website">, readonly string[]> = {
  instagram: ["instagram.com", "www.instagram.com"],
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com", "fb.com"],
  tiktok: ["tiktok.com", "www.tiktok.com", "vm.tiktok.com"],
};

/** "@name" -> the platform's profile link (the website has no handle form). */
const HANDLE = /^@([A-Za-z0-9._]{1,60})$/;
const HANDLE_URL: Record<Exclude<StoreSocialPlatform, "website">, (name: string) => string> = {
  instagram: (name) => `https://www.instagram.com/${name}`,
  facebook: (name) => `https://www.facebook.com/${name}`,
  tiktok: (name) => `https://www.tiktok.com/@${name}`,
};

export type StoreLinkResult = { ok: true; value: string | null } | { ok: false; error: string };

/** A parsed https URL with a normal public host, or null. Adds https:// when the scheme is missing; http -> https. */
function parseHttpsUrl(raw: string): URL | null {
  const text = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // A dotted name with a letter TLD: no IP addresses, no "localhost", no internal one-word hosts.
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  url.hostname = host;
  return url;
}

export function normalizeStoreSocialUrl(platform: StoreSocialPlatform, input: unknown): StoreLinkResult {
  const label = STOREFRONT_TEXT.social[platform];
  const wrong = { ok: false as const, error: STOREFRONT_TEXT.socialWrongHost(label) };
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input !== "string") return wrong;
  const raw = input.trim();
  if (!raw) return { ok: true, value: null };
  if (raw.length > RAW_INPUT_MAX || /\s/.test(raw)) return wrong;
  let url: URL | null;
  if (platform !== "website" && HANDLE.test(raw)) url = new URL(HANDLE_URL[platform](raw.slice(1)));
  else url = parseHttpsUrl(raw);
  if (!url) return wrong;
  if (platform !== "website") {
    if (!SOCIAL_HOSTS[platform].includes(url.hostname)) return wrong;
    if (url.pathname === "/" || url.pathname === "") return wrong;
  }
  url.hash = "";
  const value = url.toString();
  return value.length <= STORE_SOCIAL_URL_MAX ? { ok: true, value } : wrong;
}

/** A stored value as the public page may link it (the same rules again, so an old or hand-edited row cannot slip). */
export function publicStoreSocialUrl(platform: StoreSocialPlatform, stored: string | null | undefined): string | null {
  const result = normalizeStoreSocialUrl(platform, stored);
  return result.ok ? result.value : null;
}

/** The four public links of a store, each null when empty or not allowed. */
export function publicStoreSocialLinks(store: { instagramUrl?: string | null; facebookUrl?: string | null; tiktokUrl?: string | null; websiteUrl?: string | null }) {
  return {
    instagram: publicStoreSocialUrl("instagram", store.instagramUrl),
    facebook: publicStoreSocialUrl("facebook", store.facebookUrl),
    tiktok: publicStoreSocialUrl("tiktok", store.tiktokUrl),
    website: publicStoreSocialUrl("website", store.websiteUrl),
  };
}

const GOOGLE_TLD = String.raw`(?:com|az|ru|com\.tr|de|co\.uk|fr|it|es|ge|kz|ua)`;
const MAP_RULES: { host: RegExp; path?: RegExp }[] = [
  { host: new RegExp(`^(?:www\\.)?google\\.${GOOGLE_TLD}$`), path: /^\/maps(?:\/|$)/ },
  { host: new RegExp(`^maps\\.google\\.${GOOGLE_TLD}$`) },
  { host: /^maps\.app\.goo\.gl$/ },
  { host: /^goo\.gl$/, path: /^\/maps(?:\/|$)/ },
  { host: /^g\.page$/ },
  { host: /^(?:www\.)?yandex\.(?:az|ru|com|com\.tr|kz|by|uz)$/, path: /^\/maps(?:\/|$)/ },
  { host: /^maps\.apple\.com$/ },
  { host: /^maps\.apple$/ },
  { host: /^(?:www\.)?openstreetmap\.org$/ },
  { host: /^(?:www\.)?osm\.org$/ },
];

/** True for an https link of an allowed map service (see the file comment). Scheme must be written: https:// only. */
export function isAllowedMapUrl(value: string | null | undefined): boolean {
  if (typeof value !== "string" || value.length > RAW_INPUT_MAX) return false;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return MAP_RULES.some((rule) => rule.host.test(host) && (!rule.path || rule.path.test(url.pathname)));
}

/** Save-time check of a map link: empty clears it; an allowed link is kept as typed (trimmed); else V13. */
export function normalizeStoreMapUrl(input: unknown): StoreLinkResult {
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input !== "string") return { ok: false, error: STOREFRONT_TEXT.mapWrongHost };
  const raw = input.trim();
  if (!raw) return { ok: true, value: null };
  return isAllowedMapUrl(raw) ? { ok: true, value: raw } : { ok: false, error: STOREFRONT_TEXT.mapWrongHost };
}
