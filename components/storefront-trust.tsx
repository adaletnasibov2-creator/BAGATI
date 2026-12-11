import Link from "next/link";
import { BadgeCheck, ChevronRight, RotateCcw, Truck } from "lucide-react";

/**
 * STORE-FRONT-1: the trust strip under the store header. Up to three cards, each only when the store has the fact
 * (lib/storefront-facts.ts): delivery (V1 / V2), the returns page link (V8), the verified seller's legal name (V9).
 * Nothing at all when all three are empty.
 */
export type StorefrontTrustInfo = {
  delivery: string | null;
  returnsHref: string | null;
  returnsLabel: string;
  verifiedSeller: string | null;
};

const card = "flex min-h-14 min-w-0 items-center gap-3 rounded-card border border-line bg-white px-4 py-3 text-sm text-fg-body";
const icon = "grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary-subtle text-primary";

export default function StorefrontTrust({ info }: { info: StorefrontTrustInfo }) {
  if (!info.delivery && !info.returnsHref && !info.verifiedSeller) return null;
  return <ul data-store-trust="" className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3">
    {info.delivery && <li data-store-trust-delivery="" className={card}>
      <span aria-hidden="true" className={icon}><Truck size={17}/></span>
      <span className="min-w-0 break-words font-medium">{info.delivery}</span>
    </li>}
    {info.returnsHref && <li className="min-w-0">
      <Link data-store-trust-returns="" href={info.returnsHref} className={`${card} font-medium text-primary transition-colors hover:border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus`}>
        <span aria-hidden="true" className={icon}><RotateCcw size={17}/></span>
        <span className="min-w-0 flex-1 break-words">{info.returnsLabel}</span>
        <ChevronRight size={16} aria-hidden="true" className="shrink-0"/>
      </Link>
    </li>}
    {info.verifiedSeller && <li data-store-trust-seller="" className={card}>
      <span aria-hidden="true" className={icon}><BadgeCheck size={17}/></span>
      <span className="min-w-0 break-words">{info.verifiedSeller}</span>
    </li>}
  </ul>;
}
