import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { productCategoryChoiceError, readCategoryParentId } from "@/lib/product-category-choice";
import { requireStoreAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isOwnedStoreAssetUrl } from "@/lib/storage/store-assets";
import { EntitlementError, entitlementErrorResponse, isAwaitingApproval } from "@/lib/subscription-entitlements";
import { categoriesWithOtherLast } from "@/lib/category-order";
import { vendorProductPatchSchema, VendorProductPatchError, hasVendorProductStoreAccess, runVendorProductPatch, variantsEnabledError } from "@/lib/vendor-product-patch";
import { isSkuUniqueViolation } from "@/lib/catalog-import-persistence";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";
import { LEGAL_GATE_MESSAGES, SELLER_TERMS_REQUIRED } from "@/lib/legal-gates";
import { PRODUCT_LIFECYCLE_TEXT } from "@/lib/product-lifecycle-text";
import { VARIANTS_UX_TEXT } from "@/lib/variants-ux-text";
import { runProductAction } from "@/lib/product-removal";
import { productActionRuntime } from "@/lib/product-actions-runtime";

const db = prisma;

export async function GET(_request: NextRequest, { params }: { params: Promise<{ storeId: string; productId: string }> }) {
  const { storeId, productId } = await params;
  const access = await requireStoreAccess(storeId);
  if (!hasVendorProductStoreAccess(access)) return NextResponse.json({ error: "Mağazaya giriş icazəsi yoxdur" }, { status: 403 });
  const product = await db.product.findFirst({ where: { id: productId, storeId: access.storeId }, include: { category: true, brand: true, variants: { include: { inventory: true, _count: { select: { orderItems: true } } } }, inventory: true, _count: { select: { orderItems: true } } } });
  if (!product) return NextResponse.json({ error: "Məhsul tapılmadı" }, { status: 404 });
  const [categories, brands, store] = await Promise.all([
    // Active categories, plus the product's own (even if inactive now) so the picker can show it.
    db.category.findMany({ where: { OR: [{ isActive: true }, ...(product?.categoryId ? [{ id: product.categoryId }, { children: { some: { id: product.categoryId } } }] : [])] }, select: { id: true, name: true, slug: true, parentId: true, sortOrder: true, iconKey: true, imageUrl: true, requiresSize: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.brand.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    // FIRST-DAY-1 (D5): this store's own status, for the words of the publish checklist.
    db.store.findUnique({ where: { id: access.storeId }, select: { status: true } }),
  ]);
  return NextResponse.json({ product, categories: categoriesWithOtherLast(categories), brands, awaitingApproval: isAwaitingApproval(store?.status ?? "") });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ storeId: string; productId: string }> }) {
  const { storeId, productId } = await params;
  const access = await requireStoreAccess(storeId);
  if (!hasVendorProductStoreAccess(access)) return NextResponse.json({ error: "Mağazaya giriş icazəsi yoxdur" }, { status: 403 });
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.product); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Məhsul məlumatı yanlışdır" }, { status: 400 }); }

  const parsed = vendorProductPatchSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Məhsul məlumatlarını yoxlayın", details: parsed.error.flatten() }, { status: 422 });
  const values = parsed.data;
  // VARIANTS-FIX-1 F3: the same three checks as the admin edit (one function).
  const variantsError = variantsEnabledError(values);
  if (variantsError) return NextResponse.json({ error: variantsError }, { status: 422 });
  if ((values.variants || []).some((variant) => variant.discountPrice != null && variant.discountPrice >= (variant.price ?? values.price))) {
    return NextResponse.json({ error: "Seçimin endirimli qiyməti onun əsas qiymətindən aşağı olmalıdır" }, { status: 422 });
  }
  if (values.discountPrice !== null && values.discountPrice >= values.price) return NextResponse.json({ error: "Endirimli qiymət əsas qiymətdən aşağı olmalıdır" }, { status: 422 });
  if (values.categoryId) {
    // An old product that keeps its category is never blocked; a changed category follows the new-product rule.
    const existing = await db.product.findFirst({ where: { id: productId, storeId }, select: { categoryId: true } });
    const categoryError = await productCategoryChoiceError(db, { categoryId: values.categoryId, previousCategoryId: existing ? existing.categoryId : undefined, expectedParentId: readCategoryParentId(body) });
    if (categoryError) return NextResponse.json({ error: categoryError }, { status: 422 });
  }
  if (values.brandId && !await db.brand.findUnique({ where: { id: values.brandId }, select: { id: true } })) {
    return NextResponse.json({ error: "Brend tapılmadı" }, { status: 422 });
  }

  try {
    const product = await runVendorProductPatch(db, {
      storeId: access.storeId,
      productId,
      values,
      isOwnedImage: isOwnedStoreAssetUrl,
      actorUserId: access.user.id,
    });
    invalidatePublicCategoryCache();
    return NextResponse.json({ product });
  } catch (error) {
    if (error instanceof EntitlementError) return entitlementErrorResponse(error);
    if (error instanceof VendorProductPatchError) {
      if (error.code === "NOT_FOUND") return NextResponse.json({ error: "Məhsul tapılmadı" }, { status: 404 });
      if (error.code === SELLER_TERMS_REQUIRED) return NextResponse.json({ error: LEGAL_GATE_MESSAGES.sellerTermsRequired, code: SELLER_TERMS_REQUIRED }, { status: 409 });
      if (error.code === "IMAGE_NOT_OWNED") return NextResponse.json({ error: "Yeni şəkilləri bu mağazanın yükləmə bölməsindən əlavə edin" }, { status: 422 });
      if (error.code === "VARIANT_NOT_OWNED") return NextResponse.json({ error: "Seçim bu məhsula aid deyil" }, { status: 422 });
      if (error.code === "VARIANT_IMAGE_NOT_OWNED") return NextResponse.json({ error: "Seçim şəkillərini bu mağazanın yükləmə bölməsindən əlavə edin" }, { status: 422 });
      if (error.code === "STOCK_CHANGED") return NextResponse.json({ error: VARIANTS_UX_TEXT.stockChanged }, { status: 409 });
      if (error.code === "STOCK_BELOW_RESERVED") return NextResponse.json({ error: "Stok rezerv edilmiş miqdardan az ola bilməz" }, { status: 422 });
      if (error.code === "SKU_CONFLICT") return NextResponse.json({ error: "Məhsul və ya seçim kodu artıq istifadə olunur" }, { status: 409 });
      if (error.code === "SKU_CONFLICT_ARCHIVED") return NextResponse.json({ error: PRODUCT_LIFECYCLE_TEXT.skuArchived }, { status: 409 });
      if (error.code === "INVALID_VARIANT_OPTIONS") return NextResponse.json({ error: "Məhsul seçimi məlumatları düzgün deyil" }, { status: 422 });
      if (error.code === "DUPLICATE_VARIANTS") return NextResponse.json({ error: "Eyni məhsul seçimi iki dəfə əlavə edilib" }, { status: 422 });
      if (error.code === "INVALID_VARIANT_DISCOUNT") return NextResponse.json({ error: "Seçimin endirimli qiyməti onun əsas qiymətindən aşağı olmalıdır" }, { status: 422 });
      if (error.code === "INVALID_DISCOUNT") return NextResponse.json({ error: "Endirimli qiymət əsas qiymətdən aşağı olmalıdır" }, { status: 422 });
      if (error.code === "PRODUCT_NOT_READY" && typeof error.details === "object" && error.details !== null && "blockers" in error.details) {
        return NextResponse.json({ error: "Məhsul yayımlanmağa hazır deyil", blockers: error.details.blockers }, { status: 422 });
      }
      if (error.code === "PRODUCT_LIMIT_REACHED" && typeof error.details === "object" && error.details !== null && "plan" in error.details) {
        const limit = error.details as { plan: "BASIC" | "PRO"; current: number; limit: number; hidePlanWording?: boolean };
        return entitlementErrorResponse(new EntitlementError("PRODUCT_LIMIT_REACHED", limit.plan, limit.current, limit.limit, { hidePlanWording: limit.hidePlanWording }));
      }
      if (error.code === "STORE_NOT_ELIGIBLE") {
        const blockers = typeof error.details === "object" && error.details !== null && "blockers" in error.details
          ? error.details.blockers
          : error.details;
        return NextResponse.json({ error: "Mağaza məhsul yayımlamaq üçün uyğun deyil", code: "STORE_NOT_ELIGIBLE", blockers }, { status: 409 });
      }
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2034") {
      return NextResponse.json({ error: "Məlumatlar paralel olaraq dəyişdirildi. Yenidən cəhd edin." }, { status: 409 });
    }
    if (isSkuUniqueViolation(error)) {
      return NextResponse.json({ error: "Bu məhsul kodu artıq istifadə olunur. Başqa kod seçin." }, { status: 409 });
    }
    console.error("Vendor product update failed", {
      name: error instanceof Error ? error.name : "UnknownError",
      code: error && typeof error === "object" && "code" in error ? String(error.code) : undefined,
    });
    return NextResponse.json({ error: "Məhsul yenilənə bilmədi" }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ storeId: string; productId: string }> }) {
  const { storeId, productId } = await params;
  const access = await requireStoreAccess(storeId);
  if (!hasVendorProductStoreAccess(access)) return NextResponse.json({ error: "Mağazaya giriş icazəsi yoxdur" }, { status: 403 });
  try {
    // PRODUCT-LIFECYCLE-1: same meaning as before (archive only, never a real delete), now through the shared lib so
    // the seller's archive writes an audit row. A real delete is POST .../products/actions {action:"delete"}.
    const { rows } = await runProductAction(productActionRuntime, { actor: { kind: "SELLER", userId: access.user.id }, action: "archive", ids: [productId], storeId: access.storeId });
    if (rows[0]?.result === "NOT_FOUND") return NextResponse.json({ error: "Məhsul tapılmadı" }, { status: 404 });
    invalidatePublicCategoryCache();
    return NextResponse.json({ archived: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2034") {
      return NextResponse.json({ error: "Məlumatlar paralel olaraq dəyişdirildi. Yenidən cəhd edin." }, { status: 409 });
    }
    console.error("Vendor product archive failed", {
      name: error instanceof Error ? error.name : "UnknownError",
      code: error && typeof error === "object" && "code" in error ? String(error.code) : undefined,
    });
    return NextResponse.json({ error: "Məhsul arxivlənmədi" }, { status: 500 });
  }
}
