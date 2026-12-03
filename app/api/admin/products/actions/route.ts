/** PRODUCT-LIFECYCLE-1: the admin archives, activates or deletes 1-50 products of any store (lib/product-removal.ts). */
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { handleProductActions, PRODUCT_ACTIONS_RATE_LIMIT } from "@/lib/product-actions-http";
import { productActionRuntime } from "@/lib/product-actions-runtime";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return handleProductActions({
    ...productActionRuntime,
    actor: async () => {
      const admin = await requireRole("ADMIN");
      return admin ? { actor: { kind: "ADMIN", userId: admin.id } } : null;
    },
    csrf: () => csrfRejection(request),
    readBody: async () => {
      try { return { body: await readJsonCapped(request, JSON_BODY_LIMITS.medium) }; }
      catch (error) { return { response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Məhsul məlumatlarını yoxlayın" }, { status: 400 }) }; }
    },
    allow: (adminId) => allowAdminRequest("admin-product-actions", adminId, request.headers, PRODUCT_ACTIONS_RATE_LIMIT),
    onChanged: invalidatePublicCategoryCache,
  });
}
