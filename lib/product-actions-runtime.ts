/**
 * PRODUCT-LIFECYCLE-1: the real dependencies of the product actions (Prisma transaction, after-commit photo cleanup on
 * the configured storage). Kept apart from lib/product-removal.ts so that file stays testable without a database.
 */
import { consumeAuthProcessRateLimit } from "@/lib/auth-rate-limit";
import { PRODUCT_ACTIONS_RATE_LIMIT } from "@/lib/product-actions-http";
import { prisma } from "@/lib/prisma";
import { trustedCloudflareClientIp } from "@/lib/trusted-proxy";
import { cleanupUnusedProductImages, type ImageCandidate, type ProductActionDeps } from "@/lib/product-removal";
import {
  activeStoreAssetDriver,
  getOwnedStoreAssetKey,
  getStoreAssetDriverForUrl,
  getStoreAssetStorage,
} from "@/lib/storage/store-assets";

/** Seller flood cap: per seller account and, when the client IP is trusted, per IP (the admin-request-limit pattern). */
export function allowSellerProductActions(userId: string, headers: Headers, consume: (key: string, limit: number, windowMs: number) => boolean = consumeAuthProcessRateLimit): boolean {
  const { limit, windowMs } = PRODUCT_ACTIONS_RATE_LIMIT;
  if (!consume(`seller-product-actions:user:${userId}`, limit, windowMs)) return false;
  const ip = trustedCloudflareClientIp(headers);
  return !ip || consume(`seller-product-actions:ip:${ip}`, limit, windowMs);
}

/** Bulk deletes cascade through variants, stock and stock history: more room than Prisma's 5 s default. */
export const PRODUCT_ACTION_TRANSACTION_TIMEOUT_MS = 30_000;

/** True when any product, variant, store logo / cover, category, home banner or site logo still uses the URL. */
export async function isProductImageReferenced(url: string): Promise<boolean> {
  const [product, variant, store, category, banner, site] = await Promise.all([
    prisma.product.findFirst({ where: { images: { has: url } }, select: { id: true } }),
    prisma.productVariant.findFirst({ where: { images: { has: url } }, select: { id: true } }),
    prisma.store.findFirst({ where: { OR: [{ logoUrl: url }, { bannerUrl: url }] }, select: { id: true } }),
    prisma.category.findFirst({ where: { imageUrl: url }, select: { id: true } }),
    prisma.homeBanner.findFirst({ where: { imageUrl: url }, select: { id: true } }),
    prisma.siteSettings.findFirst({ where: { logoUrl: url }, select: { id: true } }),
  ]);
  return Boolean(product || variant || store || category || banner || site);
}

export async function cleanupDeletedProductImages(candidates: readonly ImageCandidate[]): Promise<void> {
  await cleanupUnusedProductImages(candidates, {
    keyFor: getOwnedStoreAssetKey,
    onActiveDriver: (storeId, url) => getStoreAssetDriverForUrl(storeId, url) === activeStoreAssetDriver(),
    isReferenced: (_storeId, url) => isProductImageReferenced(url),
    deleteFile: (storeId, key) => getStoreAssetStorage().delete(storeId, key),
    log: (event, detail) => console.error(event, detail),
  });
}

export const productActionRuntime: ProductActionDeps = {
  transaction: (fn) => prisma.$transaction((tx) => fn(tx), { timeout: PRODUCT_ACTION_TRANSACTION_TIMEOUT_MS, maxWait: 10_000 }),
  cleanupImages: cleanupDeletedProductImages,
};
