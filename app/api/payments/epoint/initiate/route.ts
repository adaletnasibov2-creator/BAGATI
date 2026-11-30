import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { startEpointCheckout, startStoreOrderEpointCheckout } from "@/lib/payments/epoint-checkout";
import { consumePaymentRateLimit } from "@/lib/payments/epoint-rate-limit";
import { splitStartHttpStatus } from "@/lib/payments/epoint-split";

const schema = z.object({ orderId: z.string().min(1).max(80) });
// EPOINT-B3: {storeOrderId} starts the split payment of that ONE store order (goods only).
const storeOrderSchema = z.object({ storeOrderId: z.string().min(1).max(80) }).strict();
const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const user = await requireRole("CUSTOMER");
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (!consumePaymentRateLimit(`initiate:${user.id}`, 10, 60_000)) return NextResponse.json({ error: "Çox sayda cəhd", code: "RATE_LIMITED" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  let raw: unknown;
  try { raw = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const storeOrder = storeOrderSchema.safeParse(raw);
  if (storeOrder.success) {
    const started = await startStoreOrderEpointCheckout(user.id, storeOrder.data.storeOrderId);
    // Refusals of a store-order payment are codes only (the texts come with the pay buttons, task C2).
    if (!started.ok) return NextResponse.json({ code: started.code }, { status: splitStartHttpStatus(started.code), headers: NO_STORE });
    return NextResponse.json({ redirectUrl: started.redirectUrl }, { headers: NO_STORE });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "Sifariş identifikatoru yanlışdır" }, { status: 400 });
  const result = await startEpointCheckout(user.id, parsed.data.orderId);
  if (!result.ok) {
    const status = result.code === "ORDER_NOT_FOUND" ? 404 : result.code === "EPOINT_NOT_CONFIGURED" ? 503 : result.code === "ALREADY_PAID" || result.code === "ALREADY_STARTED" || result.code === "ORDER_CANCELLED" ? 409 : 422;
    return NextResponse.json({ error: result.code === "ORDER_CANCELLED" ? "Ləğv edilmiş sifariş üçün ödəniş başladıla bilməz" : "Ödəniş başladılmadı", code: result.code }, { status, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ redirectUrl: result.redirectUrl }, { headers: { "Cache-Control": "no-store" } });
}
