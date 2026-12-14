/**
 * IMPORT-PHOTOS-2: the server side of "Şəkilləri əlavə et". Every function gets the checked store id of the signed-in
 * seller (requireStoreAccess in the routes) and looks up nothing outside that store.
 *
 *  - matchPhotoCodes: codes of products and of their sizes/colours -> product; read-only.
 *  - storablePhoto: the bytes decide the type; sharp opens the picture (40 megapixels at most, no animation), turns it
 *    upright, makes it at most 2400 px and encodes it again, which drops EXIF, location and everything hidden in the file.
 *  - attachPhotos: one transaction for at most 20 products. Product rows are locked in id order; only Product.images is
 *    written. "add" puts the new photos at the end, "replace" takes the place of the set the seller saw. Sending the same
 *    request again changes nothing. Old files stay in storage; their addresses are kept in the audit row.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { findExistingProductSkuMatches } from "@/lib/catalog-import-persistence";
import { PHOTO_BATCH_MAX_SIDE, PHOTO_BATCH_MAX_UPLOAD_BYTES, type PhotoMatches, type PhotoMode } from "@/lib/photo-batch";
import { PHOTO_BATCH_AUDIT, type PhotoReason } from "@/lib/photo-batch-text";
import { PHOTO_LIMIT } from "@/lib/photo-upload";
import { normalizeSku } from "@/lib/sku-normalization";
import { storeVariantCodes } from "@/lib/stock-price-batch";
import { detectImageType, isOwnedStoreAssetUrl, STORE_IMAGE_MAX_PIXELS, type StoreImageType } from "@/lib/storage/store-assets";

const LISTED_WITHOUT_PHOTO = 500;
/** Products without any photo that are not archived (also the seller list's counter and filter). */
export const withoutPhotoWhere = (storeId: string) => ({ storeId, status: { not: "ARCHIVED" as const }, images: { isEmpty: true } });

export async function matchPhotoCodes(db: Pick<PrismaClient, "$queryRaw" | "product">, storeId: string, rawCodes: readonly string[]): Promise<PhotoMatches> {
  const codes = [...new Set(rawCodes.flatMap((code) => normalizeSku(code) ?? []))];
  const [products, variants, total, items] = await Promise.all([
    codes.length ? findExistingProductSkuMatches(db as never, storeId, codes) : [],
    storeVariantCodes(db, storeId, codes),
    db.product.count({ where: withoutPhotoWhere(storeId) }),
    db.product.findMany({ where: withoutPhotoWhere(storeId), select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: LISTED_WITHOUT_PHOTO }),
  ]);
  const found = new Map<string, Set<string>>();
  const add = (code: string, productId: string) => { const key = normalizeSku(code)!; found.set(key, (found.get(key) ?? new Set<string>()).add(productId)); };
  for (const match of products) add(match.incomingSku, match.id);
  for (const match of variants) add(match.incomingSku, match.productId);
  const ids = [...new Set([...found.values()].flatMap((set) => [...set]))];
  const rows = ids.length ? await db.product.findMany({ where: { id: { in: ids }, storeId }, select: { id: true, name: true, status: true, images: true } }) : [];
  return {
    // The same code on a product and on its own size is not ambiguous here: the photo goes to the product.
    codes: Object.fromEntries([...found].map(([code, set]) => [code, set.size > 1 ? "AMBIGUOUS" : [...set][0]])),
    products: rows.map((row) => ({ id: row.id, name: row.name, photos: row.images.length, archived: row.status === "ARCHIVED" })),
    withoutPhoto: { total, items },
  };
}

/** What is stored, or null: not a real, still jpg / png / webp picture. */
export async function storablePhoto(bytes: Uint8Array): Promise<{ bytes: Uint8Array; contentType: StoreImageType } | null> {
  const type = detectImageType(bytes);
  if (!type || bytes.length > PHOTO_BATCH_MAX_UPLOAD_BYTES) return null;
  try {
    const sharp = (await import("sharp")).default;
    const source = sharp(bytes, { failOn: "error", limitInputPixels: STORE_IMAGE_MAX_PIXELS, animated: false });
    const metadata = await source.metadata();
    if (`image/${metadata.format}` !== type || !metadata.width || !metadata.height || (metadata.pages ?? 1) > 1) return null;
    const small = source.rotate().resize({ width: PHOTO_BATCH_MAX_SIDE, height: PHOTO_BATCH_MAX_SIDE, fit: "inside", withoutEnlargement: true });
    let contentType: StoreImageType = type;
    let output = type === "image/jpeg" ? await small.clone().jpeg({ quality: 88, mozjpeg: true }).toBuffer()
      : type === "image/webp" ? await small.clone().webp({ quality: 88 }).toBuffer()
        : await small.clone().png({ compressionLevel: 8, adaptiveFiltering: true }).toBuffer();
    // A photo saved as PNG is many times heavier than it needs to be; WebP keeps a transparent background.
    if (type === "image/png" && output.length > 1024 * 1024) {
      contentType = "image/webp";
      output = await small.clone().webp({ quality: 88 }).toBuffer();
    }
    if (!output.length || output.length > PHOTO_BATCH_MAX_UPLOAD_BYTES || detectImageType(output) !== contentType) return null;
    return { bytes: new Uint8Array(output), contentType };
  } catch {
    return null;
  }
}

export type AttachProduct = { id: string; urls: string[]; /** How many photos the product had in the preview. */ seen: number };
export type AttachResult = { id: string; added: number; reason: PhotoReason | null };

const sameList = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((url, index) => url === right[index]);

/** The new photo list of one product, or the reason why it is left alone. */
export function nextPhotoList(current: readonly string[], input: Omit<AttachProduct, "id">, mode: PhotoMode): string[] | PhotoReason {
  if (mode === "replace") {
    if (sameList(current, input.urls)) return [...current];
    return current.length === input.seen ? [...input.urls] : "CHANGED";
  }
  const next = [...current, ...input.urls.filter((url) => !current.includes(url))];
  return next.length > PHOTO_LIMIT ? "TOO_MANY" : next;
}

export async function attachPhotos(db: Pick<PrismaClient, "$transaction">, input: { storeId: string; actorUserId: string; batch: string; mode: PhotoMode; products: readonly AttachProduct[] }): Promise<AttachResult[]> {
  const { storeId, mode } = input;
  if (new Set(input.products.map((product) => product.id)).size !== input.products.length) throw new Error("INVALID");
  // Only files that were uploaded for this very store (the rule of the product form).
  if (input.products.some((product) => new Set(product.urls).size !== product.urls.length || product.urls.some((url) => !isOwnedStoreAssetUrl(storeId, url)))) throw new Error("INVALID");
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'");
    const ids = input.products.map((product) => product.id);
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Product" WHERE "id" IN (${Prisma.join(ids)}) AND "storeId" = ${storeId} ORDER BY "id" FOR UPDATE`);
    const rows = new Map((await tx.product.findMany({ where: { id: { in: ids }, storeId }, select: { id: true, status: true, images: true } })).map((row) => [row.id, row]));
    const results: AttachResult[] = [], replaced: Record<string, string[]> = {};
    let changed = false;
    for (const product of input.products) {
      const row = rows.get(product.id);
      const next = !row ? "CHANGED" : row.status === "ARCHIVED" ? "ARCHIVED" : nextPhotoList(row.images, product, mode);
      if (!row || typeof next === "string") { results.push({ id: product.id, added: 0, reason: typeof next === "string" ? next : "CHANGED" }); continue; }
      if (!sameList(row.images, next)) {
        await tx.product.update({ where: { id: row.id }, data: { images: next } });
        changed = true;
        if (mode === "replace" && row.images.length) replaced[row.id] = row.images;
      }
      results.push({ id: product.id, added: product.urls.length, reason: null });
    }
    const done = results.filter((result) => !result.reason);
    if (changed) await tx.auditLog.create({ data: {
      actorId: input.actorUserId, action: PHOTO_BATCH_AUDIT, entityType: "Store", entityId: storeId,
      metadata: { storeId, batch: input.batch, mode, photos: done.reduce((sum, result) => sum + result.added, 0), products: done.map((result) => result.id), ...(Object.keys(replaced).length ? { replaced } : {}) },
    } });
    return results;
  }, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 20_000 });
}
