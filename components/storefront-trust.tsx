import { BadgeCheck, Truck } from "lucide-react";

/**
 * STORE-FRONT-1: the trust strip under the store header. Up to two cards, each only when the store has the fact
 * (lib/storefront-facts.ts): delivery (V1 / V2) and the verified seller's legal name (V9). Nothing at all when both are
 * empty. There is no returns card: the site has no return flow (owner rule; returns are handled in the store).
 * Two cards share the row from 640 px (two equal columns); one card takes the whole row; phones: one column.
 */
export type StorefrontTrustInfo = {
  delivery: string | null;
  verifiedSeller: string | null;
};

const card = "flex min-h-14 min-w-0 items-center gap-3 rounded-card border border-line bg-white px-4 py-3 text-sm text-fg-body";
const icon = "grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary-subtle text-primary";

export default function StorefrontTrust({ info }: { info: StorefrontTrustInfo }) {
  if (!info.delivery && !info.verifiedSeller) return null;
  const both = Boolean(info.delivery && info.verifiedSeller);
  return <ul data-store-trust="" className={`mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 ${both ? "sm:grid-cols-2" : ""}`}>
    {info.delivery && <li data-store-trust-delivery="" className={card}>
      <span aria-hidden="true" className={icon}><Truck size={17}/></span>
      <span className="min-w-0 break-words font-medium">{info.delivery}</span>
    </li>}
    {info.verifiedSeller && <li data-store-trust-seller="" className={card}>
      <span aria-hidden="true" className={icon}><BadgeCheck size={17}/></span>
      <span className="min-w-0 break-words">{info.verifiedSeller}</span>
    </li>}
  </ul>;
}
