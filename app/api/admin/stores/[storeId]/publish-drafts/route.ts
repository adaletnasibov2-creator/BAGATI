/** ADMIN-PRODUCTS-1: "Hazır qaralamaları yayımla" on /admin/stores/<id> (logic in lib/admin-store-publish-drafts.ts). */
import { NextRequest } from "next/server";
import { requireStaff } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS } from "@/lib/admin-store-product-publishing";
import { ADMIN_STORE_PUBLISH_DRAFTS_RATE_LIMIT, handlePublishStoreDrafts } from "@/lib/admin-store-publish-drafts";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handlePublishStoreDrafts(storeId, {
    requireAdmin: () => requireStaff("products", "change"),
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-store-publish-drafts", adminId, request.headers, ADMIN_STORE_PUBLISH_DRAFTS_RATE_LIMIT),
    transaction: (fn) => prisma.$transaction((tx) => fn(tx), { timeout: DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS }),
    onPublished: invalidatePublicCategoryCache,
  });
}
