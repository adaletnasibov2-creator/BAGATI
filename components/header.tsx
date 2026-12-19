import Link from "next/link";
import { BriefcaseBusiness, CircleHelp, Truck } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { CategoryMegaMenu, type MegaMenuCategory } from "@/components/category-mega-menu";
import { CitySelector } from "@/components/city-selector";
import { CustomerAccountMenu } from "@/components/customer-account-menu";
import { MobileMenu } from "@/components/mobile-menu";
import { SearchForm } from "@/components/search-form";
import { StickyHeader } from "@/components/sticky-header";
import { HeaderCartLink, HeaderFavoritesLink, HeaderNavLink } from "@/components/header-actions";

/** Service link: 44 px high, icon and label on one line, focus ring drawn inside the row. */
const serviceLink = "inline-flex h-11 min-w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-sm px-1 font-medium underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus";

/** The three service links: the top line at 768-1023 px, the end of the section row from 1024 px. On phones they are in the
    footer, and "Satıcı ol" is in the phone menu too (DESIGN-PRO-1, owner decision 2026-12-19). */
function ServiceLinks() {
  return <>
    <Link href="/delivery-returns" className={serviceLink}><Truck aria-hidden="true" size={16} className="shrink-0 text-gold-200" />Çatdırılma</Link>
    <Link href="/help" className={serviceLink}><CircleHelp aria-hidden="true" size={16} className="shrink-0 text-gold-200" />Kömək</Link>
    <Link href="/vendor/apply" className={serviceLink}><BriefcaseBusiness aria-hidden="true" size={16} className="shrink-0 text-gold-200" />Satıcı ol</Link>
  </>;
}

type HeaderUser = { email: string; displayName: string; role: "CUSTOMER" | "VENDOR" | "ADMIN" } | null;
type HeaderCategory = MegaMenuCategory;
type HeaderCity = { id: string; name: string; slug: string };

export function Header({
  branding,
  user,
  messagesUnread = null,
  cartCount = null,
  cities,
  categories,
}: {
  branding: { siteName: string; logoUrl: string | null };
  user: HeaderUser;
  messagesUnread?: number | null;
  /** Lines in the signed-in customer's cart; null for guests and other roles (no badge). */
  cartCount?: number | null;
  cities: HeaderCity[];
  categories: HeaderCategory[];
}) {
  return (
    <StickyHeader>
      {/* Top line only at 768-1023 px, where the section row has no room for it: fixed 44 px height and one line, so a font
          swap can never change its height. */}
      <div className="hidden border-b border-white/15 md:block lg:hidden">
        <div className="container flex h-11 items-center justify-between gap-3 overflow-hidden text-sm">
          <p className="min-w-0 truncate text-white/85">Sevdiyin mağazalar və məhsullar bir məkanda.</p>
          <nav aria-label="Xidmət keçidləri" className="flex shrink-0 items-center gap-5"><ServiceLinks /></nav>
        </div>
      </div>
      <div className="container">
        <div className="storefront-header-main flex items-center gap-1 transition-[min-height] duration-300 sm:gap-3 md:gap-5 motion-reduce:transition-none">
          <div className="-ml-2.5 md:hidden">
            <MobileMenu cities={cities} categories={categories} user={user} />
          </div>

          <span className="sm:hidden"><BrandLogo variant="icon" light tile priority {...branding} /></span>
          <span className="hidden sm:inline-flex"><BrandLogo variant="full" light tile priority {...branding} /></span>

          <div className="hidden min-w-0 flex-1 md:block">
            <SearchForm categories={categories} />
          </div>

          {/* From 1024 px the city sits next to search; at 768-1023 px it moves to the section row below, so search gets the room (DESIGN-T7). */}
          <div className="hidden shrink-0 lg:block">
            <CitySelector cities={cities} onHeader />
          </div>

          <div className="-mr-2 ml-auto flex shrink-0 items-center md:mr-0 md:gap-2">
            <HeaderFavoritesLink />
            <HeaderCartLink initialCount={cartCount} />
            {/* Below 360 px the account is only in the bottom bar ("Hesab"), so the row never gets wider than the screen. */}
            <div className="max-[359px]:hidden"><CustomerAccountMenu user={user ? { email: user.email, displayName: user.displayName, role: user.role } : null} messagesUnread={messagesUnread} /></div>
          </div>
        </div>

        {/* Section links live in this second row at every desktop width, so the search field keeps its width next to the city and account controls. */}
        <nav aria-label="Alış-veriş bölmələri" className="hidden border-t border-white/15 md:flex md:items-center md:gap-1">
          <CategoryMegaMenu categories={categories} />
          <HeaderNavLink href="/stores">Mağazalar</HeaderNavLink>
          <HeaderNavLink href="/deals">Endirimlər</HeaderNavLink>
          <HeaderNavLink href="/new-products">Yeni məhsullar</HeaderNavLink>
          {cities.length > 0 && <div data-header-city-tablet="" className="ml-auto shrink-0 lg:hidden"><CitySelector cities={cities} onHeader /></div>}
          <div data-header-services="" className="ml-auto hidden min-w-0 items-center gap-4 text-xs lg:flex">
            <p className="hidden min-w-0 truncate text-white/75 xl:block">Sevdiyin mağazalar və məhsullar bir məkanda.</p>
            <ServiceLinks />
          </div>
        </nav>

        {/* Phones: search plus the city button, which is only the map pin there. */}
        <div className="flex items-center gap-2 pb-2.5 md:hidden">
          <div className="min-w-0 flex-1"><SearchForm mobile categories={categories} /></div>
          {cities.length > 0 && <div className="shrink-0"><CitySelector cities={cities} compact /></div>}
        </div>
      </div>
    </StickyHeader>
  );
}
