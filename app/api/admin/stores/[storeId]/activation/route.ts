import { NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { adminStoreVisibilityMutation, type StoreWorkflowStatus } from "@/lib/store-visibility";
import { DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS, getStorePublicationBlockers, publishEligibleDraftProducts } from "@/lib/admin-store-product-publishing";
import { activeComplimentaryEntitlementSelect, complimentaryFromRows, resolveStoreEntitlements } from "@/lib/subscription-entitlements";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";
import { publishDraftsAuditData } from "@/lib/admin-store-publish-drafts";

const requestSchema = z.object({ isActive: z.boolean(), reason: z.string().trim().min(3).max(500) });

export async function PATCH(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  const admin = await requireStaff("stores", "change");
  if (!admin) return NextResponse.json({ error: "İcazə yoxdur" }, { status: 403 });

  const { storeId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(storeId)) {
    return NextResponse.json({ error: "Mağaza identifikatoru yanlışdır" }, { status: 422 });
  }

  let body: unknown;
  try {
    body = await readJsonCapped(request, JSON_BODY_LIMITS.medium);
  } catch (error) {
    return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Sorğu məlumatı yanlışdır" }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Aktivlik statusunu yoxlayın" }, { status: 422 });

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
      const store = await tx.store.findUnique({
        where: { id: storeId },
        select: {
          id: true,
          status: true,
          isActive: true,
          legalInfoApproved: true,
          adminManaged: true,
          vendor: {
            select: {
              sellerType: true,
              legalName: true,
              voen: true,
              legalAddress: true,
              user: { select: { isActive: true } },
            },
          },
          city: { select: { isActive: true } },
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
      if (!store) return { kind: "NOT_FOUND" as const };
      const visibilityUpdate = adminStoreVisibilityMutation(store.status as StoreWorkflowStatus, parsed.data.isActive);
      if (!visibilityUpdate) return { kind: "NOT_APPROVED" as const, status: store.status };
      if (store.isActive === visibilityUpdate.isActive) {
        if (!parsed.data.isActive) return { kind: "UNCHANGED" as const, isActive: store.isActive };
      }

      const changedVisibility = store.isActive !== visibilityUpdate.isActive;
      if (changedVisibility) {
        await tx.store.update({ where: { id: store.id }, data: visibilityUpdate, select: { id: true } });
        await tx.auditLog.create({
          data: {
            actorId: admin.id,
            action: parsed.data.isActive ? "STORE_ACTIVATE" : "STORE_DEACTIVATE",
            entityType: "Store",
            entityId: store.id,
            metadata: {
              previousStatus: store.status,
              nextStatus: store.status,
              previousIsActive: store.isActive,
              nextIsActive: visibilityUpdate.isActive,
              reason: parsed.data.reason || null,
              legalInfoApproved: store.legalInfoApproved,
              adminManaged: store.adminManaged,
              subscriptionStatus: store.subscription?.status ?? null,
              eligibleDraftPublicationAttempted: parsed.data.isActive,
            },
          },
        });
      }

      const publicationState = {
        status: store.status,
        isActive: visibilityUpdate.isActive,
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
      const storeBlockers = getStorePublicationBlockers(publicationState);
      const entitlement = resolveStoreEntitlements({
        adminManaged: publicationState.adminManaged,
        storeStatus: publicationState.status,
        storeActive: publicationState.isActive,
        vendorActive: publicationState.vendorActive,
        cityActive: publicationState.cityActive,
        subscriptionStatus: publicationState.subscriptionStatus,
        planSlug: publicationState.planSlug,
        planActive: publicationState.planActive,
        periodStart: publicationState.periodStart,
        periodEnd: publicationState.periodEnd,
        complimentary: publicationState.complimentary,
      });
      const products = parsed.data.isActive
        ? await publishEligibleDraftProducts(tx, {
          storeId: store.id,
          actorId: admin.id,
          plan: storeBlockers.length ? null : entitlement.plan,
          storeBlockers,
          reason: parsed.data.reason,
        })
        : null;
      // ADMIN-ACTIONS-FIX-1 (F10): "Uyğun qaralama məhsulları yoxla və yayımla" on an already visible store records the
      // run with the same store-level action as "Hazır qaralamaları yayımla" (a visibility change has its own row).
      if (products && !changedVisibility) {
        await tx.auditLog.create({ data: publishDraftsAuditData({ adminId: admin.id, storeId: store.id, products, plan: storeBlockers.length ? null : entitlement.plan, storeBlocked: storeBlockers.length > 0, reason: parsed.data.reason || null }) });
      }
      return {
        kind: changedVisibility ? "UPDATED" as const : "UNCHANGED" as const,
        isActive: visibilityUpdate.isActive,
        status: store.status,
        products,
        storeBlockers,
      };
    }, { timeout: DRAFT_PUBLISH_TRANSACTION_TIMEOUT_MS });

    if (result.kind === "NOT_FOUND") return NextResponse.json({ error: "Mağaza tapılmadı" }, { status: 404 });
    if (result.kind === "NOT_APPROVED") return NextResponse.json({ error: "İctimai görünürlükdən əvvəl mağaza admin yoxlamasından keçməli və ACTIVE statusu almalıdır." }, { status: 409 });
    if (result.kind === "UNCHANGED" && !result.products) return NextResponse.json({ item: { isActive: result.isActive }, message: "Mağaza statusu dəyişməyib." });
    // Store visibility and published drafts both change the public category counts.
    invalidatePublicCategoryCache();
    const published = result.products?.published.length ?? 0;
    const skipped = result.products?.skipped.length ?? 0;
    return NextResponse.json({
      item: { isActive: result.isActive, status: result.status },
      message: result.isActive
        ? `Mağazanın ictimai görünürlüyü aktivdir. ${published} qaralama məhsul yayımlandı; ${skipped} məhsul səbəblərinə görə qaralama qaldı.`
        : "Mağazanın ictimai görünürlüyü deaktiv edildi.",
      products: result.products,
      activationBlockers: result.storeBlockers,
    });
  } catch {
    return NextResponse.json({ error: "Mağazanın statusunu saxlamaq mümkün olmadı." }, { status: 500 });
  }
}
