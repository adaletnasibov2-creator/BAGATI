import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { assertUniqueVariantCombinations } from "@/lib/product-variants";
import {
  assertVariantLimit,
  EntitlementError,
  activeComplimentaryEntitlementSelect,
  complimentaryFromRows,
  getStoreEntitlements,
  sellerWording,
} from "@/lib/subscription-entitlements";
import { checkVendorProductActivation, isVendorProductActivation } from "@/lib/vendor-product-publication";
// SIZE-1 S3: the publish check reads the category's size tick and its parent's.
import { sizeCategorySelect } from "@/lib/size-requirement";
import { optionalStockQuantitySchema, requiredStockQuantitySchema } from "@/lib/stock-quantity";
import { stockToStore } from "@/lib/stock-changes";
import { findExistingProductSkuMatches, findExistingVariantSkuKeys } from "@/lib/catalog-import-persistence";
import { productCodeFor } from "@/lib/product-code";
import { hasDuplicateNormalizedSkus, nullableSkuSchema } from "@/lib/sku-normalization";
import { hasAcceptedCurrent } from "@/lib/legal-acceptance";
import { SELLER_TERMS_REQUIRED } from "@/lib/legal-gates";
import type { StorePublicationState } from "@/lib/admin-store-product-publishing";
import { PRODUCT_LIFECYCLE_AUDIT } from "@/lib/product-lifecycle-text";
import { SELLER_PRODUCT_VARIANTS_OFF } from "@/lib/variants-fix-text";
import { unevenOptionErrors } from "@/lib/uneven-options";

const SELLER_PRODUCT_STATUS_AUDIT = PRODUCT_LIFECYCLE_AUDIT.sellerStatus;

const variantSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(100),
  sku: nullableSkuSchema,
  options: z.record(z.unknown()),
  isActive: z.boolean().default(true),
  price: z.coerce.number().positive().nullable().optional(),
  discountPrice: z.coerce.number().positive().nullable().optional(),
  images: z.array(z.string().min(1).max(500)).max(12).default([]),
  // VARIANTS-UX-1 commit 2 (lib/stock-changes.ts): a saved option may leave its stock out (not changed on the page).
  quantity: optionalStockQuantitySchema,
  seenQuantity: optionalStockQuantitySchema,
  lowStockThreshold: requiredStockQuantitySchema,
}).superRefine((variant, context) => {
  if (!variant.id && variant.quantity === undefined) context.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: "Stok miqdarı 0 və 1000000 arasında tam ədəd olmalıdır" });
});

export const vendorProductPatchSchema = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().max(5000).nullable(),
  sku: nullableSkuSchema,
  price: z.coerce.number().positive(),
  discountPrice: z.union([z.coerce.number().positive(), z.null()]),
  categoryId: z.string().nullable(),
  brandId: z.string().nullable(),
  images: z.array(z.string().min(1).max(500)).max(12),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]),
  variantsEnabled: z.boolean().optional(),
  quantity: optionalStockQuantitySchema,
  seenQuantity: optionalStockQuantitySchema,
  lowStockThreshold: optionalStockQuantitySchema,
  variants: z.array(variantSchema).max(100).optional(),
});

export type VendorProductPatchValues = z.infer<typeof vendorProductPatchSchema>;

/**
 * VARIANTS-FIX-1 F3: the box state and the variant list must agree. Moved unchanged out of the seller PATCH route so the
 * admin edit (lib/admin-product-update.ts) refuses the same bodies with the same texts: "no variants" with a list (the
 * product would keep its own stock AND switched-on variants), "no variants" without a list, "variants" with none.
 */
export function variantsEnabledError(values: { variantsEnabled?: boolean; variants?: readonly unknown[] }): string | null {
  if (values.variantsEnabled === false && values.variants === undefined) return "Məhsul seçimlərini əlavə edin";
  if (values.variantsEnabled === false && (values.variants?.length ?? 0) > 0) return "Seçimlər söndürüldükdə seçim siyahısı göndərilə bilməz";
  if (values.variantsEnabled && !values.variants?.length) return "Məhsul seçimlərinin xüsusiyyətlərini və variantlarını daxil edin";
  // VARIANTS-FIX-2: every colour with a size, or none (T2 / T3).
  return unevenOptionErrors((values.variants ?? []) as readonly { options?: unknown; isActive?: boolean }[])[0] ?? null;
}
export type VendorProductPatchDatabase = Pick<PrismaClient, "$transaction">;

export type VendorProductStoreAccess = {
  storeId: string;
  user: { id: string; role: string };
} | null;

export function hasVendorProductStoreAccess(access: VendorProductStoreAccess): access is Exclude<VendorProductStoreAccess, null> {
  return access?.user.role === "VENDOR";
}

/** Stock history reasons. SELLER-VARIANTS-3: the admin edit passes its own existing reasons (app/api/admin/products). */
export type StockReasons = { variantChanged: string; variantInitial: string; standardChanged: string; standardInitial: string };
export const SELLER_STOCK_REASONS: StockReasons = {
  variantChanged: "Məhsul redaktəsində stok yeniləndi",
  variantInitial: "İlkin stok təyin edildi",
  standardChanged: "Standart məhsul stoku təyin edildi",
  standardInitial: "İlkin stok təyin edildi",
};

export class VendorProductPatchError extends Error {
  constructor(readonly code: string, readonly details?: unknown) {
    super(code);
    this.name = "VendorProductPatchError";
  }
}

export async function updateVendorProduct(
  tx: Prisma.TransactionClient,
  input: {
    storeId: string;
    productId: string;
    values: VendorProductPatchValues;
    isOwnedImage: (storeId: string, url: string) => boolean;
    actorUserId: string;
    now?: Date;
    /** SELLER-VARIANTS-3: "ADMIN" = the admin edit (no seller-terms check; owner decision). Default: the seller. */
    actor?: "SELLER" | "ADMIN";
    stockReasons?: StockReasons;
  },
) {
  const { storeId, productId, values } = input;
  const reasons = input.stockReasons ?? SELLER_STOCK_REASONS;

  if (hasDuplicateNormalizedSkus((values.variants || []).map((variant) => variant.sku))) {
    throw new VendorProductPatchError("SKU_CONFLICT");
  }

  await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "VendorProfile" WHERE "id" = (SELECT "vendorId" FROM "Store" WHERE "id" = ${storeId}) FOR SHARE`;
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = (SELECT "userId" FROM "VendorProfile" WHERE "id" = (SELECT "vendorId" FROM "Store" WHERE "id" = ${storeId})) FOR SHARE`;
  await tx.$queryRaw`SELECT "id" FROM "City" WHERE "id" = (SELECT "cityId" FROM "Store" WHERE "id" = ${storeId}) FOR SHARE`;
  await tx.$queryRaw`SELECT "id" FROM "StoreSubscription" WHERE "storeId" = ${storeId} FOR SHARE`;
  await tx.$queryRaw`SELECT "id" FROM "SubscriptionPlan" WHERE "id" = (SELECT "planId" FROM "StoreSubscription" WHERE "storeId" = ${storeId}) FOR SHARE`;
  await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} AND "storeId" = ${storeId} FOR UPDATE`;
  if (values.status === "ACTIVE" && values.categoryId) {
    await tx.$queryRaw`SELECT "id" FROM "Category" WHERE "id" = ${values.categoryId} FOR SHARE`;
  }
  await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "productId" = ${productId} ORDER BY "id" FOR UPDATE`;

  const product = await tx.product.findFirst({
    where: { id: productId, storeId },
    include: {
      category: { select: { isActive: true, ...sizeCategorySelect } },
      variants: { include: { inventory: true } },
      inventory: true,
    },
  });
  if (!product) throw new VendorProductPatchError("NOT_FOUND");
  // A blank code keeps the product's existing code; a code is only generated when the product has none,
  // so a seller clearing the field never silently changes a code already printed on labels or orders.
  const productSku = values.sku || product.sku || productCodeFor(product.id);
  if (productSku !== product.sku) {
    const skuMatches = await findExistingProductSkuMatches(tx, storeId, [productSku], product.id);
    // PRODUCT-LIFECYCLE-1 (G8): a code still held by an archived product gets its own, clearer text (T21).
    if (skuMatches.length) throw new VendorProductPatchError(skuMatches.some((match) => match.status === "ARCHIVED") ? "SKU_CONFLICT_ARCHIVED" : "SKU_CONFLICT");
  }
  if (values.images.some((url) => !input.isOwnedImage(storeId, url) && !product.images.includes(url))) {
    throw new VendorProductPatchError("IMAGE_NOT_OWNED");
  }
  if ((values.variants || []).some((variant) => variant.discountPrice != null && variant.discountPrice >= (variant.price ?? values.price))) {
    throw new VendorProductPatchError("INVALID_VARIANT_DISCOUNT");
  }
  if (values.discountPrice !== null && values.discountPrice >= values.price) {
    throw new VendorProductPatchError("INVALID_DISCOUNT");
  }
  try {
    assertUniqueVariantCombinations(values.variants || []);
  } catch (error) {
    throw new VendorProductPatchError(error instanceof Error && error.message === "INVALID_VARIANT_OPTIONS" ? "INVALID_VARIANT_OPTIONS" : "DUPLICATE_VARIANTS");
  }

  const entitlement = await getStoreEntitlements(storeId, tx, input.now);
  const activating = isVendorProductActivation(product.status, values.status);
  // Publishing (DRAFT/ARCHIVED -> ACTIVE) needs the CURRENT seller terms; editing an already active product does not.
  if (activating && input.actor !== "ADMIN" && !await hasAcceptedCurrent(tx, input.actorUserId, "SELLER_TERMS")) {
    throw new VendorProductPatchError(SELLER_TERMS_REQUIRED);
  }
  const existingVariants = product.variants;
  const variantSkuValues = (values.variants || []).flatMap((variant) => variant.sku ? [variant.sku] : []);
  if (variantSkuValues.length) {
    const existingVariantSkuKeys = await findExistingVariantSkuKeys(
      tx,
      variantSkuValues,
      existingVariants.map((variant) => variant.id),
    );
    if (variantSkuValues.some((sku) => existingVariantSkuKeys.has(sku))) {
      throw new VendorProductPatchError("SKU_CONFLICT");
    }
  }
  // VARIANTS-UX-1 commit 2: the stock rows are locked above, so these are the numbers a sale left behind. An unchanged
  // stock keeps them; a changed one that no longer starts from the number the person saw stops the whole save (V21).
  const storedStock = (id: string | undefined) => existingVariants.find((row) => row.id === id)?.inventory[0]?.quantity;
  const variantStock = (values.variants || []).map((variant) => {
    if (!variant.id) return variant.quantity!;
    if (!existingVariants.some((row) => row.id === variant.id)) return variant.quantity ?? 0; // refused below: VARIANT_NOT_OWNED
    const quantity = stockToStore(variant, storedStock(variant.id));
    if (quantity === "CHANGED") throw new VendorProductPatchError("STOCK_CHANGED");
    return quantity;
  });
  const ownStock = product.inventory.find((row) => row.variantId === null)?.quantity;
  // VARIANTS-SIMPLE-2: the first stock of a product with options ("Əvvəlki say" in the form): only when the form changed it,
  // which it says with the number it showed. Never for sale; the same rule against a change in between.
  const changesPlainStock = values.variantsEnabled !== false && ownStock !== undefined && values.quantity !== undefined && values.seenQuantity !== undefined;
  if ((values.variantsEnabled === false || changesPlainStock) && ownStock !== undefined && stockToStore(values, ownStock) === "CHANGED") {
    throw new VendorProductPatchError("STOCK_CHANGED");
  }
  const candidateVariants = values.variants === undefined
    ? existingVariants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      options: variant.options,
      isActive: variant.isActive,
      price: variant.price,
      discountPrice: variant.discountPrice,
      inventory: variant.inventory.map((row) => ({
        variantId: row.variantId,
        quantity: row.quantity,
        reserved: row.reserved,
      })),
    }))
    : values.variants.map((variant, index) => {
      const current = variant.id ? existingVariants.find((row) => row.id === variant.id) : null;
      const variantId = variant.id ?? `new-${index}`;
      return {
        id: variantId,
        name: variant.name,
        options: variant.options,
        isActive: variant.isActive,
        price: variant.price ?? null,
        discountPrice: variant.discountPrice ?? null,
        inventory: [{
          variantId,
          quantity: variantStock[index],
          reserved: current?.inventory[0]?.reserved ?? 0,
        }],
      };
    });
  const standardInventory = product.inventory.filter((row) => row.variantId === null);
  const candidateInventory = values.variantsEnabled === false
    ? [{
      variantId: null,
      quantity: values.quantity ?? standardInventory[0]?.quantity ?? 0,
      reserved: standardInventory[0]?.reserved ?? 0,
    }]
    : standardInventory.map((row) => ({ variantId: null, quantity: row.quantity, reserved: row.reserved }));

  if (activating) {
    const category = values.categoryId === product.categoryId
      ? product.category
      : values.categoryId
        ? await tx.category.findFirst({ where: { id: values.categoryId, isActive: true }, select: { isActive: true, ...sizeCategorySelect } })
        : null;
    const store = await loadVendorActivationStoreState(tx, storeId);
    if (!store) throw new VendorProductPatchError("STORE_NOT_ELIGIBLE", ["Mağaza tapılmadı."]);
    const activeProductCount = await tx.product.count({ where: { storeId, status: "ACTIVE" } });
    const check = checkVendorProductActivation({
      store,
      product: {
        id: product.id,
        name: values.name,
        description: values.description,
        price: values.price,
        discountPrice: values.discountPrice,
        categoryId: values.categoryId,
        category,
        // PRODUCT-ENTRY-P2 H4: the photos this save keeps (publishing needs at least one).
        images: values.images,
        inventory: candidateInventory,
        variants: candidateVariants,
      },
      activeProductCount,
      now: input.now,
    });
    if (!check.ok) throw new VendorProductPatchError(check.reason, check);
  }

  const productValues = {
    name: values.name,
    description: values.description,
    sku: productSku,
    category: values.categoryId ? { connect: { id: values.categoryId } } : { disconnect: true },
    brand: values.brandId ? { connect: { id: values.brandId } } : { disconnect: true },
    status: values.status,
    images: values.images,
    price: new Prisma.Decimal(values.price),
    discountPrice: values.discountPrice === null ? null : new Prisma.Decimal(values.discountPrice),
  };
  const existingActiveVariants = existingVariants.filter((variant) => variant.isActive).length;
  const incomingActiveVariants = (values.variants || []).filter((variant) => variant.isActive).length;
  // FIRST-DAY-1: same rules; only the words of a refusal follow the seller's state (the admin reads the old ones).
  const wording = input.actor === "ADMIN" ? undefined : sellerWording(entitlement);
  if (values.variants !== undefined && incomingActiveVariants > existingActiveVariants) {
    if (!entitlement.eligible || !entitlement.plan) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null, undefined, undefined, wording);
    await assertVariantLimit(tx, storeId, entitlement.plan, product.id, incomingActiveVariants, wording);
  }
  // PRODUCT-LIFECYCLE-1 (G3): an archived product's variants do not count toward the plan's variant limit, so taking
  // it out of the archive counts them again and must fit. Without a selling plan there is no limit to compare with.
  if (product.status === "ARCHIVED" && values.status !== "ARCHIVED" && entitlement.eligible && entitlement.plan) {
    const comingBack = values.variants !== undefined ? incomingActiveVariants : existingActiveVariants;
    if (comingBack > 0) await assertVariantLimit(tx, storeId, entitlement.plan, product.id, comingBack, wording);
  }

  const existingById = new Map(existingVariants.map((variant) => [variant.id, variant] as const));
  const suppliedIds = (values.variants || []).flatMap((variant) => variant.id ? [variant.id] : []);
  if (new Set(suppliedIds).size !== suppliedIds.length || suppliedIds.some((id) => !existingById.has(id))) {
    throw new VendorProductPatchError("VARIANT_NOT_OWNED");
  }
  const existingImageMap = new Map<string, string[]>(existingVariants.map((variant) => [variant.id, variant.images || []]));
  if ((values.variants || []).some((variant) => variant.images.some((url) =>
    !input.isOwnedImage(storeId, url) && !(existingImageMap.get(variant.id ?? "") || []).includes(url)))) {
    throw new VendorProductPatchError("VARIANT_IMAGE_NOT_OWNED");
  }

  if (values.variants !== undefined) {
    await tx.productVariant.updateMany({
      where: { productId: product.id, ...(suppliedIds.length ? { id: { notIn: suppliedIds } } : {}) },
      data: { isActive: false },
    });
  }
  await tx.product.update({ where: { id: product.id }, data: productValues });
  // PRODUCT-LIFECYCLE-1: a seller's status change (editor select) is written to the audit log; the admin edit keeps
  // its own ADMIN_PRODUCT_UPDATE row and never changes the status here.
  if (input.actor !== "ADMIN" && product.status !== values.status) {
    await tx.auditLog.create({ data: { actorId: input.actorUserId, action: SELLER_PRODUCT_STATUS_AUDIT, entityType: "Product", entityId: product.id, metadata: { storeId, previousStatus: product.status, nextStatus: values.status } } });
  }
  for (const [index, variant] of (values.variants || []).entries()) {
    const quantity = variantStock[index];
    const variantValues = {
      name: variant.name,
      sku: variant.sku || null,
      options: variant.options as Prisma.InputJsonValue,
      isActive: variant.isActive,
      price: variant.price == null ? null : new Prisma.Decimal(variant.price),
      discountPrice: variant.discountPrice == null ? null : new Prisma.Decimal(variant.discountPrice),
      images: variant.images,
    };
    const current = variant.id
      ? await tx.productVariant.update({ where: { id: variant.id }, data: variantValues, include: { inventory: true } })
      : await tx.productVariant.create({ data: { productId: product.id, ...variantValues }, include: { inventory: true } });
    const inventory = current.inventory[0];
    if (inventory && quantity < inventory.reserved) throw new VendorProductPatchError("STOCK_BELOW_RESERVED");
    if (inventory) {
      const saved = await tx.inventory.update({ where: { id: inventory.id }, data: { quantity, lowStockThreshold: variant.lowStockThreshold } });
      if (saved.quantity !== inventory.quantity) await tx.inventoryAdjustment.create({ data: { inventoryId: inventory.id, actorUserId: input.actorUserId, delta: saved.quantity - inventory.quantity, previousQuantity: inventory.quantity, newQuantity: saved.quantity, reason: reasons.variantChanged } });
    } else {
      const saved = await tx.inventory.create({ data: { productId: product.id, variantId: current.id, quantity, lowStockThreshold: variant.lowStockThreshold } });
      if (saved.quantity > 0) await tx.inventoryAdjustment.create({ data: { inventoryId: saved.id, actorUserId: input.actorUserId, delta: saved.quantity, previousQuantity: 0, newQuantity: saved.quantity, reason: reasons.variantInitial } });
    }
  }

  if (changesPlainStock) {
    const { id, reserved, quantity: previous } = product.inventory.find((item) => item.variantId === null)!, quantity = values.quantity!;
    if (quantity < reserved) throw new VendorProductPatchError("STOCK_BELOW_RESERVED");
    if (quantity !== previous) {
      await tx.inventory.update({ where: { id }, data: { quantity } });
      await tx.inventoryAdjustment.create({ data: { inventoryId: id, actorUserId: input.actorUserId, delta: quantity - previous, previousQuantity: previous, newQuantity: quantity, reason: reasons.standardChanged } });
    }
  }
  if (values.variantsEnabled === false) {
    const existingStock = await tx.inventory.findFirst({ where: { productId: product.id, variantId: null } });
    const quantity = values.quantity ?? existingStock?.quantity ?? 0;
    const threshold = values.lowStockThreshold ?? existingStock?.lowStockThreshold ?? 5;
    if (existingStock && quantity < existingStock.reserved) throw new VendorProductPatchError("STOCK_BELOW_RESERVED");
    if (existingStock) {
      const saved = await tx.inventory.update({ where: { id: existingStock.id }, data: { quantity, lowStockThreshold: threshold } });
      if (saved.quantity !== existingStock.quantity) await tx.inventoryAdjustment.create({ data: { inventoryId: existingStock.id, actorUserId: input.actorUserId, delta: saved.quantity - existingStock.quantity, previousQuantity: existingStock.quantity, newQuantity: saved.quantity, reason: reasons.standardChanged } });
    } else {
      const saved = await tx.inventory.create({ data: { productId: product.id, quantity, lowStockThreshold: threshold } });
      if (saved.quantity > 0) await tx.inventoryAdjustment.create({ data: { inventoryId: saved.id, actorUserId: input.actorUserId, delta: saved.quantity, previousQuantity: 0, newQuantity: saved.quantity, reason: reasons.standardInitial } });
    }
  }

  const updated = await tx.product.findUnique({
    where: { id: product.id },
    include: { category: true, brand: true, variants: { include: { inventory: true } }, inventory: true },
  });
  if (!updated) throw new VendorProductPatchError("NOT_FOUND");
  // VARIANTS-FIX-1 F9 (owner D5): a seller save that switches variants off (box unticked, or a colour / size removed)
  // is written to the audit log (label T4). The admin edit has its own ADMIN_PRODUCT_UPDATE row with the same count.
  if (input.actor !== "ADMIN") {
    const wasActive = new Set(existingVariants.filter((variant) => variant.isActive).map((variant) => variant.id));
    const switchedOff = updated.variants.filter((variant) => wasActive.has(variant.id) && !variant.isActive).map((variant) => variant.id);
    if (switchedOff.length) {
      await tx.auditLog.create({ data: { actorId: input.actorUserId, action: SELLER_PRODUCT_VARIANTS_OFF, entityType: "Product", entityId: product.id, metadata: { storeId, switchedOff: switchedOff.length, variantIds: switchedOff, unticked: values.variantsEnabled === false } } });
    }
  }
  return updated;
}

export function runVendorProductPatch(
  database: VendorProductPatchDatabase,
  input: Parameters<typeof updateVendorProduct>[1],
) {
  return database.$transaction(
    (tx) => updateVendorProduct(tx, input),
    { isolationLevel: "Serializable" },
  );
}

/**
 * The store facts the seller activation rule (checkVendorProductActivation) reads, or null when the store is missing.
 * Moved unchanged out of updateVendorProduct (PRODUCT-LIFECYCLE-1) so lib/product-removal.ts uses the same rule.
 */
export async function loadVendorActivationStoreState(tx: Prisma.TransactionClient, storeId: string): Promise<StorePublicationState | null> {
  const store = await tx.store.findUnique({
    where: { id: storeId },
    select: {
      status: true,
      isActive: true,
      legalInfoApproved: true,
      adminManaged: true,
      city: { select: { isActive: true } },
      vendor: {
        select: {
          sellerType: true,
          legalName: true,
          voen: true,
          legalAddress: true,
          user: { select: { isActive: true } },
        },
      },
      subscription: {
        select: {
          status: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          plan: { select: { slug: true, isActive: true } },
        },
      },
      complimentaryEntitlements: activeComplimentaryEntitlementSelect,
    },
  });
  if (!store) return null;
  return {
    status: store.status,
    isActive: store.isActive,
    legalInfoApproved: store.legalInfoApproved,
    adminManaged: store.adminManaged,
    vendorActive: store.vendor.user.isActive,
    cityActive: store.city.isActive,
    sellerType: store.vendor.sellerType,
    legalName: store.vendor.legalName,
    voen: store.vendor.voen,
    legalAddress: store.vendor.legalAddress,
    subscriptionStatus: store.subscription?.status ?? null,
    planSlug: store.subscription?.plan.slug ?? null,
    planActive: store.subscription?.plan.isActive ?? false,
    periodStart: store.subscription?.currentPeriodStart ?? null,
    periodEnd: store.subscription?.currentPeriodEnd ?? null,
    complimentary: complimentaryFromRows(store.complimentaryEntitlements),
  };
}
