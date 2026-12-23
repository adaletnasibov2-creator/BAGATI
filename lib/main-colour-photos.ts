/**
 * SMALL-FIXES-2 (B, owner decision 2026-12-23): photos are asked ONCE. "Şəkillər" (the product's own photos) are the
 * photos of the main colour, so the main colour's card shows no photo line of its own and its options get the same
 * photos on save. Only where that is safe: when the main colour's saved photos are empty or exactly the product's
 * photos. A product whose main colour has other photos keeps its line, as before. Other colours always keep theirs.
 * Pure, unit-tested in scripts/small-fixes-2-b.test.ts.
 */
export function samePhotoList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((url, index) => url === right[index]);
}

/** The main colour follows "Şəkillər" (its photo line is hidden) when its own photos are empty or the same list. */
export function mainColourFollowsProductPhotos(mainColourPhotos: readonly string[] | undefined, productPhotos: readonly string[] | undefined): boolean {
  if (!productPhotos) return false;
  const own = mainColourPhotos ?? [];
  return own.length === 0 || samePhotoList(own, productPhotos);
}
