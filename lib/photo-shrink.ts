/**
 * PHOTOS-VIEW-1 stage B, commit 4 (D5): a big phone photo is made smaller in the browser before it is uploaded, so it goes up
 * faster and is not refused for its size. Safe by default: whenever something is not certain, the chosen file itself is sent
 * and the upload route decides as before.
 */
export type PhotoSize = { width: number; height: number };
export type PreparedPhoto = {
  file: File;
  /** The longest side of the chosen photo in pixels; null = the browser cannot read it. */
  longest: number | null;
};

/** The longest side after shrinking; a photo that is not longer stays exactly as it is. */
export const LONGEST_SIDE = 2400;
/** Below this (longest side) the photo gets the note P11. */
export const SMALL_SIDE = 800;
const QUALITY = 0.9;
/** The upload routes refuse more (5 MB; 40 megapixels: STORE_IMAGE_MAX_PIXELS in lib/storage/store-assets.ts). */
const ROUTE_LIMIT_BYTES = 5 * 1024 * 1024, ROUTE_LIMIT_PIXELS = 40_000_000;

/** The new size in the same shape, or null: nothing to do. Never bigger than the photo. */
export function shrunkSize({ width, height }: PhotoSize): PhotoSize | null {
  const longest = Math.max(width, height);
  if (!(longest > LONGEST_SIDE) || !(Math.min(width, height) > 0)) return null;
  const ratio = LONGEST_SIDE / longest;
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

/**
 * The smaller picture is used only when it has the same type (a browser that cannot write WebP gives a PNG) and is really
 * smaller in bytes, or when the chosen file would be refused anyway.
 */
export function takesShrunk(chosen: { type: string; size: number }, shrunk: { type: string; size: number } | null, pixels = 0): boolean {
  return Boolean(shrunk && shrunk.size > 0 && shrunk.type === chosen.type && (shrunk.size < chosen.size || chosen.size > ROUTE_LIMIT_BYTES || pixels > ROUTE_LIMIT_PIXELS));
}

export const isSmallPhoto = (longest: number | null) => longest !== null && longest < SMALL_SIDE;

function loadPicture(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("UNREADABLE"));
    image.src = url;
  });
}

/**
 * Reads the size and shrinks when needed. A phone stores a turned photo lying down with a note "turn it" (EXIF). Browsers of
 * the last years turn it themselves when they show or draw it, so the drawn picture stands upright and needs no note; an
 * older browser (no `image-orientation: from-image`) would lose the note, so there the file is not touched. A transparent
 * PNG stays a PNG and stays transparent.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const url = URL.createObjectURL(file);
  let longest: number | null = null;
  try {
    const image = await loadPicture(url);
    const natural = { width: image.naturalWidth, height: image.naturalHeight };
    longest = Math.max(natural.width, natural.height);
    const size = shrunkSize(natural);
    if (!size || !CSS.supports("image-orientation", "from-image")) return { file, longest };
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return { file, longest };
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, file.type, QUALITY));
    canvas.width = canvas.height = 0; // Gives the memory back at once (phones).
    return takesShrunk(file, blob, natural.width * natural.height) ? { file: new File([blob!], file.name, { type: file.type, lastModified: file.lastModified }), longest } : { file, longest };
  } catch {
    return { file, longest };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The same picture chosen twice: the same size and the same bytes (the name does not matter). */
export async function isSameFile(one: File, other: File): Promise<boolean> {
  if (one === other) return true;
  if (one.size !== other.size || one.type !== other.type) return false;
  try {
    const [a, b] = (await Promise.all([one.arrayBuffer(), other.arrayBuffer()])).map((buffer) => new Uint8Array(buffer));
    return a.every((value, index) => value === b[index]);
  } catch {
    return false;
  }
}
