/**
 * ADMIN-PRODUCTS-3: one product (variants, stock, images) created for a store. Moved unchanged from the seller route
 * (app/api/vendor/[storeId]/products/route.ts POST): same checks, same order, same texts, same responses. The actor is
 * the seller (VENDOR) or an admin. Admin differences (owner decisions 2026-11-29):
 *   - the status is always DRAFT, whatever the body says (publishing goes through the existing gated admin paths);
 *   - so the seller-terms gate (ACTIVE only) never runs for admin;
 *   - one ADMIN_PRODUCT_CREATE audit row in the same transaction.
 * Stock history rows carry the actor's user id (seller or admin), as before for the seller.
 */
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { productCategoryChoiceError, readCategoryParentId } from "@/lib/product-category-choice";
import { resolvePublicStoreEligibility } from "@/lib/store-eligibility";
import { isOwnedStoreAssetUrl } from "@/lib/storage/store-assets";
import { assertUniqueVariantCombinations } from "@/lib/product-variants";
import { assertProductLimit, assertVariantLimit, EntitlementError, entitlementErrorResponse, getStoreEntitlements, lockStoreEntitlement, sellerWording } from "@/lib/subscription-entitlements";
import { findExistingProductSkuMatches, findExistingVariantSkuKeys, CatalogSkuConflictError, isSkuUniqueViolation } from "@/lib/catalog-import-persistence";
import { hasDuplicateNormalizedSkus } from "@/lib/sku-normalization";
import { vendorProductCreateSchema } from "@/lib/vendor-product-schemas";
import { generateProductCode } from "@/lib/product-code";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";
import { sellerTermsGate } from "@/lib/legal-gates";
import { PRODUCT_LIFECYCLE_TEXT } from "@/lib/product-lifecycle-text";
import { PRODUCT_ENTRY_P2_TEXT } from "@/lib/product-entry-p2-text";
import { categoryIdRequiresSize, sizePublicationBlockers } from "@/lib/size-requirement";
import { unevenOptionErrors } from "@/lib/uneven-options";
import { VARIANTS_FIX_2_TEXT } from "@/lib/variants-fix-2-text";

export const ADMIN_PRODUCT_CREATE_ACTION = "ADMIN_PRODUCT_CREATE";

export type StoreProductCreateActor = { kind: "SELLER" | "ADMIN"; userId: string };

class StoreNotEligibleError extends Error {}
const slugify = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "mehsul";

/** `db`: the Prisma client (or an in-memory test fake with the same calls). `body`: the parsed JSON request body. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma client or test fake, like the seller route's `db`.
export async function createStoreProduct(db: any, input: { storeId: string; actor: StoreProductCreateActor; body: unknown }): Promise<Response> {
  const { storeId, actor, body } = input;
  const parsed = vendorProductCreateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Məhsul məlumatlarını yoxlayın", details: parsed.error.flatten() }, { status: 422 });
  // Admin: always a draft.
  const value = actor.kind === "ADMIN" ? { ...parsed.data, status: "DRAFT" as const } : parsed.data;
  if (hasDuplicateNormalizedSkus(value.variants.map((variant) => variant.sku))) {
    return NextResponse.json({ error: "Seçimlərin məhsul kodları təkrarlana bilməz" }, { status: 409 });
  }
  if (value.variantsEnabled && !value.variants.length) return NextResponse.json({ error: "Məhsul seçimlərinin xüsusiyyətlərini və variantlarını daxil edin" }, { status: 422 });
  if (value.variantsEnabled === false && value.variants.length) return NextResponse.json({ error: "Seçimlər söndürüldükdə seçim siyahısı göndərilə bilməz" }, { status: 422 });
  try { assertUniqueVariantCombinations(value.variants); }
  catch (error) { return NextResponse.json({ error: error instanceof Error && error.message === "INVALID_VARIANT_OPTIONS" ? "Məhsul seçimi məlumatları düzgün deyil" : "Eyni məhsul seçimi iki dəfə əlavə edilib" }, { status: 422 }); }
  // VARIANTS-FIX-2: every colour with a size, or none (T2 / T3).
  const uneven = unevenOptionErrors(value.variants)[0];
  if (uneven) return NextResponse.json({ error: uneven }, { status: 422 });
  if (value.discountPrice != null && value.discountPrice >= value.price) return NextResponse.json({ error: "Endirimli qiymət əsas qiymətdən aşağı olmalıdır" }, { status: 422 });
  if (value.images.some(url => !isOwnedStoreAssetUrl(storeId, url))) return NextResponse.json({ error: "Yalnız bu mağazaya yüklənmiş şəkillərdən istifadə edin" }, { status: 422 });
  if (value.variants.some(variant => variant.images.some(url => !isOwnedStoreAssetUrl(storeId, url)))) return NextResponse.json({ error: "Seçim şəkillərini bu mağazanın yükləmə bölməsindən əlavə edin" }, { status: 422 });
  if (value.variants.some(variant => variant.discountPrice != null && variant.discountPrice >= (variant.price ?? value.price))) return NextResponse.json({ error: "Seçimin endirimli qiyməti onun əsas qiymətindən aşağı olmalıdır" }, { status: 422 });
  // New product: the category must be active, and a top-level with subcategories needs a subcategory.
  const categoryError = await productCategoryChoiceError(db, { categoryId: value.categoryId, expectedParentId: readCategoryParentId(body) });
  if (categoryError) return NextResponse.json({ error: categoryError }, { status: 422 });
  if (value.brandId && !await db.brand.findUnique({ where: { id: value.brandId }, select: { id: true } })) return NextResponse.json({ error: "Brend tapılmadı" }, { status: 422 });
  if (value.status === "ACTIVE") {
    if (!value.categoryId) return NextResponse.json({ error: "Məhsulu yayımlamaq üçün kateqoriya seçin" }, { status: 422 });
    // PRODUCT-ENTRY-P2 H4 (G4a): a product is never created as active without a photo; saving it as a draft still works.
    if (!value.images.some((url) => url.trim())) return NextResponse.json({ error: PRODUCT_ENTRY_P2_TEXT.photoRequired }, { status: 422 });
    // SIZE-1 S3: in a category that needs a size (it or its parent ticked) every active variant needs a size (Z3 / Z4);
    // saving it as a draft still works. The rows: the category and its parent.
    const sizeRows = await db.category.findMany({ where: { OR: [{ id: value.categoryId }, { children: { some: { id: value.categoryId } } }] }, select: { id: true, parentId: true, requiresSize: true } });
    const sizeBlockers = sizePublicationBlockers({ requiresSize: categoryIdRequiresSize(sizeRows, value.categoryId), variants: value.variantsEnabled === false ? [] : value.variants });
    if (sizeBlockers.length) return NextResponse.json({ error: sizeBlockers[0], blockers: sizeBlockers }, { status: 422 });
    // VARIANTS-FIX-3 D: never created as active with nothing to sell (T4, as getProductPublicationBlockers); a draft still saves.
    const onSale = value.variantsEnabled === false ? [] : value.variants.filter((variant) => variant.isActive !== false);
    if ((onSale.length ? onSale.map((variant) => variant.quantity) : [value.quantity]).every((quantity) => Number(quantity ?? 0) === 0)) return NextResponse.json({ error: VARIANTS_FIX_2_TEXT.publishWithoutStock, blockers: [VARIANTS_FIX_2_TEXT.publishWithoutStock] }, { status: 422 });
    // Publishing needs the CURRENT seller terms; saving a draft does not.
    const terms = await sellerTermsGate(db, actor.userId);
    if (!terms.ok) return NextResponse.json({ error: terms.error, code: terms.code }, { status: terms.status });
  }
  try {
    const product = await db.$transaction(async (tx: any) => {
      if (value.status === "ACTIVE") {
        const eligibleStoreIds = await resolvePublicStoreEligibility([storeId], tx);
        if (!eligibleStoreIds.has(storeId)) {
          // FIRST-DAY-1: same refusal (409); without "subscription" words before approval or with the free grant.
          const refused = actor.kind === "SELLER" ? sellerWording(await getStoreEntitlements(storeId, tx)) : undefined;
          if (refused?.hidePlanWording) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null, undefined, undefined, refused);
          throw new StoreNotEligibleError();
        }
      }
      const skuMatches = value.sku ? await findExistingProductSkuMatches(tx, storeId, [value.sku]) : [];
      if (skuMatches.length) {
        throw new CatalogSkuConflictError("PRODUCT", skuMatches.some((match) => match.status === "ARCHIVED"));
      }
      const variantSkus = value.variants.flatMap((variant) => variant.sku ? [variant.sku] : []);
      if (variantSkus.length) {
        const existingVariantSkus = await findExistingVariantSkuKeys(tx, variantSkus);
        if (variantSkus.some((sku) => existingVariantSkus.has(sku))) throw new CatalogSkuConflictError("VARIANT");
      }
      const activeVariants = value.variants.filter(variant => variant.isActive).length;
      if (value.status === "ACTIVE" || activeVariants > 0) {
        const entitlement = await lockStoreEntitlement(tx, storeId);
        // FIRST-DAY-1: same rule; only the words of the refusal follow the seller's state (the admin reads the old ones).
        const wording = actor.kind === "SELLER" ? sellerWording(entitlement) : undefined;
        if (!entitlement.eligible || !entitlement.plan) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null, undefined, undefined, wording);
        if (value.status === "ACTIVE") await assertProductLimit(tx, storeId, entitlement.plan, wording);
        if (activeVariants) await assertVariantLimit(tx, storeId, entitlement.plan, "", activeVariants, wording);
      }
      const productId = crypto.randomUUID();
      const item = await tx.product.create({ data: { id: productId, storeId: storeId, name: value.name, slug: `${slugify(value.name)}-${productId.slice(0, 8)}`, description: value.description || null, sku: value.sku || generateProductCode(productId), price: new Prisma.Decimal(value.price), discountPrice: value.discountPrice == null ? null : new Prisma.Decimal(value.discountPrice), categoryId: value.categoryId || null, brandId: value.brandId || null, images: value.images, status: value.status } });
      if (value.variants.length) {
        for (const variant of value.variants) {
          const created = await tx.productVariant.create({ data: { productId: item.id, name: variant.name, options: variant.options, sku: variant.sku || null, isActive: variant.isActive, price: variant.price == null ? null : new Prisma.Decimal(variant.price), discountPrice: variant.discountPrice == null ? null : new Prisma.Decimal(variant.discountPrice), images: variant.images } });
          const inventory = await tx.inventory.create({ data: { productId: item.id, variantId: created.id, quantity: variant.quantity, lowStockThreshold: variant.lowStockThreshold } });
          if (variant.quantity > 0) await tx.inventoryAdjustment.create({ data: { inventoryId: inventory.id, actorUserId: actor.userId, delta: variant.quantity, previousQuantity: 0, newQuantity: variant.quantity, reason: "İlkin stok təyin edildi" } });
        }
      } else {
        const inventory = await tx.inventory.create({ data: { productId: item.id, quantity: value.quantity, lowStockThreshold: value.lowStockThreshold } });
        if (value.quantity > 0) await tx.inventoryAdjustment.create({ data: { inventoryId: inventory.id, actorUserId: actor.userId, delta: value.quantity, previousQuantity: 0, newQuantity: value.quantity, reason: "İlkin stok təyin edildi" } });
      }
      if (actor.kind === "ADMIN") {
        await tx.auditLog.create({ data: { actorId: actor.userId, action: ADMIN_PRODUCT_CREATE_ACTION, entityType: "Product", entityId: item.id, metadata: { storeId, sku: item.sku, variantCount: value.variants.length, imageCount: value.images.length } } });
      }
      return item;
    });
    invalidatePublicCategoryCache();
    return NextResponse.json({ product }, { status: 201 });
  } catch (error) {
    if (error instanceof StoreNotEligibleError) return NextResponse.json({ error: "Məhsul yalnız aktiv mağaza, satıcı hesabı və abunəlik olduqda yayımlana bilər" }, { status: 409 });
    if (error instanceof EntitlementError) return entitlementErrorResponse(error);
    if (error instanceof CatalogSkuConflictError) {
      const errorMessage = error.scope === "PRODUCT"
        ? (error.archived ? PRODUCT_LIFECYCLE_TEXT.skuArchived : "Bu məhsul kodu mağazanızda artıq istifadə olunur")
        : "Bu seçim məhsul kodu başqa seçimdə istifadə olunur";
      return NextResponse.json({ error: errorMessage }, { status: 409 });
    }
    if (isSkuUniqueViolation(error)) return NextResponse.json({ error: "Bu məhsul kodu artıq istifadədədir. Başqa kod seçin." }, { status: 409 });
    return NextResponse.json({ error: "Məhsul yaradıla bilmədi" }, { status: 500 });
  }
}
