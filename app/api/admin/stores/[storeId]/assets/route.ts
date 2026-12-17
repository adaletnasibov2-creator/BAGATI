/** ADMIN-PRODUCTS-2: admin store images; validation, rate limit and audit rows live in lib/admin-store-assets.ts. */
import { NextRequest } from "next/server";
import { csrfRejection } from "@/lib/csrf";
import { requireRole, requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activeStoreAssetDriver, getStoreAssetStorage, withStorageSlot } from "@/lib/storage/store-assets";
import { isStorefrontAssetReferenced } from "@/lib/storefront-branding-compat";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import {
  ADMIN_STORE_ASSETS_RATE_LIMIT,
  handleAdminStoreAssetDelete,
  handleAdminStoreAssetUpload,
  type AdminStoreAssetDeps,
} from "@/lib/admin-store-assets";

export const runtime = "nodejs";

function deps(request: NextRequest, requireAdmin: AdminStoreAssetDeps["requireAdmin"]): AdminStoreAssetDeps {
  return {
    requireAdmin,
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-store-assets", adminId, request.headers, ADMIN_STORE_ASSETS_RATE_LIMIT),
    storeExists: async (storeId) => Boolean(await prisma.store.findUnique({ where: { id: storeId }, select: { id: true } })),
    storage: getStoreAssetStorage,
    activeDriver: activeStoreAssetDriver,
    isReferenced: async (storeId, url) => {
      const [storeReference, productReference, variantReference] = await Promise.all([
        isStorefrontAssetReferenced(storeId, url),
        prisma.product.findFirst({ where: { storeId, images: { has: url } }, select: { id: true } }),
        prisma.productVariant.findFirst({ where: { product: { storeId }, images: { has: url } }, select: { id: true } }),
      ]);
      return Boolean(storeReference || productReference || variantReference);
    },
    audited: async (data, work) => {
      await prisma.$transaction(async (tx) => {
        await tx.auditLog.create({ data });
        if (work) await work();
      });
    },
    withSlot: withStorageSlot,
  };
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  // ADMIN-STAFF-2: pictures belong to products and to the store page, so either tick is enough.
  return handleAdminStoreAssetUpload(request, storeId, deps(request, async () => await requireStaff("products", "change") ?? await requireStaff("stores", "change")));
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handleAdminStoreAssetDelete(request, storeId, deps(request, () => requireRole("ADMIN")));
}
