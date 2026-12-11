import { notFound } from "next/navigation";
import VendorProductEditor from "@/components/vendor-product-editor";
import { SellerApiManualChangeNotice } from "@/components/seller-api-notice";
import { requireVendorStorePage } from "@/lib/vendor-area";

export default async function EditVendorProductPage({ params }: { params: Promise<{ storeId: string; productId: string }> }) {
  const { storeId, productId } = await params;
  if (!await requireVendorStorePage(storeId)) notFound();
  // SELLER-API-1 (N1): renders nothing unless the store has a live API key.
  return <><SellerApiManualChangeNotice storeId={storeId}/><VendorProductEditor storeId={storeId} productId={productId}/></>;
}
