import type { Prisma } from "@prisma/client";
import { assertUniqueVariantCombinations } from "@/lib/product-variants";
import { missingSellerLegalFields, sellerRequirementLabels } from "@/lib/seller-legal-policy";
import { packageTierLabel } from "@/lib/subscription-plans";
import { PRODUCT_ENTRY_P2_TEXT } from "@/lib/product-entry-p2-text";
import { STORE_BLOCKER_TEXT } from "@/lib/store-blocker-text";
import { categoryRequiresSize, sizeCategorySelect, sizePublicationBlockers } from "@/lib/size-requirement";
import { unevenOptionErrors } from "@/lib/uneven-options";
import { VARIANTS_FIX_2_TEXT } from "@/lib/variants-fix-2-text";
import {
  planEntitlements,
  resolveStoreEntitlements,
  type ComplimentaryEntitlementState,
  type EntitlementPlan,
} from "@/lib/subscription-entitlements";

type StockRow = { variantId: string | null; quantity: number; reserved: number };
type ProductVariant = {
  id: string;
  name: string;
  options: unknown;
  isActive: boolean;
  price: number | string | { toString(): string } | null;
  discountPrice: number | string | { toString(): string } | null;
  inventory: StockRow[];
};

export type DraftProductCandidate = {
  id: string;
  name: string;
  description: string | null;
  price: number | string | { toString(): string };
  discountPrice: number | string | { toString(): string } | null;
  categoryId: string | null;
  /**
   * SIZE-1 S3: requiresSize + parent.requiresSize (lib/size-requirement.ts sizeCategorySelect) switch the size rule on.
   * Left out (old callers, tests) = false = the rule is off, exactly as before.
   */
  category: { isActive: boolean; requiresSize?: boolean; parent?: { requiresSize: boolean } | null } | null;
  /** PRODUCT-ENTRY-P2 H4: the product's own photos (the card and the list show the first one). */
  images: readonly string[];
  inventory: StockRow[];
  variants: ProductVariant[];
};

export type StorePublicationState = {
  status: string;
  isActive: boolean;
  legalInfoApproved: boolean;
  adminManaged: boolean;
  vendorActive: boolean;
  cityActive: boolean;
  sellerType: string | null;
  legalName: string | null;
  voen: string | null;
  legalAddress: string | null;
  subscriptionStatus: string | null;
  planSlug: string | null;
  planActive: boolean;
  periodStart: Date | null;
  periodEnd: Date | null;
  /** Unrevoked admin complimentary (free) grant, or null. Required so callers cannot forget it. */
  complimentary: ComplimentaryEntitlementState;
};

export type ProductPublicationResult = {
  totalDrafts: number;
  published: Array<{ id: string; name: string }>;
  skipped: Array<{ id: string; name: string; reasons: string[] }>;
};

const MAX_PRICE = 9_999_999_999.99;

function validPrice(value: unknown): number | null {
  const price = Number(value);
  return Number.isFinite(price) && price > 0 && price <= MAX_PRICE ? price : null;
}

export function getStorePublicationBlockers(store: StorePublicationState, now = new Date()): string[] {
  const blockers: string[] = [];
  if (store.status !== "ACTIVE") blockers.push(STORE_BLOCKER_TEXT.notApproved);
  if (!store.isActive) blockers.push(STORE_BLOCKER_TEXT.hidden);
  if (!store.vendorActive) blockers.push("Satıcı hesabı deaktivdir.");
  if (!store.cityActive) blockers.push("Mağazanın şəhəri deaktivdir.");

  const missing = missingSellerLegalFields({
    sellerType: store.sellerType,
    legalName: store.legalName,
    voen: store.voen,
    legalAddress: store.legalAddress,
  });
  if (missing.length) blockers.push(`Hüquqi məlumatlar tamamlanmayıb: ${missing.map((field) => sellerRequirementLabels[field]).join(", ")}.`);
  if (!store.legalInfoApproved) blockers.push(STORE_BLOCKER_TEXT.legalNotApproved);

  const entitlement = resolveStoreEntitlements({
    adminManaged: store.adminManaged,
    storeStatus: store.status,
    storeActive: store.isActive,
    vendorActive: store.vendorActive,
    cityActive: store.cityActive,
    subscriptionStatus: store.subscriptionStatus,
    planSlug: store.planSlug,
    planActive: store.planActive,
    periodStart: store.periodStart,
    periodEnd: store.periodEnd,
    complimentary: store.complimentary,
  }, now);
  if (!store.adminManaged && !entitlement.eligible) {
    blockers.push(STORE_BLOCKER_TEXT.planRequired);
  }
  return [...new Set(blockers)];
}

/**
 * Why a product cannot be published ([] = it can). PRODUCT-ENTRY-P2 H4 (owner Q3): publishing needs at least one
 * product photo (G4a), for every publish path: seller activate (one or many), seller create as active, admin status,
 * admin publish-drafts button, store activation and store approval. `requirePhoto: false` only for the check
 * after an admin EDIT of a product that is already active (that edit publishes nothing; an old active product without
 * a photo must stay editable).
 * SIZE-1 S3: in a category that needs a size (it or its parent ticked) every active variant needs a size, and a product
 * without active variants is refused (Z3 / Z4), on the same paths. `requireSize: false` only for that same admin edit
 * check of an already active product (old live products stay live and editable; they get a badge instead, S5).
 * VARIANTS-FIX-3 D: a product with nothing to sell (every stock on sale is 0) is refused with T4 on the same paths.
 * `requireStock: false` only for a product that is live already: when it sells out it stays live and editable.
 */
export function getProductPublicationBlockers(product: DraftProductCandidate, options: { requirePhoto?: boolean; requireSize?: boolean; requireStock?: boolean } = {}): string[] {
  const blockers: string[] = [];
  const name = product.name.trim();
  if (name.length < 2 || name.length > 160) blockers.push("Məhsul adı 2–160 simvol aralığında olmalıdır.");
  if (options.requirePhoto !== false && !product.images.some((url) => url.trim())) blockers.push(PRODUCT_ENTRY_P2_TEXT.photoRequired);
  if (product.description && product.description.length > 5000) blockers.push("Məhsul təsviri 5 000 simvoldan uzun ola bilməz.");

  const price = validPrice(product.price);
  if (price === null) blockers.push("Məhsulun qiyməti etibarlı, müsbət məbləğ olmalıdır.");
  const discount = product.discountPrice === null ? null : validPrice(product.discountPrice);
  if (product.discountPrice !== null && (discount === null || price === null || discount >= price)) {
    blockers.push("Endirimli qiymət etibarlı olmalı və əsas qiymətdən aşağı qalmalıdır.");
  }
  if (!product.categoryId) blockers.push("Məhsul üçün kateqoriya seçilməyib.");
  else if (!product.category?.isActive) blockers.push("Məhsulun kateqoriyası mövcud və aktiv deyil.");

  const activeVariants = product.variants.filter((variant) => variant.isActive);
  if (activeVariants.length) {
    for (const variant of activeVariants) {
      const options = variant.options;
      if (variant.name.trim().length < 1 || variant.name.length > 100
        || !options || typeof options !== "object" || Array.isArray(options)
        || !Object.keys(options).length) {
        blockers.push(`${variant.name || "Adsız variant"} üçün ad və xüsusiyyətlər tamamlanmayıb.`);
        continue;
      }
      const variantPrice = variant.price === null ? price : validPrice(variant.price);
      if (variantPrice === null) {
        blockers.push(`${variant.name} variantının qiyməti etibarlı, müsbət məbləğ olmalıdır.`);
      }
      // VARIANT-CHECK-1 B1: the same rule as the price (variantPriceInputs): a variant with its own price inherits no
      // product discount; without its own price it keeps the product discount.
      const inherited = variant.price === null ? discount : null;
      const variantDiscount = variant.discountPrice === null ? inherited : validPrice(variant.discountPrice);
      if (variant.discountPrice !== null && variantDiscount === null) {
        blockers.push(`${variant.name} variantının endirimli qiyməti etibarlı deyil.`);
      } else if (variantDiscount !== null && (variantPrice === null || variantDiscount >= variantPrice)) {
        blockers.push(`${variant.name} variantının endirimli qiyməti əsas qiymətdən aşağı olmalıdır.`);
      }
      if (!variant.inventory.some((row) => row.variantId === variant.id)) {
        blockers.push(`${variant.name} variantı üçün stok qeydi yoxdur.`);
      }
    }
    try {
      assertUniqueVariantCombinations(activeVariants.map((variant) => ({
        name: variant.name,
        options: variant.options as Record<string, unknown>,
      })));
    } catch {
      blockers.push("Aktiv variant kombinasiyaları təkrarlanır və ya düzgün formatda deyil.");
    }
  }
  let sizeBlockers: string[] = [];
  if (options.requireSize !== false && product.category) {
    const requiresSize = categoryRequiresSize({ requiresSize: product.category.requiresSize === true, parent: product.category.parent ?? null });
    sizeBlockers = sizePublicationBlockers({ requiresSize, variants: product.variants });
  }
  // VARIANTS-FIX-2: a colour without a size next to colours with sizes (T2), a size without a colour (T3). A size category's own
  // message (Z4) already names the options without a size.
  blockers.push(...(sizeBlockers.length ? sizeBlockers : unevenOptionErrors(activeVariants)));

  const stockRows = activeVariants.length
    ? activeVariants.flatMap((variant) => variant.inventory.filter((row) => row.variantId === variant.id))
    : product.inventory.filter((row) => row.variantId === null);
  if (!stockRows.length) blockers.push("Satış üçün stok qeydi mövcud deyil.");
  else if (options.requireStock !== false && stockRows.every((stock) => stock.quantity === 0)) blockers.push(VARIANTS_FIX_2_TEXT.publishWithoutStock);
  for (const stock of stockRows) {
    if (!Number.isInteger(stock.quantity) || stock.quantity < 0) {
      blockers.push("Stok miqdarı mənfi olmayan tam ədəd olmalıdır.");
    }
    if (!Number.isInteger(stock.reserved) || stock.reserved < 0 || stock.reserved > stock.quantity) {
      blockers.push("Rezerv edilmiş stok ümumi stokdan çox ola bilməz.");
    }
  }
  return [...new Set(blockers)];
}

/**
 * PLAN-LIMITS-1: interactive-transaction timeout for every transaction that calls `publishEligibleDraftProducts`
 * (admin store activation and admin store review). The function makes 2 queries per published draft; with the
 * BASIC 1 000 / PRO 3 000 limits that can exceed Prisma's default 5 s and roll the whole approval back.
 * Behaviour is unchanged: only the time limit is longer.
 */
export const DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS = 60_000;

export async function publishEligibleDraftProducts(
  tx: Prisma.TransactionClient,
  input: {
    storeId: string;
    actorId: string;
    plan: EntitlementPlan | null;
    storeBlockers: string[];
    reason?: string;
  },
): Promise<ProductPublicationResult> {
  await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "storeId" = ${input.storeId} AND "status" = 'DRAFT' ORDER BY "id" FOR UPDATE`;
  const drafts = await tx.product.findMany({
    where: { storeId: input.storeId, status: "DRAFT" },
    include: {
      category: { select: { isActive: true, ...sizeCategorySelect } },
      inventory: { select: { variantId: true, quantity: true, reserved: true } },
      variants: {
        select: {
          id: true, name: true, options: true, isActive: true, price: true, discountPrice: true,
          inventory: { select: { variantId: true, quantity: true, reserved: true } },
        },
      },
    },
    orderBy: { id: "asc" },
  });
  const result: ProductPublicationResult = { totalDrafts: drafts.length, published: [], skipped: [] };
  let activeCount = await tx.product.count({ where: { storeId: input.storeId, status: "ACTIVE" } });
  const productLimit = input.plan ? planEntitlements[input.plan].activeProducts : 0;

  for (const product of drafts) {
    const reasons = [...input.storeBlockers, ...getProductPublicationBlockers(product)];
    if (!reasons.length && (!input.plan || activeCount >= productLimit)) {
      reasons.push(input.plan
        ? `${packageTierLabel(input.plan)} paketinin ${productLimit} aktiv məhsul limiti dolub.`
        : "Məhsulu yayımlamaq üçün satışa uyğun Basic və ya Pro paketi tələb olunur.");
    }
    if (reasons.length) {
      result.skipped.push({ id: product.id, name: product.name, reasons: [...new Set(reasons)] });
      continue;
    }

    const changed = await tx.product.updateMany({
      where: { id: product.id, storeId: input.storeId, status: "DRAFT" },
      data: { status: "ACTIVE" },
    });
    if (changed.count !== 1) {
      result.skipped.push({
        id: product.id,
        name: product.name,
        reasons: ["Məhsul bu əməliyyat zamanı dəyişdirildi; yenidən yoxlayın."],
      });
      continue;
    }

    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        action: "ADMIN_STORE_AUTO_PUBLISH_PRODUCT",
        entityType: "Product",
        entityId: product.id,
        metadata: {
          storeId: input.storeId,
          previousStatus: "DRAFT",
          nextStatus: "ACTIVE",
          source: "STORE_ACTIVATION",
          reason: input.reason ?? null,
        },
      },
    });
    result.published.push({ id: product.id, name: product.name });
    activeCount++;
  }
  return result;
}
