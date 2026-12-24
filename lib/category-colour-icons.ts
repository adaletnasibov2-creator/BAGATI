/**
 * SUBCATEGORY-ICONS-1 (owner decision 2026-12-24, option A): colourful category icons drawn in code.
 *
 * The drawings are <symbol>s in ONE static file, public/images/category-icons/colour.svg, used with <use href>. The
 * file is cached by the browser (the /images/ rule in next.config), so the header menus do not carry the drawings in
 * their JavaScript. A key listed here renders in colour everywhere (header menu, mobile menu, /categories, filters,
 * product category picker, admin list, admin chooser); any other key keeps its lucide line icon as before, so the
 * set can grow family by family. scripts/subcategory-icons-1.test.ts keeps this list equal to the file's symbols.
 *
 * Pure and browser-safe: no React, no server imports.
 */

/** Bump when colour.svg changes, so browsers holding the old file (cached for a day) fetch the new one. */
export const COLOUR_ICON_SPRITE_VERSION = 1;
export const COLOUR_ICON_SPRITE = `/images/category-icons/colour.svg?v=${COLOUR_ICON_SPRITE_VERSION}`;

/** Keys drawn in colour.svg, by family (the order the owner reviews them). */
export const COLOUR_ICON_FAMILIES = {
  Aksesuarlar: ["Handbag", "Wallet", "Watch", "Glasses", "Gem", "Hat"],
} as const satisfies Record<string, readonly string[]>;

export const COLOUR_ICON_KEYS: readonly string[] = Object.values(COLOUR_ICON_FAMILIES).flat();

export function hasColourIcon(key: string | null | undefined): key is string {
  return typeof key === "string" && COLOUR_ICON_KEYS.includes(key);
}

/** The <use href> of a drawn key. */
export function colourIconHref(key: string): string {
  return `${COLOUR_ICON_SPRITE}#${key}`;
}

/**
 * The icon a seeded subcategory shows while the admin has not chosen one (its own iconKey is empty). Matched by slug
 * (lib/category-seed.ts), so nothing is written to the database; an admin choice always wins, and a subcategory that
 * is not listed falls back to its parent's icon as before.
 */
export const SUBCATEGORY_DEFAULT_ICONS: Readonly<Record<string, string>> = {
  // Aksesuarlar
  cantalar: "Handbag",
  "pul-kiseleri-ve-kemerler": "Wallet",
  saatlar: "Watch",
  gozlukler: "Glasses",
  "zergerlik-ve-bijuteriya": "Gem",
  "papaq-ve-serf": "Hat",
};
