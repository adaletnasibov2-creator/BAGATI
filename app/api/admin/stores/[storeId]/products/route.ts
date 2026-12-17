/** ADMIN-PRODUCTS-3: the admin adds one product (always a draft) to a store; logic in lib/admin-store-product-create.ts. */
import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { requireStaff } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { ADMIN_STORE_PRODUCT_CREATE_RATE_LIMIT, handleAdminStoreProductCreate } from "@/lib/admin-store-product-create";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handleAdminStoreProductCreate(storeId, {
    requireAdmin: () => requireStaff("products", "change"),
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-store-product-create", adminId, request.headers, ADMIN_STORE_PRODUCT_CREATE_RATE_LIMIT),
    storeExists: async (id) => Boolean(await prisma.store.findUnique({ where: { id }, select: { id: true } })),
    readBody: async () => {
      try { return { body: await readJsonCapped(request, JSON_BODY_LIMITS.product) }; }
      catch (error) { return { response: bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Məhsul məlumatı yanlışdır" }, { status: 400 }) }; }
    },
    db: prisma,
  });
}
