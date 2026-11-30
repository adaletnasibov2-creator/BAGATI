import type { Metadata } from "next";
import { CircleAlert } from "lucide-react";
import { PaymentReturnPage } from "@/components/payment-return-page";
import { PAYMENT_RETURN_TEXT } from "@/lib/payment-return-pages";

/**
 * EPOINT-C1: Epoint cabinet error link (fallback). Public, no personal data, reads nothing from the request (no order
 * id, no query, no body) and never says the payment failed for sure: only the signed callback or the status request
 * decides. noindex here and in the middleware header; Cache-Control no-store and the POST -> 303 come from middleware.ts.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: PAYMENT_RETURN_TEXT.error.title, robots: { index: false, follow: false } };

export default function PaymentErrorPage() {
  return <PaymentReturnPage kind="error" icon={<CircleAlert size={28} />} title={PAYMENT_RETURN_TEXT.error.title} body={PAYMENT_RETURN_TEXT.error.body} />;
}
