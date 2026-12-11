import Link from "next/link";
import { BadgeCheck, CalendarDays, Clock, Mail, MapPin, MessageCircle, Store } from "lucide-react";
import StorefrontImage from "@/components/storefront-image";
import { getStorefrontTheme } from "@/lib/storefront-themes";
import { StoreHoursDot } from "@/components/store-hours-dot";
import { storeHoursLine, type StoreHours } from "@/lib/store-hours";

/**
 * Public store header. Deliberately has no email field: the store's email address must never reach
 * the browser. Buyers contact the store through WhatsApp, the phone link, or the message form.
 */
export type StorefrontBrand = {
  id: string;
  name: string;
  logoUrl: string | null;
  bannerUrl: string | null;
  theme: string;
  cityName: string;
  /** wa.me link, only when the stored phone normalizes to an Azerbaijani mobile number. */
  whatsappUrl: string | null;
  /** Admin-verified VÖEN (lib/voen-verification.ts). Without it no "verified" claim is shown. */
  sellerVerified: boolean;
  hasAbout: boolean;
  productCount: number;
  /** Logged-in customer with messaging ON: "Mağazaya yaz" opens a conversation. Otherwise the anonymous form (#store-message). */
  messageHref?: string | null;
  /** The store's own short description (shown at most 2 lines here; the full text is in "Mağaza haqqında"). */
  description?: string | null;
  /** The store's address with the city (lib/store-public-contact formatStoreAddress), only when the store has one. */
  address?: string | null;
  /** STORE-HOURS: the store's own valid hours (lib/store-hours storeHoursOf), else null: then no line and no dot. */
  hours?: StoreHours | null;
  /** STORE-FRONT-1 V3: "BAGATI-da {ay il}-dən" (lib/storefront-facts storeSinceLine), else null: no line. */
  since?: string | null;
};

// Green focus ring of the public design system (DESIGN-T7; gold on white was 2.57:1).
const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

export default function StorefrontBranding({ store }: { store: StorefrontBrand }) {
  const colors = getStorefrontTheme(store.theme);
  const initial = store.name.trim().slice(0, 1).toLocaleUpperCase("az-AZ") || "M";

  // One button, two targets: a conversation for a logged-in customer (messaging ON), otherwise the anonymous form.
  const messageButtonClass = `inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 whitespace-nowrap text-sm font-semibold sm:flex-none ${store.whatsappUrl ? "border bg-white" : "text-white shadow-sm"} ${focusRing}`;
  const messageButtonStyle = store.whatsappUrl ? { color: colors.accent, borderColor: colors.accent } : { backgroundColor: colors.accent };
  return <header id="top" className="overflow-hidden rounded-feature border border-line bg-white shadow-card">
    {/* Fixed aspect ratio: the cover never pushes or hides the content below it. STORE-BANNER-FIT-1: 4:1 from 640 px up
        (exactly the 2000 x 500 banner the crop tool makes) and 3:1 on phones (the middle 75 % of it). */}
    <div className="relative isolate aspect-[3/1] w-full overflow-hidden sm:aspect-[4/1]" style={{ backgroundColor: colors.accentSoft }}>
      {store.bannerUrl
        ? <StorefrontImage src={store.bannerUrl} alt={`${store.name} mağazasının örtük şəkli`} className="absolute inset-0 h-full w-full object-cover" fill sizes="(max-width: 1280px) 100vw, 1280px" priority fallback={<CoverFallback accent={colors.accent} highlight={colors.highlight}/>}/>
        : <CoverFallback accent={colors.accent} highlight={colors.highlight}/>}
      {store.bannerUrl && <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-[#122E2E]/30 via-transparent to-transparent"/>}
    </div>

    <div className="px-4 pb-4 sm:px-8 sm:pb-6">
      {/* The row wraps when the name column would get narrower than 18rem (768 px with two buttons), so a font swap of the
          name cannot re-wrap it and move the page (DESIGN-T7 CLS check). */}
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-6 lg:flex-nowrap">
        {/* Only the logo overlaps the cover; the name block stays in normal flow, so it is never clipped. */}
        <div className="relative -mt-10 h-20 w-20 shrink-0 overflow-hidden rounded-card border-4 border-white bg-surface-page shadow-card sm:-mt-14 sm:h-28 sm:w-28">
          <StorefrontImage
            src={store.logoUrl}
            alt={`${store.name} loqosu`}
            className="h-full w-full object-contain p-2"
            fallback={<span className="grid h-full w-full place-items-center text-3xl font-semibold" style={{ color: colors.accent, backgroundColor: colors.accentSoft }}>{initial}</span>}
          />
        </div>
        <div className="min-w-0 flex-1 sm:min-w-[18rem] sm:pt-4">
          {/* STORE-HOURS: the dot sits next to the name, outside the h1 (the heading stays the store name only). */}
          <div className="flex items-center gap-2.5">
            <h1 className="min-w-0 break-words font-display text-h1 text-fg">{store.name}</h1>
            {store.hours && <StoreHoursDot openingTime={store.hours.openingTime} closingTime={store.hours.closingTime}/>}
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-secondary">
            {store.sellerVerified && <>
              <span data-seller-verified className="inline-flex items-center gap-1.5 font-medium" style={{ color: colors.accent }}><BadgeCheck size={16} aria-hidden="true"/>Təsdiqlənmiş satıcı</span>
              <span aria-hidden="true" className="text-line">•</span>
            </>}
            <span className="inline-flex items-center gap-1.5"><MapPin size={15} aria-hidden="true"/>{store.address || store.cityName}</span>
            {/* Static text from the server (the same at every minute, so cache-safe); the dot above is decided in the browser. */}
            {store.hours && <>
              <span aria-hidden="true" className="text-line">•</span>
              <span data-store-hours-line="" className="inline-flex items-center gap-1.5"><Clock size={15} aria-hidden="true"/>{storeHoursLine(store.hours)}</span>
            </>}
            {store.since && <>
              <span aria-hidden="true" className="text-line">•</span>
              <span data-store-since="" className="inline-flex items-center gap-1.5"><CalendarDays size={15} aria-hidden="true"/>{store.since}</span>
            </>}
          </p>
          {store.description && <p data-store-short-description="" className="mt-2 line-clamp-2 max-w-2xl break-words text-sm leading-6 text-fg-secondary">{store.description}</p>}
        </div>
        <div className="flex flex-wrap gap-2 sm:shrink-0 sm:pt-4">
          {store.whatsappUrl && <a href={store.whatsappUrl} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 whitespace-nowrap text-sm font-semibold text-white shadow-sm sm:flex-none ${focusRing}`} style={{ backgroundColor: colors.accent }}><MessageCircle size={16} aria-hidden="true"/>WhatsApp ilə yaz</a>}
          {store.messageHref
            ? <a href={store.messageHref} className={messageButtonClass} style={messageButtonStyle}><Mail size={16} aria-hidden="true"/>Mağazaya yaz</a>
            : <a href="#store-message" className={messageButtonClass} style={messageButtonStyle}><Mail size={16} aria-hidden="true"/>Mesaj yaz</a>}
        </div>
      </div>

      <nav aria-label="Mağaza bölmələri" className="mt-4 flex gap-1 overflow-x-auto border-t border-line pt-2 text-sm font-medium sm:gap-2">
        <a href="#store-products" className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 hover:bg-primary-subtle ${focusRing}`} style={{ color: colors.accent }}>Məhsullar <span className="rounded-full bg-primary-tint px-2 py-0.5 text-xs font-semibold text-primary">{store.productCount}</span></a>
        {store.hasAbout && <a href="#store-about" className={`inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-fg-secondary hover:bg-primary-subtle hover:text-fg ${focusRing}`}>Haqqında</a>}
        <a href="#store-contact" className={`inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-fg-secondary hover:bg-primary-subtle hover:text-fg ${focusRing}`}>Əlaqə</a>
        <Link href="/stores" className={`ml-auto hidden min-h-11 shrink-0 items-center sm:inline-flex rounded-lg px-3 text-fg-secondary hover:bg-primary-subtle hover:text-fg ${focusRing}`}>Bütün mağazalar</Link>
      </nav>
    </div>
  </header>;
}

function CoverFallback({ accent, highlight }: { accent: string; highlight: string }) {
  return <div aria-hidden="true" className="absolute inset-0 overflow-hidden bg-gradient-to-br from-[#dce8df] via-[#eef1e8] to-[#f2ead8]">
    <div className="absolute -right-10 -top-24 h-64 w-64 rounded-full border-[36px] opacity-30" style={{ borderColor: highlight }}/>
    <div className="absolute -bottom-24 left-[30%] h-48 w-48 rounded-full opacity-20" style={{ backgroundColor: accent }}/>
    <div className="absolute right-4 top-4 flex items-center gap-2 text-[11px] font-semibold tracking-[.18em] sm:right-8 sm:top-6" style={{ color: accent }}><Store size={14}/> BAGATI MAĞAZASI</div>
  </div>;
}
