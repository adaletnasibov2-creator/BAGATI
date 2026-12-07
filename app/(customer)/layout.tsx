import { CustomerFooter } from "@/components/customer-footer";
import { Header } from "@/components/header";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { currentUser } from "@/lib/auth";
import { getActiveCities } from "@/lib/active-cities";
import { getPublicCategoryData } from "@/lib/public-category-tree";
import { getSiteSettings } from "@/lib/site-settings";
import { getPublicContact } from "@/lib/public-contact";
import AnnouncementBar from "@/components/announcement-bar";
import { customerMessagesBadge } from "@/lib/messaging-pages";
import { PageMain } from "@/components/page-main";
import { PublicTheme } from "@/components/public-theme";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function CustomerLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const [settings, user, cities, categories, contact] = await Promise.all([
    getSiteSettings(),
    currentUser(),
    // Active cities by name, cached for 30 s (lib/active-cities.ts, SCALE-FIX-2 A6).
    getActiveCities(),
    // All top-levels with visible products, in sortOrder (no count limit, so no top-level is cut off), each with its
    // visible subcategories. Hidden when empty (owner decision 2026-11-15).
    getPublicCategoryData().then((data) => data.tree),
    getPublicContact(),
  ]);
  const publicUser = user ? { email: user.email, displayName: user.displayName, role: user.role } : null;
  // "Mesajlarım" in the account menu: customers only, hidden (null) while messaging is OFF.
  // Header cart badge (DESIGN-POLISH-1): the real number of lines in a signed-in customer's cart, the same number the
  // cart page shows next to its title. Guests and other roles get null (no badge, no query), so guest pages stay cacheable.
  const [messagesUnread, cartCount] = user?.role === "CUSTOMER"
    ? await Promise.all([customerMessagesBadge(user.id), prisma.cartItem.count({ where: { cart: { userId: user.id } } }).catch(() => null)])
    : [null, null];

  return (
    <PublicTheme>
      <AnnouncementBar />
      <Header
        branding={{ siteName: settings.siteName, logoUrl: settings.logoUrl }}
        user={publicUser}
        messagesUnread={messagesUnread}
        cartCount={cartCount}
        cities={cities}
        categories={categories}
      />
      {/* HYDRATION-1: never put {children} directly inside an HTML element here (React #418, see components/page-main.tsx). */}
      <PageMain className="min-h-[55vh]">{children}</PageMain>
      <CustomerFooter settings={settings} contact={contact} />
      <MobileBottomNav user={publicUser ? { role: publicUser.role } : null} />
    </PublicTheme>
  );
}
