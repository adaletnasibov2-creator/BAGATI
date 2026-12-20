import { DELIVERY_TEXT } from "@/lib/delivery-text";

/** DELIVERY-OUT-OF-PAYMENT-1: delivery is never an amount here, so there is no prop for one. */
type CartSummaryProps = { subtotal: string; total: string; totalLabel?:string };
export function CartSummary({ subtotal, total, totalLabel="Cəmi" }: CartSummaryProps) { return <section className="mt-3 border-t border-line pt-3"><h2 className="text-sm font-medium text-fg-secondary">Sifariş xülasəsi</h2><dl className="mt-2 space-y-2 text-sm tabular-nums text-fg-secondary"><div className="flex justify-between gap-3"><dt>Ara cəm</dt><dd className="font-medium text-fg">{subtotal} ₼</dd></div><div className="flex justify-between gap-3"><dt>{DELIVERY_TEXT.summaryLabel}</dt><dd className="font-medium text-fg">{DELIVERY_TEXT.summaryValue}</dd></div><div className="flex justify-between gap-3 border-t border-line pt-3 text-xl font-bold text-fg"><dt>{totalLabel}</dt><dd>{total} ₼</dd></div></dl></section>; }
