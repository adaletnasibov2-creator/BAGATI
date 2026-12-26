import { NextRequest, NextResponse } from "next/server";
import { bodyTooLargeResponse, JSON_BODY_LIMITS, readJsonCapped } from "@/lib/json-body";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { startStoreOrderEpointCheckout, startStoreOrderWalletCheckout } from "@/lib/payments/epoint-checkout";
import { consumePaymentRateLimit } from "@/lib/payments/epoint-rate-limit";
import { splitStartHttpStatus, STORE_ORDER_REQUIRED } from "@/lib/payments/epoint-split";

const schema = z.object({ orderId: z.string().min(1).max(80) });
// EPOINT-B3: {storeOrderId} starts the split payment of that ONE store order (goods only).
const storeOrderSchema = z.object({ storeOrderId: z.string().min(1).max(80) }).strict();
// APPLE-GOOGLE-PAY-1: the same payment with Apple Pay / Google Pay (off unless the server switch allows this customer).
const walletSchema = z.object({ storeOrderId: z.string().min(1).max(80), method: z.literal("wallet") }).strict();
const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const user = await requireRole("CUSTOMER");
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (!consumePaymentRateLimit(`initiate:${user.id}`, 10, 60_000)) return NextResponse.json({ error: "Çox sayda cəhd", code: "RATE_LIMITED" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  let raw: unknown;
  try { raw = await readJsonCapped(request, JSON_BODY_LIMITS.small); } catch (error) { return bodyTooLargeResponse(error) ?? NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const wallet = walletSchema.safeParse(raw);
  if (wallet.success) {
    const started = await startStoreOrderWalletCheckout(user, wallet.data.storeOrderId);
    if (!started.ok) return NextResponse.json({ code: started.code }, { status: splitStartHttpStatus(started.code), headers: NO_STORE });
    return NextResponse.json({ redirectUrl: started.redirectUrl }, { headers: NO_STORE });
  }
  const storeOrder = storeOrderSchema.safeParse(raw);
  if (storeOrder.success) {
    const started = await startStoreOrderEpointCheckout(user.id, storeOrder.data.storeOrderId);
    // Refusals of a store-order payment are codes only (the texts come with the pay buttons, task C2).
    if (!started.ok) return NextResponse.json({ code: started.code }, { status: splitStartHttpStatus(started.code), headers: NO_STORE });
    return NextResponse.json({ redirectUrl: started.redirectUrl }, { headers: NO_STORE });
  }
  // EPOINT-D: the old whole-order start ({orderId}) is gone. Every new order is paid per store order, so a body that
  // names only an order is refused with a stable code and nothing is started. Callback and reconcile still settle
  // older whole-order payments.
  if (schema.safeParse(raw).success) return NextResponse.json({ code: STORE_ORDER_REQUIRED }, { status: 400, headers: NO_STORE });
  return NextResponse.json({ error: "Sifariş identifikatoru yanlışdır" }, { status: 400 });
}
