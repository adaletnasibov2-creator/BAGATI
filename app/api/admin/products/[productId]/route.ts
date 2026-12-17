/** SELLER-VARIANTS-3: admin product edit; the logic lives in lib/admin-product-update.ts (seller edit logic, admin actor). */
import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { csrfRejection } from "@/lib/csrf";
import { requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isOwnedStoreAssetUrl } from "@/lib/storage/store-assets";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";
import { handleAdminProductUpdate } from "@/lib/admin-product-update";
import { categoriesWithOtherLast } from "@/lib/category-order";

export const dynamic = "force-dynamic";

/**
 * PRODUCT-ENTRY-P3: what the shared product editor (components/vendor-product-editor.tsx, admin mode) and the admin
 * "Surətini yarat" prefill read: the same shape as the seller GET (/api/vendor/[storeId]/products/[productId]), any
 * store, admin only.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ productId: string }> }) {
  const admin = await requireStaff("products", "look");
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403, headers: NO_STORE });
  const { productId } = await params;
  const product = await prisma.product.findUnique({ where: { id: productId }, include: { category: true, brand: true, variants: { include: { inventory: true, _count: { select: { orderItems: true } } } }, inventory: true, _count: { select: { orderItems: true } } } });
  if (!product) return NextResponse.json({ error: "Məhsul tapılmadı" }, { status: 404, headers: NO_STORE });
  const [categories, brands] = await Promise.all([
    // Active categories, plus the product's own (even if inactive now) so the picker can show it (as the seller GET).
    prisma.category.findMany({ where: { OR: [{ isActive: true }, ...(product.categoryId ? [{ id: product.categoryId }, { children: { some: { id: product.categoryId } } }] : [])] }, select: { id: true, name: true, slug: true, parentId: true, sortOrder: true, iconKey: true, imageUrl: true, isActive: true, requiresSize: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.brand.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return NextResponse.json({ product, categories: categoriesWithOtherLast(categories), brands }, { headers: NO_STORE });
}
const NO_STORE = { "Cache-Control": "no-store" };

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  return handleAdminProductUpdate(productId, {
    requireAdmin: () => requireStaff("products", "change"),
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
