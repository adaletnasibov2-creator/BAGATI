/** PRODUCT-LIFECYCLE-1: the admin archives, activates or deletes 1-50 products of any store (lib/product-removal.ts). */
import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { handleProductActions, PRODUCT_ACTIONS_RATE_LIMIT } from "@/lib/product-actions-http";
import { productActionRuntime } from "@/lib/product-actions-runtime";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let owner = false;
  return handleProductActions({
    ...productActionRuntime,
    actor: async () => {
      const admin = await requireStaff("products", "change");
      owner = admin?.access.level === "OWNER";
      return admin ? { actor: { kind: "ADMIN", userId: admin.id } } : null;
    },
    csrf: () => csrfRejection(request),
    readBody: async () => {
      try {
        const body = await readJsonCapped(request, JSON_BODY_LIMITS.medium);
        // ADMIN-STAFF-2: staff archive and activate; deleting is owner-only. `actor` above has always run before this.
        const action = body && typeof body === "object" && "action" in body ? body.action : undefined;
        if (!owner && action !== "archive" && action !== "activate") return { response: NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 }) };
        return { body };
      }
      catch (error) { return { response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Məhsul məlumatlarını yoxlayın" }, { status: 400 }) }; }
    },
    allow: (adminId) => allowAdminRequest("admin-product-actions", adminId, request.headers, PRODUCT_ACTIONS_RATE_LIMIT),
    onChanged: invalidatePublicCategoryCache,
  });
}
