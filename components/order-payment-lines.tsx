import { Badge } from "@/components/ui/badge";
import { StoreOrderPayButton } from "@/components/store-order-pay-button";
import { paymentStatusLabel } from "@/lib/order-status";
import { paymentStatusTone } from "@/lib/vendor-status-tone";
import { formatPrice } from "@/lib/price";

export type OrderPaymentLine = { payment: { id: string; status: string; amount: unknown; currency: string; storeOrderId: string | null }; storeName: string | null };

/**
 * The payment lines under "Ödəniş statusu" on the customer order page (moved here unchanged from the page, EPOINT-C2).
 * EPOINT-B2: one line per store order with its store name and that store's goods amount; an older order keeps its
 * single line without a name. EPOINT-C2: a line whose store order id is in `payableStoreOrderIds` (decided on the
 * server, lib/payments/store-order-pay.ts; empty while Epoint is off) also gets the pay button. With an empty list
 * the markup is exactly what the page rendered before.
 * EPOINT-HARDEN-1 (G7): `paidDetails` (payment id -> lines, lib/payment-paid-details.ts) adds the payment date and
 * Epoint's transaction under a paid store payment. Without an entry for a payment its markup is unchanged.
 * APPLE-GOOGLE-PAY-1: `wallet` (server decision, default off) adds the Apple Pay / Google Pay button to each pay button.
 */
export function OrderPaymentLines({ lines, payableStoreOrderIds, paidDetails = {}, wallet = false }: { lines: ReadonlyArray<OrderPaymentLine>; payableStoreOrderIds: ReadonlyArray<string>; paidDetails?: Readonly<Record<string, ReadonlyArray<string>>>; wallet?: boolean }) {
  return <>{lines.map(({payment,storeName})=><div key={payment.id} data-payment-line={storeName?"store":"order"} className="mt-3 flex flex-wrap items-center gap-2 text-sm text-fg-secondary">{storeName&&<span className="w-full font-medium text-fg">{storeName}</span>}<Badge tone={paymentStatusTone(payment.status)}>{paymentStatusLabel(payment.status)}</Badge>{payment.currency==="AZN"?formatPrice(payment.amount):`${Number(payment.amount).toFixed(2)} ${payment.currency}`}{payment.storeOrderId&&payableStoreOrderIds.includes(payment.storeOrderId)&&<StoreOrderPayButton storeOrderId={payment.storeOrderId} wallet={wallet}/>}{paidDetails[payment.id]?.map(line=><span key={line} data-payment-paid-detail="" className="w-full break-all text-xs text-fg-muted">{line}</span>)}</div>)}</>;
}
