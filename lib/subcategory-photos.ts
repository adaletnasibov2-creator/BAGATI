/**
 * SUBCATEGORY-ICONS-1, option C (owner decision 2026-12-24): one realistic picture per seeded subcategory, in the same
 * style as the main-category photos. The files are AI-made for BAGATI (Higgsfield, owner-approved credits), 320 x 320
 * WebP in public/images/subcategories/<slug>.webp, served from the cached /images/ path like the main photos.
 *
 * Matched by slug, so nothing is written to the database. What a subcategory shows, in this order:
 *   1. the admin's uploaded photo (Category.imageUrl), 2. the shipped picture below, 3. its colour icon
 *   (lib/category-colour-icons.ts), 4. the line icon of its own key or of its parent, as before.
 * scripts/subcategory-icons-1.test.ts checks that every listed file exists and every slug is a seeded subcategory.
 *
 * Pure and browser-safe.
 */

/** Bump when a picture file is replaced, so browsers holding the old one (cached for a day) fetch the new one. */
export const SUBCATEGORY_PHOTO_VERSION = 1;

/** Slugs with a shipped picture, by family (the order the owner reviews them). */
export const SUBCATEGORY_PHOTO_FAMILIES = {
  Aksesuarlar: ["cantalar", "pul-kiseleri-ve-kemerler", "saatlar", "gozlukler", "zergerlik-ve-bijuteriya", "papaq-ve-serf"],
} as const satisfies Record<string, readonly string[]>;

export const SUBCATEGORY_PHOTO_SLUGS: readonly string[] = Object.values(SUBCATEGORY_PHOTO_FAMILIES).flat();

/** The shipped picture of a subcategory slug, or null. */
export function subcategoryPhotoSrc(slug: string | null | undefined): string | null {
  return typeof slug === "string" && SUBCATEGORY_PHOTO_SLUGS.includes(slug) ? `/images/subcategories/${slug}.webp?v=${SUBCATEGORY_PHOTO_VERSION}` : null;
}
