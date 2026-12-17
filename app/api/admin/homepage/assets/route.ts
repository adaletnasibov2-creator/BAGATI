/** ADMIN-ACTIONS-FIX-1 (F9): homepage / logo / category images; validation, rate limit and audit live in lib/admin-homepage-assets.ts. */
import { NextRequest } from "next/server";
import { csrfRejection } from "@/lib/csrf";
import { requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { getStoreAssetStorage, withStorageSlot } from "@/lib/storage/store-assets";
import { HOMEPAGE_ASSET_NAMESPACE } from "@/lib/site-content";
import { ADMIN_HOMEPAGE_ASSETS_RATE_LIMIT, handleAdminHomepageAssetUpload } from "@/lib/admin-homepage-assets";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  return handleAdminHomepageAssetUpload(request, {
    requireAdmin: () => requireStaff("homepage", "change"),
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-homepage-assets", adminId, request.headers, ADMIN_HOMEPAGE_ASSETS_RATE_LIMIT),
    storage: getStoreAssetStorage,
    namespace: HOMEPAGE_ASSET_NAMESPACE,
    audit: async (data) => { await prisma.auditLog.create({ data }); },
    withSlot: withStorageSlot,
  });
}
