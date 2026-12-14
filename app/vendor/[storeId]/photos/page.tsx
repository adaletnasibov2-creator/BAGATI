/**
 * IMPORT-PHOTOS-2: /vendor/{storeId}/photos, "Şəkilləri əlavə et". For every store of the seller, like the photos on the
 * product page (no plan is needed to put photos on own products).
 */
import { VendorPageHeader } from "@/components/vendor-page-header";
import { VendorPhotoBatch } from "@/components/vendor-photo-batch";
import { PHOTO_BATCH_TEXT as T } from "@/lib/photo-batch-text";
import { prisma } from "@/lib/prisma";
import { requireVendorStorePage } from "@/lib/vendor-area";

export const dynamic = "force-dynamic";

export default async function PhotoBatchPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const access = await requireVendorStorePage(storeId);
  const product = await prisma.product.findFirst({ where: { storeId: access.storeId, status: { not: "ARCHIVED" } }, select: { id: true } });
  return <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-6" data-photo-batch-page="">
    <VendorPageHeader title={T.title} description={T.intro}/>
    <VendorPhotoBatch storeId={access.storeId} hasProducts={product !== null}/>
  </div>;
}
