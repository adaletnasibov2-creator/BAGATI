/**
 * ADMIN-ORDER-DELETE-1: "Sifarişi sil" on the admin order page. Deletes ONE cancelled order that was never paid, for the
 * OWNER or a CEO with the orders "change" tick. Every rule is checked again inside one locked transaction (logic and
 * rules in lib/admin-order-delete.ts). Never calls Epoint, never changes stock.
 */
import { NextRequest } from "next/server";
import { requireStaff } from "@/lib/auth";
import { csrfRejection } from "@/lib/csrf";
import { prisma } from "@/lib/prisma";
import { allowAdminRequest } from "@/lib/admin-request-limit";
import { JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { ADMIN_ORDER_DELETE_RATE_LIMIT, handleAdminOrderDelete } from "@/lib/admin-order-delete";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  return handleAdminOrderDelete(orderId, {
    requireAdmin: () => requireStaff("orders", "change"),
    csrf: () => csrfRejection(request),
    allow: (adminId) => allowAdminRequest("admin-order-delete", adminId, request.headers, ADMIN_ORDER_DELETE_RATE_LIMIT),
    readBody: () => readJsonCapped(request, JSON_BODY_LIMITS.small),
    transaction: (fn) => prisma.$transaction((tx) => fn(tx)),
  });
}
