import { BadgeCheck, Truck } from "lucide-react";
import { DELIVERY_TEXT } from "@/lib/delivery-text";

/**
 * STORE-FRONT-1: the trust strip under the store header. Delivery (DELIVERY-OUT-OF-PAYMENT-1): always there, the store's
 * rule when it has one and the owner's sentence that delivery is not part of the payment. The verified seller's legal name
 * (V9, lib/storefront-facts.ts) only when the store has it. There is no returns card: the site has no return flow (owner rule; returns are handled in the store).
 * Two cards share the row from 640 px (two equal columns); one card takes the whole row; phones: one column.
 */
export type StorefrontTrustInfo = {
  /** The store's delivery rule as text (lib/delivery-text.ts), or null when it has none. */
  deliveryRule: string | null;
  verifiedSeller: string | null;
};

const card = "flex min-h-14 min-w-0 items-center gap-3 rounded-card border border-line bg-white px-4 py-3 text-sm text-fg-body";
const icon = "grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary-subtle text-primary";

export default function StorefrontTrust({ info }: { info: StorefrontTrustInfo }) {
  return <ul data-store-trust="" className={`mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 ${info.verifiedSeller ? "sm:grid-cols-2" : ""}`}>
    <li data-store-trust-delivery="" className={card}>
      <span aria-hidden="true" className={icon}><Truck size={17}/></span>
      <span className="min-w-0 break-words">{info.deliveryRule && <span data-delivery-rule="" className="block font-medium">{info.deliveryRule}</span>}<span data-delivery-notice="" className={info.deliveryRule ? "mt-1 block text-xs leading-5 text-fg-muted" : "block"}>{DELIVERY_TEXT.notice}</span></span>
    </li>
    {info.verifiedSeller && <li data-store-trust-seller="" className={card}>
      <span aria-hidden="true" className={icon}><BadgeCheck size={17}/></span>
      <span className="min-w-0 break-words">{info.verifiedSeller}</span>
    </li>}
  </ul>;
}
