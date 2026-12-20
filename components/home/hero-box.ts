/**
 * The home banner's box (DESIGN-PRO-1-FIX-1). Banners are 2000 x 500 (4:1) and the whole photo is shown at every width. The size
 * comes from CSS alone, so nothing moves while photos load. In its own plain file because both the client carousel and the
 * server-rendered loading skeleton use it.
 * - Phones: a full-width 4:1 strip plus the text row; 168 px up to about 395 px, so two whole product cards still fit the first
 *   screen of a 375 x 812 phone.
 * - 640-1023 px: the strip plus 176 px for the text.
 * - From 1024 px: exactly 4:1, the same two parts on every slide (DESIGN-PRO-1-FIX-2): the text on the left 40%, the photo
 *   panel (HERO_PANEL) on the right 60%, which is 2.4:1. A 1920 x 800 photo fills the panel exactly.
 */
export const HERO_BOX = "relative isolate h-[max(168px,calc((100vw-28px)/4+76px))] overflow-hidden rounded-feature bg-brand-50 outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 sm:h-[calc((100vw-56px)/4+176px)] lg:aspect-[4/1] lg:h-auto";

/** The photo panel from 1024 px; added to an absolutely placed element. */
export const HERO_PANEL = "lg:left-[40%] lg:aspect-auto lg:h-full lg:w-[60%]";
