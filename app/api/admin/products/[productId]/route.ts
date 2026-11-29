/** SELLER-VARIANTS-3: admin product edit; the logic lives in lib/admin-product-update.ts (seller edit logic, admin actor). */
import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { csrfRejection } from "@/lib/csrf";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isOwnedStoreAssetUrl } from "@/lib/storage/store-assets";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";
import { handleAdminProductUpdate } from "@/lib/admin-product-update";

export const dynamic = "force-dynamic";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  return handleAdminProductUpdate(productId, {
    requireAdmin: () => requireRole("ADMIN"),
    csrf: () => csrfRejection(request),
    readBody: async () => {
      try { return { body: await readJsonCapped(request, JSON_BODY_LIMITS.product) }; }
      catch (error) { return { response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Məhsul məlumatı yanlışdır" }, { status: 400 }) }; }
    },
    db: prisma,
    isOwnedImage: isOwnedStoreAssetUrl,
    onSaved: invalidatePublicCategoryCache,
  });
}
