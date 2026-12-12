/**
 * PRODUCT-LIFECYCLE-1: archive / activate / delete one or many products (owner-approved design, PRODUCT-LIFECYCLE-AUDIT-1
 * section 7). Shared by the seller route (POST /api/vendor/<store>/products/actions, own store only) and the admin
 * route (POST /api/admin/products/actions, any store).
 *
 * Rules:
 *   - "delete": a product with NO order line at all (any order status, also cancelled / expired: owner rule 2) is
 *     really deleted: its cart lines first (CartItem -> Product is RESTRICT), then the product (variants, stock, stock
 *     history, campaign links, home slot and reviews go by CASCADE; chats keep the thread without the product). A
 *     product with order lines is never deleted: it is ARCHIVED instead (hidden everywhere, history kept). Drafts too.
 *   - "archive": DRAFT / ACTIVE -> ARCHIVED.
 *   - "activate": DRAFT / ARCHIVED -> ACTIVE with the same checks as today (seller: seller terms + the seller
 *     activation rule; admin: the admin status-route rule), plus the plan's variant limit when leaving the archive (G3).
 *     The sell rule always sees the store's admin complimentary grant: lockStoreEntitlement and
 *     loadVendorActivationStoreState load it (complimentaryEntitlements), resolvePublicStoreEligibility reads it too.
 *   - Everything runs in ONE transaction. The products are locked FOR UPDATE in id order; "activate" first locks the
 *     stores FOR UPDATE in id order (same Store -> Product order as the edit paths). The checkout locks its stores FOR
 *     KEY SHARE and then its products FOR SHARE (app/api/orders/route.ts), so a checkout and a delete of the same
 *     product never overlap: the later one waits, then sees the other's result.
 *   - One audit row per changed product, in the same transaction.
 *   - Photo files of deleted products are removed only AFTER the commit, only this store's own keys on the active
 *     storage driver, only when no product, variant, store or site image still uses the URL, and a failed file delete
 *     never fails the product delete (owner rule 4).
 */
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getProductPublicationBlockers } from "@/lib/admin-store-product-publishing";
import { sizeCategorySelect } from "@/lib/size-requirement";
import { hasAcceptedCurrent } from "@/lib/legal-acceptance";
import { LEGAL_GATE_MESSAGES } from "@/lib/legal-gates";
import { PRODUCT_ACTION_MAX, PRODUCT_LIFECYCLE_AUDIT, type ProductActionName, type ProductActionSummary } from "@/lib/product-lifecycle-text";
import { resolvePublicStoreEligibility } from "@/lib/public-store-eligibility";
import {
  assertProductLimit,
  assertVariantLimit,
  EntitlementError,
  entitlementErrorMessage,
  lockStoreEntitlement,
  productLimitReachedMessage,
  sellerWording,
} from "@/lib/subscription-entitlements";
import { checkVendorProductActivation } from "@/lib/vendor-product-publication";
import { loadVendorActivationStoreState } from "@/lib/vendor-product-patch";

export type ProductActor = { kind: "ADMIN" | "SELLER"; userId: string };
export type ProductActionResult = "DELETED" | "ARCHIVED" | "ACTIVATED" | "UNCHANGED" | "NOT_FOUND" | "REFUSED";
export type ProductActionRow = { id: string; result: ProductActionResult; hadOrders?: boolean; reasons?: string[] };
export type ImageCandidate = { storeId: string; url: string };

/** Request body of both action routes. The 1..50 count is checked by `parseProductActionBody` (text T22). */
export const productActionBodySchema = z.object({
  action: z.enum(["archive", "activate", "delete"]),
  ids: z.array(z.string().trim().min(1).max(64)).min(1),
});

export type ProductActionBody = { action: ProductActionName; ids: string[] };

export function parseProductActionBody(body: unknown): { ok: true; value: ProductActionBody } | { ok: false; tooMany: boolean } {
  const parsed = productActionBodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, tooMany: false };
  const ids = [...new Set(parsed.data.ids)];
  if (ids.length > PRODUCT_ACTION_MAX) return { ok: false, tooMany: true };
  return { ok: true, value: { action: parsed.data.action, ids } };
}

/** Existing admin text, reused from the admin status route (app/api/admin/[...resource]/route.ts). */
const ADMIN_STORE_INELIGIBLE = "Məhsul yalnız təsdiqlənmiş, aktiv və satışa uyğun mağazada yayımlana bilər";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma transaction client or an in-memory fake.
type Tx = any;

const productDetailInclude = {
  // SIZE-1 S3: the size rule reads the category's tick and its parent's.
  category: { select: { isActive: true, ...sizeCategorySelect } },
  inventory: { select: { variantId: true, quantity: true, reserved: true } },
  variants: {
    select: {
      id: true, name: true, options: true, isActive: true, price: true, discountPrice: true, images: true,
      inventory: { select: { variantId: true, quantity: true, reserved: true } },
    },
  },
  _count: { select: { orderItems: true } },
} as const;

export function summarizeProductActions(rows: readonly ProductActionRow[]): ProductActionSummary {
  const summary: ProductActionSummary = { deleted: 0, archived: 0, activated: 0, unchanged: 0, notFound: 0, refused: 0 };
  for (const row of rows) {
    if (row.result === "DELETED") summary.deleted += 1;
    else if (row.result === "ARCHIVED") summary.archived += 1;
    else if (row.result === "ACTIVATED") summary.activated += 1;
    else if (row.result === "UNCHANGED") summary.unchanged += 1;
    else if (row.result === "NOT_FOUND") summary.notFound += 1;
    else summary.refused += 1;
  }
  return summary;
}

function auditRow(actor: ProductActor, action: string, productId: string, metadata: Record<string, unknown>) {
  return { data: { actorId: actor.userId, action, entityType: "Product", entityId: productId, metadata } };
}

/**
 * The whole action inside a caller-owned transaction (the routes use `runProductAction`; the integration test holds
 * the transaction open to race a checkout). `storeId` limits the products to one store (seller: always set).
 */
export async function runProductActionInTransaction(tx: Tx, input: {
  actor: ProductActor;
  action: ProductActionName;
  ids: readonly string[];
  storeId?: string;
  now?: Date;
}): Promise<{ rows: ProductActionRow[]; images: ImageCandidate[] }> {
  const now = input.now ?? new Date();
  const ids = [...new Set(input.ids)].sort();
  const found: Array<{ id: string; storeId: string }> = await tx.product.findMany({
    where: { id: { in: ids }, ...(input.storeId ? { storeId: input.storeId } : {}) },
    select: { id: true, storeId: true },
  });
  const storeIds = [...new Set(found.map((row) => row.storeId))].sort();
  const entitlements = new Map<string, Awaited<ReturnType<typeof lockStoreEntitlement>>>();
  // Activation counts the plan limits, so it locks each store first (as the edit paths do). Archive / delete lock only
  // the product rows: a checkout holds its stores FOR KEY SHARE, which a store FOR UPDATE would block (deadlock risk).
  if (input.action === "activate") {
    for (const storeId of storeIds) entitlements.set(storeId, await lockStoreEntitlement(tx, storeId));
  }
  const foundIds = found.map((row) => row.id).sort();
  if (foundIds.length) await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Product" WHERE "id" IN (${Prisma.join(foundIds)}) ORDER BY "id" FOR UPDATE`);
  const products = foundIds.length
    ? await tx.product.findMany({ where: { id: { in: foundIds }, ...(input.storeId ? { storeId: input.storeId } : {}) }, include: productDetailInclude })
    : [];
  const byId = new Map<string, Tx>(products.map((product: Tx) => [product.id, product]));

  const sellerTermsOk = input.action === "activate" && input.actor.kind === "SELLER"
    ? await hasAcceptedCurrent(tx, input.actor.userId, "SELLER_TERMS")
    : true;

  const rows: ProductActionRow[] = [];
  const images: ImageCandidate[] = [];
  for (const id of ids) {
    const product = byId.get(id);
    if (!product) { rows.push({ id, result: "NOT_FOUND" }); continue; }
    const orderLines = Number(product._count?.orderItems ?? 0);
    const admin = input.actor.kind === "ADMIN";

    if (input.action === "delete") {
      if (orderLines > 0) {
        // Owner rule 2: ordered once (any order status) = never deleted, archived instead.
        if (product.status !== "ARCHIVED") {
          await tx.product.updateMany({ where: { id, status: product.status }, data: { status: "ARCHIVED" } });
          await tx.auditLog.create(auditRow(input.actor, admin ? PRODUCT_LIFECYCLE_AUDIT.adminArchiveInstead : PRODUCT_LIFECYCLE_AUDIT.sellerArchive, id, {
            storeId: product.storeId, name: product.name, sku: product.sku, previousStatus: product.status, reason: "HAS_ORDERS", orderLines,
          }));
        }
        rows.push({ id, result: "ARCHIVED", hadOrders: true });
        continue;
      }
      const cart = await tx.cartItem.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } });
      const productImages: string[] = [...(product.images ?? []), ...(product.variants ?? []).flatMap((variant: Tx) => variant.images ?? [])];
      for (const url of new Set(productImages)) images.push({ storeId: product.storeId, url });
      await tx.auditLog.create(auditRow(input.actor, admin ? PRODUCT_LIFECYCLE_AUDIT.adminDelete : PRODUCT_LIFECYCLE_AUDIT.sellerDelete, id, {
        storeId: product.storeId, name: product.name, sku: product.sku, previousStatus: product.status,
        variants: (product.variants ?? []).length, cartLinesRemoved: cart.count, imageCount: new Set(productImages).size,
      }));
      rows.push({ id, result: "DELETED", hadOrders: false });
      continue;
    }

    if (input.action === "archive") {
      if (product.status === "ARCHIVED") { rows.push({ id, result: "UNCHANGED" }); continue; }
      await tx.product.updateMany({ where: { id, status: product.status }, data: { status: "ARCHIVED" } });
      await tx.auditLog.create(admin
        // The admin keeps the code the status route writes for the same change (label "Məhsul statusu: Arxivdə").
        ? auditRow(input.actor, "PRODUCT_ARCHIVED", id, { previousStatus: product.status, nextStatus: "ARCHIVED" })
        : auditRow(input.actor, PRODUCT_LIFECYCLE_AUDIT.sellerArchive, id, { storeId: product.storeId, previousStatus: product.status }));
      rows.push({ id, result: "ARCHIVED" });
      continue;
    }

    // activate
    if (product.status === "ACTIVE") { rows.push({ id, result: "UNCHANGED" }); continue; }
    const reasons = await activationRefusal(tx, { product, actor: input.actor, sellerTermsOk, entitlement: entitlements.get(product.storeId) ?? null, now });
    if (reasons.length) { rows.push({ id, result: "REFUSED", reasons }); continue; }
    await tx.product.updateMany({ where: { id, status: product.status }, data: { status: "ACTIVE" } });
    await tx.auditLog.create(admin
      ? auditRow(input.actor, "PRODUCT_ACTIVE", id, { previousStatus: product.status, nextStatus: "ACTIVE" })
      : auditRow(input.actor, PRODUCT_LIFECYCLE_AUDIT.sellerStatus, id, { storeId: product.storeId, previousStatus: product.status, nextStatus: "ACTIVE" }));
    rows.push({ id, result: "ACTIVATED" });
  }
  return { rows, images };
}

/** Why one product may not be activated now (existing texts), or [] when it may. */
async function activationRefusal(tx: Tx, input: {
  product: Tx;
  actor: ProductActor;
  sellerTermsOk: boolean;
  entitlement: Awaited<ReturnType<typeof lockStoreEntitlement>> | null;
  now: Date;
}): Promise<string[]> {
  const { product } = input;
  try {
    if (input.actor.kind === "SELLER") {
      if (!input.sellerTermsOk) return [LEGAL_GATE_MESSAGES.sellerTermsRequired];
      const store = await loadVendorActivationStoreState(tx, product.storeId);
      if (!store) return ["Mağaza tapılmadı."];
      const activeProductCount = await tx.product.count({ where: { storeId: product.storeId, status: "ACTIVE" } });
      const check = checkVendorProductActivation({ store, product, activeProductCount, now: input.now });
      if (!check.ok) return check.reason === "PRODUCT_LIMIT_REACHED" ? [productLimitReachedMessage(check.plan, check.hidePlanWording)] : check.blockers;
    } else {
      const blockers = getProductPublicationBlockers(product);
      if (blockers.length) return blockers;
      const eligible = await resolvePublicStoreEligibility([product.storeId], tx, input.now);
      if (!eligible.has(product.storeId)) return [ADMIN_STORE_INELIGIBLE];
      if (!input.entitlement?.eligible || !input.entitlement.plan) throw new EntitlementError("SUBSCRIPTION_REQUIRED", null);
      await assertProductLimit(tx, product.storeId, input.entitlement.plan);
    }
    // G3: leaving the archive counts the product's active variants again.
    const plan = input.entitlement?.plan;
    if (product.status === "ARCHIVED" && input.entitlement?.eligible && plan) {
      const comingBack = (product.variants ?? []).filter((variant: Tx) => variant.isActive).length;
      if (comingBack > 0) await assertVariantLimit(tx, product.storeId, plan, product.id, comingBack, input.actor.kind === "SELLER" ? sellerWording(input.entitlement) : undefined);
    }
    return [];
  } catch (error) {
    if (error instanceof EntitlementError) return [entitlementErrorMessage(error)];
    throw error;
  }
}

export type ProductActionDeps = {
  /** Runs the work in one database transaction (routes: prisma.$transaction with a 30 s timeout). */
  transaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  /** After-commit photo cleanup (owner rule 4). Never throws. */
  cleanupImages: (candidates: readonly ImageCandidate[]) => Promise<void>;
};

export async function runProductAction(deps: ProductActionDeps, input: Parameters<typeof runProductActionInTransaction>[1]) {
  const { rows, images } = await deps.transaction((tx) => runProductActionInTransaction(tx, input));
  if (images.length) {
    try { await deps.cleanupImages(images); } catch { /* owner rule 4: never fails the delete */ }
  }
  return { rows, summary: summarizeProductActions(rows) };
}

export type ImageCleanupDeps = {
  /** This store's own storage key for the URL, or null (lib/storage/store-assets.ts getOwnedStoreAssetKey). */
  keyFor: (storeId: string, url: string) => string | null;
  /** True when the URL's storage driver is the active one (a local URL is never deleted while S3 is active). */
  onActiveDriver: (storeId: string, url: string) => boolean;
  /** True when any product, variant, store or site image still uses the URL. */
  isReferenced: (storeId: string, url: string) => Promise<boolean>;
  deleteFile: (storeId: string, key: string) => Promise<void>;
  log: (event: string, detail: Record<string, unknown>) => void;
};

/** Deletes the now-unused photo files of deleted products. One failure is logged and the rest go on. */
export async function cleanupUnusedProductImages(candidates: readonly ImageCandidate[], deps: ImageCleanupDeps): Promise<{ deleted: number; kept: number; failed: number }> {
  const result = { deleted: 0, kept: 0, failed: 0 };
  const seen = new Set<string>();
  for (const { storeId, url } of candidates) {
    const marker = `${storeId}\n${url}`;
    if (seen.has(marker)) continue;
    seen.add(marker);
    const key = deps.keyFor(storeId, url);
    if (!key || !deps.onActiveDriver(storeId, url)) { result.kept += 1; continue; }
    try {
      if (await deps.isReferenced(storeId, url)) { result.kept += 1; continue; }
      await deps.deleteFile(storeId, key);
      result.deleted += 1;
    } catch (error) {
      result.failed += 1;
      deps.log("product_image_delete_failed", { storeId, name: error instanceof Error ? error.name : "UnknownError" });
    }
  }
  return result;
}
