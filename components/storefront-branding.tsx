import Link from "next/link";
import { preload } from "react-dom";
import { BadgeCheck, CalendarDays, Clock, Globe, Mail, MapPin, MapPinned, Phone } from "lucide-react";
import { FacebookMark, InstagramMark, TikTokMark, WhatsAppMark } from "@/components/brand-icons";
import { StoreShareButton } from "@/components/store-share-button";
import { STOREFRONT_TEXT } from "@/lib/storefront-text";
import StorefrontImage from "@/components/storefront-image";
import StoreCoverImage from "@/components/store-cover-image";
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
  /** STORE-FRONT-1 V3: "BAGATI-da: {ay il}" (lib/storefront-facts storeSinceLine), else null: no line. */
  since?: string | null;
  /** STORE-FRONT-1 action bar: tel: link of the public number (buildTelHref), else null: no "Zəng et" button. */
  telHref?: string | null;
  /** STORE-FRONT-1 action bar: the same map link as the contact card, else null: no map button. */
  mapLink?: string | null;
  /** STORE-FRONT-1 action bar: canonical store URL for "Paylaş" (null: the browser's own address is shared). */
  shareUrl?: string | null;
  /** STORE-FRONT-1 commit 7: the store's own social links (lib/store-social-links publicStoreSocialLinks); each icon
   *  only when its link is filled and allowed. */
  social?: { instagram: string | null; facebook: string | null; tiktok: string | null; website: string | null } | null;
};

const SOCIAL_ICONS = [
  ["instagram", InstagramMark],
  ["facebook", FacebookMark],
  ["tiktok", TikTokMark],
  ["website", ({ size }: { size?: number }) => <Globe size={size} aria-hidden="true"/>],
] as const;

// Green focus ring of the public design system (DESIGN-T7; gold on white was 2.57:1).
const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
// STORE-FRONT-1: 44 px round icon buttons of the action bar (same look as the product page share and heart buttons).
const iconButton = "grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-white text-icon transition-colors hover:border-brand-300 hover:bg-brand-50";

export default function StorefrontBranding({ store }: { store: StorefrontBrand }) {
  // STORE-COVER-1: the cover is the page's largest picture; start it early (the plain <img> has no next/image preload).
  if (store.bannerUrl) preload(store.bannerUrl, { as: "image", fetchPriority: "high" });
  const colors = getStorefrontTheme(store.theme);
  const initial = store.name.trim().slice(0, 1).toLocaleUpperCase("az-AZ") || "M";

  // One button, two targets: a conversation for a logged-in customer (messaging ON), otherwise the anonymous form.
  const messageButtonClass = `inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 whitespace-nowrap text-sm font-semibold sm:flex-none ${store.whatsappUrl ? "border bg-white" : "text-white"} ${focusRing}`;
  const messageButtonStyle = store.whatsappUrl ? { color: colors.accent, borderColor: colors.accent } : { backgroundColor: colors.accent };
  return <header id="top" className="border-b border-line bg-white">
    {/* Fixed aspect ratio: the cover never pushes or hides the content below it. STORE-COVER-1: 2.4:1 from 640 px up
        (exactly the 2400 x 1000 picture the crop tool makes), never higher than 520 px (so the store name stays on the
        first screen of a small laptop), and 16:10 on phones (the middle 2/3 of it). Old wide covers are shown whole on a
        blurred copy (components/store-cover-image.tsx). DESIGN-PRO-1 phase 4: without a banner the coloured cover is only half as tall. */}
    <div data-store-cover="" className={`relative isolate w-full overflow-hidden rounded-card sm:rounded-feature ${store.bannerUrl ? "aspect-[16/10] sm:aspect-[12/5] sm:max-h-[520px]" : "aspect-[4/1] sm:aspect-[8/1]"}`} style={{ backgroundColor: colors.accentSoft }}>
      {store.bannerUrl
        ? <StoreCoverImage src={store.bannerUrl} alt={`${store.name} mağazasının örtük şəkli`} phoneRules priority fallback={<CoverFallback accent={colors.accent} highlight={colors.highlight} initial={initial}/>}/>
        : <CoverFallback accent={colors.accent} highlight={colors.highlight} initial={initial}/>}
      {store.bannerUrl && <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-[#122E2E]/30 via-transparent to-transparent"/>}
    </div>

    <div className="px-1 sm:px-6">
      {/* The row wraps when the name column would get narrower than 18rem (768 px with two buttons), so a font swap of the
          name cannot re-wrap it and move the page (DESIGN-T7 CLS check). */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-5 xl:flex-nowrap">
        {/* Only the logo overlaps the cover; the name block stays in normal flow, so it is never clipped. */}
        <div className="relative -mt-10 h-20 w-20 shrink-0 overflow-hidden rounded-card border-4 border-white bg-white ring-1 ring-line sm:-mt-12 sm:h-28 sm:w-28">
          <StorefrontImage
            src={store.logoUrl}
            alt={`${store.name} loqosu`}
            className="h-full w-full object-contain p-1.5"
            fallback={<span className="grid h-full w-full place-items-center text-3xl font-semibold" style={{ color: colors.accent, backgroundColor: colors.accentSoft }}>{initial}</span>}
          />
        </div>
        <div className="min-w-0 flex-1 sm:min-w-[18rem] sm:pt-3">
          {/* STORE-HOURS: the dot sits next to the name, outside the h1 (the heading stays the store name only). */}
          <div className="flex items-center gap-2.5">
            <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-fg lg:text-[1.75rem] [overflow-wrap:anywhere]">{store.name}</h1>
            {store.hours && <StoreHoursDot openingTime={store.hours.openingTime} closingTime={store.hours.closingTime}/>}
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-fg-secondary">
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
          {store.description && <p data-store-short-description="" className="mt-1.5 line-clamp-2 max-w-2xl break-words text-sm text-fg-secondary">{store.description}</p>}
        </div>
        {/* STORE-FRONT-1 action bar: WhatsApp (local brand mark) and the message button, then 44 px icon buttons for
            the phone, the map and sharing; each only when the store has it. The icon group wraps as one row. */}
        <div data-store-actions="" className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:pt-3">
          {store.whatsappUrl && <a href={store.whatsappUrl} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 whitespace-nowrap text-sm font-semibold text-white sm:flex-none ${focusRing}`} style={{ backgroundColor: colors.accent }}><span className="grid h-6 w-6 place-items-center rounded-full bg-white"><WhatsAppMark size={18}/></span>{STOREFRONT_TEXT.whatsapp}</a>}
          {store.messageHref
            ? <a href={store.messageHref} className={messageButtonClass} style={messageButtonStyle}><Mail size={16} aria-hidden="true"/>Mağazaya yaz</a>
            : <a href="#store-message" className={messageButtonClass} style={messageButtonStyle}><Mail size={16} aria-hidden="true"/>Mesaj yaz</a>}
          <div className="flex flex-wrap gap-2">
            {store.telHref &&<a href={store.telHref} data-store-call="" aria-label={STOREFRONT_TEXT.call} title={STOREFRONT_TEXT.call} className={`${iconButton} ${focusRing}`}><Phone size={18} aria-hidden="true"/></a>}
            {store.mapLink && <a href={store.mapLink} target="_blank" rel="noopener noreferrer" data-store-map="" aria-label="Xəritədə aç" title="Xəritədə aç" className={`${iconButton} ${focusRing}`}><MapPinned size={18} aria-hidden="true"/></a>}
            {SOCIAL_ICONS.map(([platform, Icon]) => {
              const href = store.social?.[platform];
              return href ? <a key={platform} href={href} target="_blank" rel="noopener noreferrer nofollow" data-store-social={platform} aria-label={STOREFRONT_TEXT.social[platform]} title={STOREFRONT_TEXT.social[platform]} className={`${iconButton} ${focusRing}`}><Icon size={18}/></a> : null;
            })}
            <StoreShareButton name={store.name} url={store.shareUrl ?? null} className={iconButton}/>
          </div>
        </div>
      </div>

      <nav aria-label="Mağaza bölmələri" className="-mx-1 mt-3 flex gap-1 overflow-x-auto p-1 text-sm font-medium [scrollbar-width:none] sm:gap-2 [&::-webkit-scrollbar]:hidden">
        <a href="#store-products" className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 hover:bg-primary-subtle ${focusRing}`} style={{ color: colors.accent }}>Məhsullar <span className="rounded-full bg-primary-tint px-2 py-0.5 text-xs font-semibold text-primary">{store.productCount}</span></a>
        {store.hasAbout && <a href="#store-about" className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-fg-secondary hover:bg-primary-subtle hover:text-fg ${focusRing}`}>Haqqında</a>}
        <a href="#store-contact" className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-fg-secondary hover:bg-primary-subtle hover:text-fg ${focusRing}`}>Əlaqə</a>
        <Link href="/stores" className={`ml-auto hidden min-h-11 shrink-0 items-center sm:inline-flex rounded-full px-3 text-fg-secondary hover:bg-primary-subtle hover:text-fg ${focusRing}`}>Bütün mağazalar</Link>
      </nav>
    </div>
  </header>;
}

/** STORE-FRONT-1: no banner: a gradient in the store's theme colour with the store's initial (decorative, no text label). */
function CoverFallback({ accent, highlight, initial }: { accent: string; highlight: string; initial: string }) {
  return <div aria-hidden="true" data-store-cover-fallback="" className="absolute inset-0 overflow-hidden" style={{ backgroundImage: `linear-gradient(135deg, ${accent} 0%, ${accent} 45%, ${highlight} 140%)` }}>
    <div className="absolute -right-10 -top-24 h-64 w-64 rounded-full border-[36px] opacity-20" style={{ borderColor: highlight }}/>
    <span className="absolute bottom-0 right-6 translate-y-[18%] select-none font-display text-[7rem] font-semibold leading-none text-white opacity-[.15] sm:right-12 sm:text-[11rem]">{initial}</span>
  </div>;
}
