import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui/button";
import { PAYMENT_RETURN_ORDERS_HREF, PAYMENT_RETURN_TEXT } from "@/lib/payment-return-pages";

/**
 * EPOINT-C1: shared body of /payment/success and /payment/error, inside the site layout (which already has <main>).
 * The same look as the status pages (components/status-page.tsx) without a kicker, so no text is shown besides the
 * approved title, body and button. Server-only markup: no hooks, no data, no order id, no payment state.
 */
export function PaymentReturnPage({ icon, title, body, kind }: { icon: ReactNode; title: string; body: string; kind: "success" | "error" }) {
  return <div data-payment-return={kind} className="grid min-h-[60vh] place-items-center bg-surface-page px-4 py-16 text-center">
    <div className="max-w-md">
      <span aria-hidden="true" className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-primary-subtle text-primary ring-1 ring-inset ring-brand-100">{icon}</span>
      <h1 className="mt-5 font-display text-h1 text-fg">{title}</h1>
      <p className="mt-3 text-body leading-7 text-fg-secondary">{body}</p>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        <ButtonLink href={PAYMENT_RETURN_ORDERS_HREF}>{PAYMENT_RETURN_TEXT.button}</ButtonLink>
      </div>
    </div>
  </div>;
}
