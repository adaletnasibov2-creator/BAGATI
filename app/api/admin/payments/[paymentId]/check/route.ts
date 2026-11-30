/** EPOINT-F: "Epoint-də yoxla" on /admin/payments (logic and checks in lib/admin-payments.ts). */
import { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { readEpointConfig } from "@/lib/payments/epoint-config";
import { checkRemotePayment } from "@/lib/order-expiry-runtime";
import { ADMIN_PAYMENT_CHECK_RATE_LIMIT, ADMIN_PAYMENT_STATUS_CHECKED, handleAdminPaymentCheck } from "@/lib/admin-payments";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ paymentId: string }> }) {
  const { paymentId } = await params;
  return handleAdminPaymentCheck(paymentId, {
    requireAdmin: () => requireRole("ADMIN"),
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-payment-check", adminId, request.headers, ADMIN_PAYMENT_CHECK_RATE_LIMIT),
    loadPayment: (id) => prisma.payment.findUnique({ where: { id }, select: { id: true, status: true, providerReference: true, storeOrderId: true } }),
    epointEnabled: () => readEpointConfig() !== null,
    checkRemote: (id) => checkRemotePayment(id),
    audit: async ({ actorId, paymentId: id, metadata }) => { await prisma.auditLog.create({ data: { actorId, action: ADMIN_PAYMENT_STATUS_CHECKED, entityType: "Payment", entityId: id, metadata } }); },
  });
}
