/**
 * PRODUCT-ENTRY-P2 (owner Q5): DELETE = "Bu idxalın qaralamalarını sil" for one of the seller's OWN import jobs.
 * Deletes at most MAX_BATCHES_PER_REQUEST batches (lib/catalog-import-undo.ts, each its own transaction) and answers
 * { deleted, remaining }; the wizard calls again while `remaining` > 0. Seller only (the admin import keeps no ids).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireStoreAccess } from "@/lib/auth";
import { countUndoableImportDrafts, undoImportDraftsBatch } from "@/lib/catalog-import-undo";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import type { ImageCandidate } from "@/lib/product-removal";
import { productActionRuntime } from "@/lib/product-actions-runtime";
import { invalidatePublicCategoryCache } from "@/lib/public-category-tree";
import { hasVendorProductStoreAccess } from "@/lib/vendor-product-patch";

export const dynamic = "force-dynamic";
const MAX_BATCHES_PER_REQUEST = 4;

export async function DELETE(request: NextRequest, context: { params: Promise<{ storeId: string; jobId: string }> }) {
  const crossSite = csrfRejection(request);
  if (crossSite) return crossSite;
  const { storeId, jobId } = await context.params;
  const access = await requireStoreAccess(storeId);
  if (!hasVendorProductStoreAccess(access)) return NextResponse.json({ error: "Mağazaya giriş icazəsi yoxdur" }, { status: 403 });

  let deleted = 0;
  const images: ImageCandidate[] = [];
  for (let batch = 0; batch < MAX_BATCHES_PER_REQUEST; batch++) {
    const result = await productActionRuntime.transaction((tx) => undoImportDraftsBatch(tx, { storeId: access.storeId, jobId, userId: access.user.id }));
    if (!result.found) return NextResponse.json({ error: "İdxal işi tapılmadı" }, { status: 404 });
    deleted += result.deleted;
    images.push(...result.images);
    if (!result.deleted) break;
  }
  if (images.length) {
    try { await productActionRuntime.cleanupImages(images); } catch { /* owner rule 4: a file never fails the delete */ }
  }
  if (deleted) invalidatePublicCategoryCache();
  const remaining = (await countUndoableImportDrafts(prisma, access.storeId, [jobId])).get(jobId) ?? 0;
  return NextResponse.json({ deleted, remaining }, { headers: { "Cache-Control": "no-store" } });
}
