/**
 * Display helpers for the public store page. Pure functions, unit-tested.
 * The store's email address is deliberately not part of anything here.
 */
import { isAllowedMapUrl } from "@/lib/store-social-links";

const key = (part: string) => part.toLocaleLowerCase("az-AZ").replace(/[\s.]+/g, " ").trim();

/**
 * Joins the street address and the city once. Repeated parts are removed case-insensitively,
 * so "Qazax" + "Qazax" becomes "Qazax" and "Nizami küç. 5, Bakı" + "Bakı" stays "Nizami küç. 5, Bakı".
 */
export function formatStoreAddress(address: string | null | undefined, cityName: string | null | undefined): string | null {
  const parts = (address ?? "").split(",").map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
  const city = (cityName ?? "").replace(/\s+/g, " ").trim();
  if (city) parts.push(city);
  const seen = new Set<string>();
  const unique = parts.filter((part) => {
    const id = key(part);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return unique.length ? unique.join(", ") : null;
}

/**
 * Only an allow-listed map link may be rendered as a public map link. STORE-FRONT-1 (owner decision): https and a known
 * map service only (lib/store-social-links isAllowedMapUrl: Google incl. maps.app.goo.gl / goo.gl/maps / g.page, Yandex,
 * Apple, OpenStreetMap), the same rule as on save; any other stored link is hidden (the store page then falls back to
 * the OpenStreetMap link built from its coordinates).
 */
export function safePublicMapUrl(value: string | null | undefined): string | null {
  if (!value || !isAllowedMapUrl(value)) return null;
  try {
    return new URL(value.trim()).toString();
  } catch {
    return null;
  }
}

export function openStreetMapUrl(latitude: number | null | undefined, longitude: number | null | undefined): string | null {
  if (typeof latitude !== "number" || typeof longitude !== "number" || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`;
}
