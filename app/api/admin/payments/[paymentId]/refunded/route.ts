/**
 * EPOINT-F: "Geri ödənilib kimi qeyd et" on /admin/payments. RECORDS a refund the owner already made in the Epoint
 * cabinet: PAID -> REFUNDED in one locked transaction with an audit row. Never calls Epoint, never moves money
 * (logic and checks in lib/admin-payments.ts).
 */
import { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { ADMIN_PAYMENT_REFUND_MARK_RATE_LIMIT, handleAdminPaymentRefunded } from "@/lib/admin-payments";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ paymentId: string }> }) {
  const { paymentId } = await params;
  return handleAdminPaymentRefunded(paymentId, {
    requireAdmin: () => requireRole("ADMIN"),
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-payment-refunded", adminId, request.headers, ADMIN_PAYMENT_REFUND_MARK_RATE_LIMIT),
    readBody: () => readJsonCapped(request, JSON_BODY_LIMITS.small),
    transaction: (fn) => prisma.$transaction((tx) => fn(tx)),
  });
}
