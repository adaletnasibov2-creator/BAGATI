/**
 * FIRST-DAY-1: the web address (slug) suggested for a NEW store, or typed by the seller. "ə" and "ı" have no Unicode
 * decomposition, so the old code dropped them ("Gəncə" -> "g-nc"); they are mapped first. The other Azerbaijani letters
 * (ö ü ğ ş ç İ) lose their marks through NFKD, as before. Pure text: uniqueness is still checked where a store is created
 * (a taken address gets a random ending, and the database has a unique index). Stored addresses are never recomputed.
 */
export const STORE_SLUG_SUGGESTION_MAX = 60;

/** Lowercase latin letters, digits and single hyphens; "" when nothing usable is left. `max` cuts the length. */
export function storeSlug(value: string, max?: number): string {
  const slug = value
    .replace(/[əƏ]/g, "e")
    .replace(/[ıI]/g, "i")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return max === undefined ? slug : slug.slice(0, max).replace(/-$/, "");
}

/**
 * A free address for a new store: the base itself, else the base with a random ending (at most 5 looks, as before).
 * Two stores created at the same moment are still kept apart by the unique index on Store.slug.
 */
export async function freeStoreSlug(base: string, isTaken: (slug: string) => Promise<boolean>, ending: () => string = () => crypto.randomUUID().slice(0, 8)): Promise<string> {
  let slug = base;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (!await isTaken(slug)) break;
    slug = `${base}-${ending()}`;
  }
  return slug;
}
