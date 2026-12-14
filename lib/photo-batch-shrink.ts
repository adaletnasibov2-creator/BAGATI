/**
 * IMPORT-PHOTOS-2: a photo in the seller's browser: a small picture for the preview, and the version that is sent. A photo
 * longer than 2400 px or heavier than one request may carry is drawn smaller and encoded again instead of being refused.
 * What the browser draws stands upright and carries no EXIF (location, phone). The server checks, turns, reduces and
 * encodes every photo once more (lib/photo-batch-server.ts), so nothing depends on this file for safety.
 */
import { PHOTO_BATCH_MAX_SIDE, PHOTO_BATCH_MAX_UPLOAD_BYTES, type PhotoType } from "@/lib/photo-batch";

const THUMB_SIDE = 160;

async function withPicture<Result>(file: Blob, work: (image: HTMLImageElement) => Promise<Result>): Promise<Result> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("UNREADABLE")); image.src = url; });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("UNREADABLE");
    return await work(image);
  } finally { URL.revokeObjectURL(url); }
}

async function draw(image: HTMLImageElement, side: number, type: string, quality: number): Promise<Blob | null> {
  const ratio = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  canvas.width = canvas.height = 0; // Gives the memory back at once (phones).
  return blob;
}

/** A small picture as a blob: address; throws when the photo cannot be opened. */
export async function photoThumbnail(file: Blob): Promise<string> {
  return withPicture(file, async (image) => {
    const blob = await draw(image, THUMB_SIDE, "image/webp", 0.8);
    if (!blob) throw new Error("UNREADABLE");
    return URL.createObjectURL(blob);
  });
}

/** Sizes and formats to try, best first. A browser that cannot write WebP answers with a PNG, which is fine too. */
export function shrinkSteps(type: PhotoType): { side: number; type: string; quality: number }[] {
  const formats = type === "image/png" ? ["image/png", "image/webp"] : [type];
  return [PHOTO_BATCH_MAX_SIDE, 1800, 1200].flatMap((side) => formats.map((format) => ({ side, type: format, quality: side === PHOTO_BATCH_MAX_SIDE ? 0.9 : 0.82 })));
}

/** The photo to send: the file itself when it already fits, else the first smaller version that does. */
export async function photoToSend(file: File, type: PhotoType): Promise<Blob> {
  return withPicture(file, async (image) => {
    const fits = (size: number) => size > 0 && size <= PHOTO_BATCH_MAX_UPLOAD_BYTES;
    if (fits(file.size) && Math.max(image.naturalWidth, image.naturalHeight) <= PHOTO_BATCH_MAX_SIDE) return file;
    for (const step of shrinkSteps(type)) {
      const blob = await draw(image, step.side, step.type, step.quality);
      if (blob && fits(blob.size)) return blob;
    }
    throw new Error("UNREADABLE");
  });
}
