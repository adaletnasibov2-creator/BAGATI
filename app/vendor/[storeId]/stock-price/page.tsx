/**
 * STOCK-PRICE-EXCEL-1: /vendor/{storeId}/stock-price, "Stok və qiymət yenilə". Exists for an approved store with the
 * bulk-import right (BASIC, PRO or the free grant), like its menu item; otherwise 404.
 */
import { notFound } from "next/navigation";
import { SellerApiManualChangeNotice } from "@/components/seller-api-notice";
import { VendorPageHeader } from "@/components/vendor-page-header";
import { VendorStockPrice } from "@/components/vendor-stock-price";
import { prisma } from "@/lib/prisma";
import { loadStockPriceOverview } from "@/lib/stock-price-batch";
import { STOCK_PRICE_TEXT as T } from "@/lib/stock-price-text";
import { getStoreEntitlements, hasFeature } from "@/lib/subscription-entitlements";
import { requireVendorStorePage } from "@/lib/vendor-area";

export const dynamic = "force-dynamic";

export default async function StockPricePage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const access = await requireVendorStorePage(storeId);
  if (!hasFeature(await getStoreEntitlements(access.storeId, prisma), "BULK_IMPORT")) notFound();
  const [overview, product] = await Promise.all([
    loadStockPriceOverview(prisma, access.storeId, new Date()),
    prisma.product.findFirst({ where: { storeId: access.storeId, status: { not: "ARCHIVED" } }, select: { id: true } }),
  ]);
  return <>
    <SellerApiManualChangeNotice storeId={access.storeId}/>
    <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-6" data-stock-price-page="">
      <VendorPageHeader title={T.title} description={T.intro}/>
      <VendorStockPrice storeId={access.storeId} initial={overview} hasProducts={product !== null}/>
    </div>
  </>;
}
