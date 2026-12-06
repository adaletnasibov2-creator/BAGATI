/**
 * SELLER-VARIANTS-3: PATCH /api/admin/products/[productId]. The admin edit now goes through the seller's edit logic
 * (lib/vendor-product-patch.ts updateVendorProduct, actor ADMIN), so variants can be added, switched off (left out ->
 * isActive:false, never deleted) and switched on again, with the plan's variant limit, own-store photos only and the
 * reserved-stock rule. Admin specifics kept from before: no seller-terms check (owner decision), the product status is
 * not changed here (status button), the admin category / brand checks and texts, the admin stock-history reasons, the
 * blockers re-check for ACTIVE products and one ADMIN_PRODUCT_UPDATE audit row in the same transaction.
 * Dependencies are injected so the handler can be tested without cookies or a database.
 */
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { adminProductPatchSchema } from "@/lib/admin-product-management";
import { activeProductBlockersAfterEdit, AdminActiveProductBlockedError } from "@/lib/admin-product-safety";
import { productCategoryChoiceError, readCategoryParentId } from "@/lib/product-category-choice";
import { hasDuplicateNormalizedSkus } from "@/lib/sku-normalization";
import { EntitlementError, entitlementErrorResponse } from "@/lib/subscription-entitlements";
import { updateVendorProduct, VendorProductPatchError, variantsEnabledError, type StockReasons } from "@/lib/vendor-product-patch";
import { PRODUCT_LIFECYCLE_TEXT } from "@/lib/product-lifecycle-text";
import { VARIANTS_UX_TEXT } from "@/lib/variants-ux-text";

/** The admin's existing stock-history reasons (unchanged texts). */
export const ADMIN_STOCK_REASONS: StockReasons = {
  variantChanged: "Admin məhsul redaktəsi",
  variantInitial: "Admin variant stoku ilkin təyin edildi",
  standardChanged: "Admin məhsul redaktəsi",
  standardInitial: "Admin məhsul stoku ilkin təyin edildi",
};

export type AdminProductUpdateDeps = {
  requireAdmin: () => Promise<{ id: string } | null>;
  csrf: () => Response | null;
  /** The capped JSON body (JSON_BODY_LIMITS.product, read in the route), or the ready error answer. */
  readBody: () => Promise<{ body: unknown } | { response: Response }>;
  /** Prisma client (or a test fake): product / category / brand reads and the transaction. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma client or in-memory fake.
  db: any;
  isOwnedImage: (storeId: string, url: string) => boolean;
  onSaved: () => void;
};

const patchErrors: Record<string, [number, string]> = {
  NOT_FOUND: [404, "Məhsul tapılmadı"],
  SKU_CONFLICT: [409, "Məhsul və ya variant SKU-su həmin unikal sahədə artıq istifadə olunur"],
  SKU_CONFLICT_ARCHIVED: [409, PRODUCT_LIFECYCLE_TEXT.skuArchived],
  IMAGE_NOT_OWNED: [422, "Məhsul şəkilləri həmin mağazanın yüklənmiş resurslarından seçilməlidir"],
  VARIANT_IMAGE_NOT_OWNED: [422, "Məhsul şəkilləri həmin mağazanın yüklənmiş resurslarından seçilməlidir"],
  VARIANT_NOT_OWNED: [409, "Variant siyahısı dəyişdirilib; yenidən yükləyin və mövcud variantları saxlayın"],
  STOCK_CHANGED: [409, VARIANTS_UX_TEXT.stockChanged],
  STOCK_BELOW_RESERVED: [422, "Stok rezerv edilmiş saydan aşağı ola bilməz"],
};

/** ADMIN-ACTIONS-FIX-1 (F8): what an admin product edit can change, read before and after the save. */
export const PRODUCT_EDIT_SNAPSHOT_SELECT = {
  name: true, description: true, sku: true, price: true, discountPrice: true, categoryId: true, brandId: true, images: true,
  inventory: { select: { variantId: true, quantity: true, lowStockThreshold: true } },
  variants: {
    select: {
      id: true, name: true, sku: true, price: true, discountPrice: true, isActive: true, options: true, images: true,
      inventory: { select: { variantId: true, quantity: true, lowStockThreshold: true } },
    },
  },
} as const;

type SnapshotInventory = { variantId: string | null; quantity: number; lowStockThreshold: number };
type ProductEditSnapshot = {
  name?: unknown; description?: unknown; sku?: unknown; price?: unknown; discountPrice?: unknown; categoryId?: unknown; brandId?: unknown; images?: unknown;
  inventory?: SnapshotInventory[];
  variants?: Array<{ id: string; name?: unknown; sku?: unknown; price?: unknown; discountPrice?: unknown; isActive: boolean; options?: unknown; images?: unknown; inventory?: SnapshotInventory[] }>;
};

const money = (value: unknown) => (value === null || value === undefined ? null : Number(value).toFixed(2));
const stock = (rows: SnapshotInventory[] | undefined) => {
  const own = (rows ?? []).find((row) => row.variantId === null || row.variantId === undefined);
  return own ? { quantity: own.quantity, lowStockThreshold: own.lowStockThreshold } : null;
};
const variantsKey = (snapshot: ProductEditSnapshot) => JSON.stringify([...(snapshot.variants ?? [])].sort((a, b) => a.id.localeCompare(b.id)).map((variant) => [
  variant.id, variant.name ?? null, variant.sku ?? null, money(variant.price), money(variant.discountPrice), variant.isActive, variant.options ?? null, variant.images ?? null,
  (variant.inventory ?? []).map((row) => [row.quantity, row.lowStockThreshold]),
]));

/**
 * The submitted fields whose stored value differs between the two snapshots. `variantsEnabled` follows the variant
 * list; `quantity` / `lowStockThreshold` compare the product's own stock row; money is compared to the cent.
 */
export function changedProductEditFields(before: ProductEditSnapshot, after: ProductEditSnapshot | null, submitted: string[]): string[] {
  if (!after) return submitted;
  const compare: Record<string, (snapshot: ProductEditSnapshot) => unknown> = {
    name: (s) => s.name ?? null, description: (s) => s.description ?? null, sku: (s) => s.sku ?? null,
    price: (s) => money(s.price), discountPrice: (s) => money(s.discountPrice),
    categoryId: (s) => s.categoryId ?? null, brandId: (s) => s.brandId ?? null, images: (s) => JSON.stringify(s.images ?? []),
    quantity: (s) => stock(s.inventory)?.quantity ?? null, lowStockThreshold: (s) => stock(s.inventory)?.lowStockThreshold ?? null,
    variants: variantsKey, variantsEnabled: variantsKey,
    // VARIANTS-UX-1 commit 2: the number the page showed is only compared, never stored, so it is never a changed field.
    seenQuantity: () => null,
  };
  return submitted.filter((field) => !compare[field] || compare[field](before) !== compare[field](after));
}

export async function handleAdminProductUpdate(productId: string, deps: AdminProductUpdateDeps): Promise<Response> {
  const admin = await deps.requireAdmin();
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });
  const crossSite = deps.csrf();
  if (crossSite) return crossSite;
  const read = await deps.readBody();
  if ("response" in read) return read.response;
  const body = read.body;
  const parsed = adminProductPatchSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Məhsul məlumatlarını yoxlayın", details: parsed.error.flatten() }, { status: 422 });
  const product = await deps.db.product.findUnique({ where: { id: productId }, select: { id: true, storeId: true, status: true, ...PRODUCT_EDIT_SNAPSHOT_SELECT, variants: PRODUCT_EDIT_SNAPSHOT_SELECT.variants } });
  if (!product) return NextResponse.json({ error: "Məhsul tapılmadı" }, { status: 404 });

  const { categoryParentId: _categoryParentId, ...values } = parsed.data;
  void _categoryParentId;
  // VARIANTS-FIX-1 F3: the same three box / list checks as the seller route (same texts).
  const variantsError = variantsEnabledError(values);
  if (variantsError) return NextResponse.json({ error: variantsError }, { status: 422 });
  // Same rule as the seller forms: unchanged category is kept; a changed one must be active (subcategory if any).
  const categoryError = await productCategoryChoiceError(deps.db, { categoryId: values.categoryId, previousCategoryId: product.categoryId, expectedParentId: readCategoryParentId(body) });
  if (categoryError) return NextResponse.json({ error: categoryError }, { status: 422 });
  if (values.brandId && !await deps.db.brand.findUnique({ where: { id: values.brandId }, select: { id: true } })) {
    return NextResponse.json({ error: "Brend tapılmadı" }, { status: 422 });
  }
  if (hasDuplicateNormalizedSkus((values.variants ?? []).map((variant) => variant.sku))) {
    return NextResponse.json({ error: "Variant SKU-ləri təkrarlana bilməz" }, { status: 409 });
  }

  const activeBefore = new Set(product.variants.filter((variant: { isActive: boolean }) => variant.isActive).map((variant: { id: string }) => variant.id));
  try {
    const updated = await deps.db.$transaction(async (tx: Prisma.TransactionClient) => {
      const saved = await updateVendorProduct(tx, {
        storeId: product.storeId,
        productId: product.id,
        // The admin edit never changes the status (no publishing from here; the status button has its own checks).
        values: { ...values, status: product.status },
        isOwnedImage: deps.isOwnedImage,
        actorUserId: admin.id,
        actor: "ADMIN",
        stockReasons: ADMIN_STOCK_REASONS,
      });
      // ADMIN-PRODUCTS-1: an ACTIVE product must still pass the publication checks after the edit (rolls back if not).
      const blockers = await activeProductBlockersAfterEdit(tx as never, product.id);
      if (blockers.length) throw new AdminActiveProductBlockedError(blockers);
      const after: Array<{ id: string; isActive: boolean }> = saved.variants;
      // ADMIN-ACTIONS-FIX-1 (F8): the audit lists only the fields whose stored value really changed (was: every field
      // the form sent). Same snapshot before and after the save, inside the same transaction.
      const afterSnapshot = await tx.product.findUnique({ where: { id: product.id }, select: PRODUCT_EDIT_SNAPSHOT_SELECT });
      await tx.auditLog.create({
        data: {
          actorId: admin.id,
          action: "ADMIN_PRODUCT_UPDATE",
          entityType: "Product",
          entityId: product.id,
          metadata: {
            storeId: product.storeId,
            changedFields: changedProductEditFields(product, afterSnapshot, Object.keys(values)),
            variantCount: values.variants?.length ?? 0,
            variantsAdded: after.filter((variant) => !product.variants.some((old: { id: string }) => old.id === variant.id)).length,
            variantsSwitchedOff: after.filter((variant) => activeBefore.has(variant.id) && !variant.isActive).length,
          },
        },
      });
      return saved;
    }, { isolationLevel: "Serializable" });
    deps.onSaved();
    return NextResponse.json({ item: updated, message: "Məhsul məlumatları yadda saxlanıldı." });
  } catch (error) {
    if (error instanceof EntitlementError) return entitlementErrorResponse(error);
    if (error instanceof AdminActiveProductBlockedError) return NextResponse.json({ error: "Məhsul yayımlanmaq üçün hazır deyil.", reasons: error.reasons }, { status: 422 });
    if (error instanceof VendorProductPatchError) {
      const [status, text] = patchErrors[error.code] ?? [422, "Məhsul məlumatlarını yoxlayın"];
      return NextResponse.json({ error: text }, { status });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json({ error: "Stok eyni vaxtda dəyişib. Səhifəni yeniləyin və təkrar yoxlayın." }, { status: 409 });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "SKU başqa məhsulda istifadə olunur" }, { status: 409 });
    }
    throw error;
  }
}
