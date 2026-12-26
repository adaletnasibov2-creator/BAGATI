/**
 * When the public header folds to one row (DESIGN-POLISH-2B). Plain numbers in, plain numbers out, so it can be unit-tested.
 * Scrolling down folds it, scrolling up opens it, and only after 24 px in ONE direction: a page resting anywhere, or a finger that
 * trembles, never changes it. The fold itself is drawn in app/globals.css and never changes the header's place in the page.
 */
export const HEADER_FOLD_STEP = 24;
/** The height of the smallest folded header (phones). While the page starts lower than this, folding would show an empty strip. */
export const HEADER_BAR = 56;

/** `turn`: the furthest point reached in the present direction (lowest while folded, highest while open). */
export type HeaderFold = { folded: boolean; turn: number };

export function nextHeaderFold(now: HeaderFold, { y, contentTop, held }: {
  /** Scroll position, inside the page (no rubber band). */
  y: number;
  /** Where the page below the header starts, from the top of the screen. */
  contentTop: number;
  /** A menu of the header is open, or the search field or a keyboard focus is in it. */
  held: boolean;
}): HeaderFold {
  if (held || contentTop > HEADER_BAR) return { folded: false, turn: y };
  const turn = now.folded ? Math.max(now.turn, y) : Math.min(now.turn, y);
  return Math.abs(y - turn) >= HEADER_FOLD_STEP ? { folded: !now.folded, turn: y } : { folded: now.folded, turn };
}
