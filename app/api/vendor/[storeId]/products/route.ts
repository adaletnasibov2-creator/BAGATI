import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { flattenCategoryTree, type CategoryRow } from "@/lib/category-tree";
import { Prisma } from "@prisma/client";
import { requireStoreAccess } from "@/lib/auth";
import { resolvePublicStoreEligibility } from "@/lib/store-eligibility";
import { prisma } from "@/lib/prisma";
import { getStoreEntitlements, sellerWording } from "@/lib/subscription-entitlements";
import { matchesProductStockFilter } from "@/lib/vendor-inventory";
import { productStockSummary } from "@/lib/stock-level";
import { collectStockFilteredPage, type StockPageCursor } from "@/lib/vendor-product-stock-page";
import { createStoreProduct } from "@/lib/store-product-create";
import { productSearchWhere } from "@/lib/product-search-where";
import { liveProductMissingSize, sizeCategorySelect } from "@/lib/size-requirement";
import { withoutPhotoWhere } from "@/lib/photo-batch-server";

const db: any = prisma;
type ProductStockLevel = { quantity: number; reserved: number; lowStockThreshold: number; variantId?: string | null };
type ProductStockCandidate = {
  id: string;
  createdAt: Date;
  inventory: ProductStockLevel[];
  variants: { inventory: ProductStockLevel[] }[];
};
type VendorProductListingItem = {
  id: string;
  images: string[];
  inventory: ProductStockLevel[];
  variants: { isActive: boolean; inventory: ProductStockLevel[] }[];
  [key: string]: unknown;
};

export async function GET(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const access = await requireStoreAccess(storeId);
  if (!access || access.user.role !== "VENDOR") return NextResponse.json({ error: "Mağazaya giriş icazəsi yoxdur" }, { status: 403 });
  const q = request.nextUrl.searchParams.get("q")?.trim() || "";
  const categoryId = request.nextUrl.searchParams.get("categoryId") || undefined;
  const requestedStatus = request.nextUrl.searchParams.get("status") || undefined;
  const statuses = ["DRAFT", "ACTIVE", "ARCHIVED"] as const;
  if (requestedStatus && !statuses.includes(requestedStatus as typeof statuses[number])) {
    return NextResponse.json({ error: "Məhsul statusu düzgün deyil" }, { status: 400 });
  }
  const status = requestedStatus as typeof statuses[number] | undefined;
  const stock = request.nextUrl.searchParams.get("stock") || undefined;
  if (stock && stock !== "low" && stock !== "out") {
    return NextResponse.json({ error: "Stok filtri düzgün deyil" }, { status: 400 });
  }
  // IMPORT-PHOTOS-2 (P26): only products without a photo (archived ones only when that status is chosen).
  const onlyWithoutPhoto = request.nextUrl.searchParams.get("photo") === "none";
  const rawPage = request.nextUrl.searchParams.get("page");
  const requestedPage = rawPage === null ? 1 : Number(rawPage);
  if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) {
    return NextResponse.json({ error: "Səhifə nömrəsi düzgün deyil" }, { status: 400 });
  }
  const take = 24;
  const where: Prisma.ProductWhereInput = {
    storeId: access.storeId,
    // Filtering by a top-level also lists products in its subcategories.
    ...(categoryId ? { category: { OR: [{ id: categoryId }, { parentId: categoryId }] } } : {}),
    ...(onlyWithoutPhoto ? withoutPhotoWhere(access.storeId) : {}),
    ...(status ? { status } : {}),
    // SEARCH-QUALITY-1 (D7): the shared search condition on the folded columns (name + SKU + description).
    ...(q ? { AND: [productSearchWhere(q, { fields: "catalog" }) ?? {}] } : {}),
  };
  const [withoutPhoto, categories, brands] = await Promise.all([
    db.product.count({ where: withoutPhotoWhere(access.storeId) }),
    // Pickers show every active category (also empty ones), with parentId and icon for the two-step picker.
    // SIZE-1: requiresSize drives the form's size block and the live checklist (Z3 / Z4).
    db.category.findMany({ where: { isActive: true }, select: { id: true, name: true, slug: true, parentId: true, sortOrder: true, iconKey: true, imageUrl: true, requiresSize: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.brand.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  let total = 0;
  let page = requestedPage;
  let items: VendorProductListingItem[];
  if (stock === "low" || stock === "out") {
    const stockPage = await collectStockFilteredPage<ProductStockCandidate>({
      page: requestedPage,
      pageSize: take,
      // Bound relation materialization while avoiding one inventory query per product.
      batchSize: 250,
      loadBatch: (cursor?: StockPageCursor) => db.product.findMany({
        where: cursor
          ? {
            AND: [
              where,
              {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              },
            ],
          }
          : where,
        select: {
          id: true,
          createdAt: true,
          inventory: { where: { variantId: null }, select: { quantity: true, reserved: true, lowStockThreshold: true } },
          variants: {
            where: { isActive: true },
            select: { inventory: { select: { quantity: true, reserved: true, lowStockThreshold: true } } },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 250,
      }),
      matches: (product) => matchesProductStockFilter(product, stock),
    });
    total = stockPage.total;
    page = stockPage.page;
    items = stockPage.items.length
      ? await db.product.findMany({
        where: { ...where, id: { in: stockPage.items.map((product) => product.id) } },
        include: {
          // SIZE-1 S5: the size tick of the category and its parent (badge Z6 on live products without a size).
          category: { select: { id: true, name: true, ...sizeCategorySelect } },
          inventory: true,
          variants: { select: { id: true, name: true, sku: true, options: true, isActive: true, inventory: true } },
          // PRODUCT-LIFECYCLE-1: the delete dialog picks T11 / T12 from this count (any order line, any status).
          _count: { select: { orderItems: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })
      : [];
  } else {
    total = await db.product.count({ where });
    const pages = Math.ceil(total / take);
    page = pages ? Math.min(requestedPage, pages) : 1;
    items = await db.product.findMany({
      where,
      include: {
        category: { select: { id: true, name: true, ...sizeCategorySelect } },
        inventory: true,
        variants: { select: { id: true, name: true, sku: true, options: true, isActive: true, inventory: true } },
          // PRODUCT-LIFECYCLE-1: the delete dialog picks T11 / T12 from this count (any order line, any status).
          _count: { select: { orderItems: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * take,
      take,
    });
  }
  // FIRST-DAY-1 (D5, D6): two wording flags of this seller's own store (no other data); `canSell` decides as before.
  const [eligibleStoreIds, entitlement] = await Promise.all([resolvePublicStoreEligibility([access.storeId], db), getStoreEntitlements(access.storeId, db)]);
  // SIZE-2 STOCK: the shared rule (lib/stock-level.ts). Before, a product whose variants were all switched off counted
  // no row (shown "Stok 0" in red although buyers buy it from its own stock), and the sum over all sizes hid a sold-out size.
  const withStock = items.map((product: any) => { const stock = productStockSummary(product); return { ...product, stockQuantity: stock.quantity, stockReserved: stock.reserved, availableStock: stock.available, stockLevel: stock.level, lowStockThreshold: stock.threshold, activeVariantCount: product.variants.filter((variant: any) => variant.isActive).length, sizeMissing: liveProductMissingSize(product) }; });
  return NextResponse.json({ items: withStock, total, page, pages: Math.max(1, Math.ceil(total / take)), categories: flattenCategoryTree(categories.map((category: Omit<CategoryRow, "isActive">) => ({ ...category, isActive: true }))), brands, withoutPhoto, canSell: eligibleStoreIds.has(access.storeId), ...sellerWording(entitlement) });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const access = await requireStoreAccess(storeId);
  if (!access || access.user.role !== "VENDOR") return NextResponse.json({ error: "Mağazaya giriş icazəsi yoxdur" }, { status: 403 });
  let body: unknown;
  try { body = await readJsonCapped(request, JSON_BODY_LIMITS.product); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Məhsul məlumatı yanlışdır" }, { status: 400 }); }
  // ADMIN-PRODUCTS-3: the create checks and transaction moved unchanged to lib/store-product-create.ts.
  return createStoreProduct(db, { storeId: access.storeId, actor: { kind: "SELLER", userId: access.user.id }, body });
}
