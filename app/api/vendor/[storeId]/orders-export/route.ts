/**
 * PILOT-READY-1: GET /api/vendor/{storeId}/orders-export: this store's orders as CSV (the store's own seller only).
 * Rules and limits in lib/seller-orders-export.ts. Personal API path: middleware adds private, no-store.
 */
import { NextRequest } from "next/server";
import { currentUser, requireStoreAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { allowSellerOrdersExport, handleSellerOrdersExport, sellerOrdersExportArgs, type SellerExportOrder } from "@/lib/seller-orders-export";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return handleSellerOrdersExport({
    requireSeller: () => requireStoreAccess(storeId),
    signedIn: async () => Boolean(await currentUser()),
    allow: (userId) => allowSellerOrdersExport(userId, request.headers),
    readOrders: async (ownStoreId) => (await prisma.storeOrder.findMany(sellerOrdersExportArgs(ownStoreId))) as SellerExportOrder[],
  });
}
