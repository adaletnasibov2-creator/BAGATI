/** PRODUCT-LIFECYCLE-1: the seller archives, activates or deletes 1-50 of their OWN store's products (lib/product-removal.ts). */
import { NextRequest, NextResponse } from "next/server";
import { requireStoreAccess } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { handleProductActions } from "@/lib/product-actions-http";
import { allowSellerProductActions, productActionRuntime } from "@/lib/product-actions-runtime";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";
import { hasVendorProductStoreAccess } from "@/lib/vendor-product-patch";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handleProductActions({
    ...productActionRuntime,
    actor: async () => {
      const access = await requireStoreAccess(storeId);
      return hasVendorProductStoreAccess(access) ? { actor: { kind: "SELLER", userId: access.user.id }, storeId: access.storeId } : null;
    },
    csrf: () => csrfRejection(request),
    readBody: async () => {
      try { return { body: await readJsonCapped(request, JSON_BODY_LIMITS.medium) }; }
      catch (error) { return { response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Məhsul məlumatlarını yoxlayın" }, { status: 400 }) }; }
    },
    allow: (userId) => allowSellerProductActions(userId, request.headers),
    onChanged: invalidatePublicCategoryCache,
  });
}
