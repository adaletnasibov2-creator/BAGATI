import { DELIVERY_TEXT } from "@/lib/delivery-text";

/** DELIVERY-OUT-OF-PAYMENT-1: delivery is never an amount here, so there is no prop for one. */
type CartSummaryProps = { subtotal: string; total: string; totalLabel?:string };
export function CartSummary({ subtotal, total, totalLabel="Cəmi" }: CartSummaryProps) { return <section className="mt-4 rounded-control border border-line bg-surface-page p-4"><h2 className="text-sm font-semibold text-fg">Sifariş xülasəsi</h2><dl className="mt-3 space-y-2.5 text-sm text-fg-secondary"><div className="flex justify-between gap-3"><dt>Ara cəm</dt><dd className="font-medium text-fg">{subtotal} ₼</dd></div><div className="flex justify-between gap-3"><dt>{DELIVERY_TEXT.summaryLabel}</dt><dd className="font-medium text-fg">{DELIVERY_TEXT.summaryValue}</dd></div><div className="flex justify-between gap-3 border-t border-line pt-3 text-base font-semibold text-fg"><dt>{totalLabel}</dt><dd>{total} ₼</dd></div></dl></section>; }
