/**
 * IMPORT-PHOTOS-2: many photos at once, matched to the store's products by the code in the file name. The pure rules, used
 * by the page (components/vendor-photo-batch.tsx) and the three routes under /api/vendor/{storeId}/photos.
 *
 *  - "KOD.jpg", "KOD__2.jpg", "KOD_2.jpg", "KOD-2.jpg", "KOD (2).jpg": letter case and outer spaces do not matter. A code
 *    that really ends like that ("K-2") wins over "photo 2 of K". Only the last part of a path is ever looked at, and a
 *    file name is never used for a storage key.
 *  - The file type is decided by the first bytes, never by the name.
 *  - planPhotos decides what would be added to which product; nothing is uploaded before the seller confirms it.
 */
import { PHOTO_LIMIT } from "@/lib/photo-upload";
import { normalizeSku } from "@/lib/sku-normalization";
import type { PhotoReason } from "@/lib/photo-batch-text";

export const PHOTO_BATCH_MAX_FILES = 300;
/** A chosen photo before it is made smaller. */
export const PHOTO_BATCH_MAX_FILE_BYTES = 30 * 1024 * 1024;
export const PHOTO_BATCH_MAX_ZIP_BYTES = 500 * 1024 * 1024;
/** What one request may carry: the size the seller's product page uploads today. */
export const PHOTO_BATCH_MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const PHOTO_BATCH_MAX_SIDE = 2400;
export const PHOTO_BATCH_PER_HOUR = 1200;
/** Products whose photos are saved in one request. */
export const PHOTO_BATCH_ATTACH_PRODUCTS = 20;
export const PHOTO_BATCH_MAX_CODES = PHOTO_BATCH_MAX_FILES * 2;

export type PhotoNameGuess = { code: string; order: number };
const NUMBERED = [/^(.+?)\s*__\s*(\d{1,3})$/, /^(.+?)\s*\((\d{1,3})\)$/, /^(.+?)\s*[_-]\s*(\d{1,3})$/];

/** The codes a file name can mean, the most exact first; [] = no usable name. */
export function photoNameGuesses(fileName: string): PhotoNameGuess[] {
  const name = (fileName.split(/[/\\]/).pop() ?? "").replace(/\.[^.\s]{1,5}$/, "");
  const whole = normalizeSku(name);
  if (!whole || whole.length > 80) return [];
  const guesses = [{ code: whole, order: 1 }];
  for (const pattern of NUMBERED) {
    const match = pattern.exec(whole), code = match && normalizeSku(match[1]);
    if (code && Number(match[2]) > 0) { guesses.push({ code, order: Number(match[2]) }); break; }
  }
  return guesses;
}

export type PhotoType = "image/jpeg" | "image/png" | "image/webp";
/** The real type from the first 16 bytes; "heic" and null are refused (R6, R7). */
export function photoTypeOf(bytes: Uint8Array): PhotoType | "heic" | null {
  const starts = (...expected: number[]) => expected.every((byte, index) => bytes[index] === byte);
  const text = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  return text(4, 8) === "ftyp" && /^(?:hei|hev|mif1|msf1)/.test(text(8, 12)) ? "heic" : null;
}

export type MatchedProduct = { id: string; name: string; photos: number; archived: boolean };
/** The server's answer: code -> product id, or "AMBIGUOUS"; a missing code is not in this store. */
export type PhotoMatches = { codes: Record<string, string>; products: MatchedProduct[]; withoutPhoto: { total: number; items: { id: string; name: string }[] } };
export type PhotoMode = "add" | "replace";

/** `twin`: the key of an earlier file with exactly the same picture. */
export type CheckedPhoto = { key: number; name: string; reason: PhotoReason | null; twin?: number };
export type PlannedPhoto = CheckedPhoto & { productId: string | null; order: number };
export type PhotoPlan = {
  photos: PlannedPhoto[];
  /** Products in the order of their first photo, each with the keys of its new photos in their order. */
  products: { product: MatchedProduct; keys: number[] }[];
};

export function planPhotos(files: readonly CheckedPhoto[], matches: PhotoMatches, mode: PhotoMode): PhotoPlan {
  const byId = new Map(matches.products.map((product) => [product.id, product]));
  const photos = files.map((file): PlannedPhoto => {
    if (file.reason) return { ...file, productId: null, order: 0 };
    const guess = photoNameGuesses(file.name).find(({ code }) => Object.hasOwn(matches.codes, code));
    const found = guess ? matches.codes[guess.code] : undefined;
    const product = found ? byId.get(found) : undefined;
    const reason: PhotoReason | null = found === "AMBIGUOUS" ? "AMBIGUOUS" : !product ? "NOT_FOUND" : product.archived ? "ARCHIVED" : null;
    return { ...file, reason, productId: product?.id ?? null, order: guess?.order ?? 0 };
  });
  const groups = new Map<string, PlannedPhoto[]>();
  for (const photo of photos) {
    if (photo.reason || !photo.productId) continue;
    const group = groups.get(photo.productId);
    if (group) group.push(photo); else groups.set(photo.productId, [photo]);
  }
  const products = [...groups].flatMap(([id, group]) => {
    const product = byId.get(id)!;
    // One picture may belong to two products (two similar goods), but the same product gets it once.
    const pictures = new Set<number>();
    const sorted = [...group].sort((left, right) => left.order - right.order || left.key - right.key).filter((photo) => {
      const picture = photo.twin ?? photo.key, again = pictures.has(picture);
      pictures.add(picture);
      if (again) photo.reason = "DUPLICATE";
      return !again;
    });
    const room = Math.max(0, PHOTO_LIMIT - (mode === "replace" ? 0 : product.photos));
    for (const photo of sorted.slice(room)) photo.reason = "TOO_MANY";
    const keys = sorted.slice(0, room).map((photo) => photo.key);
    return keys.length ? [{ product, keys }] : [];
  });
  return { photos, products };
}
