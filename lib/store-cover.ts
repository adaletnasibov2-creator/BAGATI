/**
 * STORE-COVER-1: how a stored store cover is shown (pure, no DOM; unit-tested in scripts/store-cover-1.test.ts).
 *
 * New covers come from the crop tool as 2400 x 1000 (2.4:1) pictures and fill the frame. Covers made before this task
 * are mostly 2000 x 500 (4:1); the server keeps no original, so they cannot be cut again. Such a wide picture is shown
 * whole on a blurred copy of itself (nothing cut, no white bands) until the seller uploads a new one; the seller panel
 * and the admin card then show the T6 hint. The size is only known once the browser has the picture.
 */

/** A picture wider than this was made for the old, thinner frame (4:1); the new tool makes 2.4:1. */
export const OLD_COVER_MIN_RATIO = 2.6;
/** Narrower than this (in picture pixels) the cover looks blurry in the new frame (the tool's T4 rule). */
export const OLD_COVER_MIN_WIDTH = 1200;
/** Phones show a wide (old) cover as it looked before this task: its middle 75 % (100 / 75 = 133.333 % wide). */
export const OLD_COVER_PHONE_PART = 0.75;

export type CoverFit = "fill" | "wide";

/** "fill": cut to fill the frame (object-cover). "wide": shown at full frame width on a blurred copy. Null: unknown. */
export function coverFit(width: number, height: number): CoverFit | null {
  if (!(width > 0) || !(height > 0)) return null;
  return width / height > OLD_COVER_MIN_RATIO ? "wide" : "fill";
}

/** The seller panel and the admin card ask for a new cover (T6) when the stored one is too wide or too small. */
export function isOldCover(width: number, height: number): boolean {
  const fit = coverFit(width, height);
  return fit === "wide" || (fit !== null && width < OLD_COVER_MIN_WIDTH);
}
