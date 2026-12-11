/**
 * SELLER-API-1 Stage B: notice N1 on the seller's stock, product list, bulk import and product form screens — ONLY
 * while the store has a live API key (not revoked, not expired). Otherwise it renders nothing, so those screens are
 * exactly as before. Server component; a failed check also renders nothing.
 */
import { prisma } from "@/lib/prisma";
import { hasLiveSellerApiKey } from "@/lib/seller-api-panel";
import { SELLER_API_TEXT } from "@/lib/seller-api-text";

export const SELLER_API_NOTICE_SECTIONS = ["inventory", "products", "imports"] as const;

export async function SellerApiManualChangeNotice({ storeId }: { storeId: string }) {
  const live = await hasLiveSellerApiKey(prisma, storeId).catch(() => false);
  if (!live) return null;
  return <p role="note" className="mx-auto mb-4 max-w-[1200px] rounded-control border border-gold-200 bg-gold-100 px-4 py-3 text-sm font-medium text-gold-700" data-seller-api-notice>
    {SELLER_API_TEXT.manualChangeNotice}
  </p>;
}
