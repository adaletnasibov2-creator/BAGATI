/**
 * Admin navigation: groups, items and the routes deliberately left out of the menu. Used by components/admin-shell.tsx
 * and unit-tested (every item points to an existing admin route; stubs are hidden).
 *
 * Groups as agreed for Phase B. Pages that were not in the requested list were placed in the closest group
 * (Qaytarılma sorğuları, Hesabatlar → Satış; Satıcılar → Mağazalar; Kampaniyalar → Məzmun; E-poçt çatdırılması,
 * Sistem vəziyyəti, Aktiv sessiyalar → Sistem). "Bannerlər" and "Ana səhifə" are one page (/admin/homepage).
 */
import {
  Activity, BadgeCheck, BadgePercent, Bell, FileText, ChartNoAxesCombined, ClipboardCheck, CreditCard, FileClock, Images, KeyRound, LayoutDashboard,
  LifeBuoy, MailCheck, Map, MessageSquareWarning, MonitorSmartphone, Package, Percent, RotateCcw, Send, Settings, ShieldCheck, ShoppingBag,
  Star, Store, Tags, Upload, UserRound, UserRoundCog, Users, Wallet, type LucideIcon,
} from "lucide-react";
import { SELLER_API_TEXT } from "@/lib/seller-api-text";
import { STAFF_TEXT } from "@/lib/staff-text";

/** Customer-store messaging reports (phase 8). Hidden from the menu while messaging is OFF. */
export const ADMIN_MESSAGING_NAV_HREF = "/admin/messages/reports";

export type AdminNavItem = readonly [href: string, label: string, icon: LucideIcon];
export type AdminNavGroup = { id: string; label: string; items: readonly AdminNavItem[] };

export const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    id: "sales", label: "Satış", items: [
      ["/admin", "İcmal", LayoutDashboard],
      ["/admin/orders", "Sifarişlər", ShoppingBag],
      ["/admin/customers", "Müştərilər", UserRound],
      ["/admin/verification", "E-poçt təsdiqi gözləyənlər", MailCheck],
      ["/admin/returns", "Qaytarılma sorğuları", RotateCcw],
      // EPOINT-F: the payments overview (was an information-only stub, hidden from the menu).
      ["/admin/payments", "Ödənişlər", Wallet],
      ["/admin/reports", "Hesabatlar", ChartNoAxesCombined],
    ],
  },
  {
    id: "catalog", label: "Kataloq", items: [
      ["/admin/products", "Məhsullar", Package],
      ["/admin/categories", "Kateqoriyalar", Tags],
      ["/admin/brands", "Brendlər", BadgePercent],
    ],
  },
  {
    id: "stores", label: "Mağazalar", items: [
      ["/admin/stores", "Mağazalar", Store],
      ["/admin/vendors", "Satıcılar", Users],
      ["/admin/seller-applications", "Satıcı müraciətləri", ClipboardCheck],
      ["/admin/voen", "VÖEN yoxlaması", BadgeCheck],
      ["/admin/subscriptions", "Abunəliklər", CreditCard],
      ["/admin/commissions", "Komissiyalar", Percent],
      // SELLER-API-1 (A1): every store's API keys and the global switch.
      ["/admin/seller-api", SELLER_API_TEXT.admin.title, KeyRound],
      ["/admin/cities", "Şəhərlər", Map],
    ],
  },
  {
    id: "content", label: "Məzmun", items: [
      ["/admin/homepage", "Ana səhifə və bannerlər", Images],
      ["/admin/pages", "Səhifələr", FileText],
      ["/admin/promotions", "Kampaniyalar", BadgePercent],
      ["/admin/reviews", "Rəylər", Star],
      ["/admin/support", "Dəstək", LifeBuoy],
      // Shown only while messaging.enabled is ON (AdminShell's messagingEnabled prop); the page itself always works.
      [ADMIN_MESSAGING_NAV_HREF, "Mesaj şikayətləri", MessageSquareWarning],
    ],
  },
  {
    id: "system", label: "Sistem", items: [
      // ADMIN-STAFF-2: owner only, like every item without a rule in lib/admin-sections.ts ADMIN_MENU_SECTION.
      ["/admin/staff", STAFF_TEXT.title, UserRoundCog],
      ["/admin/settings", "Sayt parametrləri", Settings],
      ["/admin/security-center", "Təhlükəsizlik mərkəzi", ShieldCheck],
      ["/admin/security", "Hesab təhlükəsizliyi", ShieldCheck],
      ["/admin/security/sessions", "Aktiv sessiyalar", MonitorSmartphone],
      ["/admin/audit-log", "Audit jurnalı", FileClock],
      ["/admin/imports", "İdxallar", Upload],
      ["/admin/notifications", "Bildirişlər", Bell],
      ["/admin/email", "E-poçt çatdırılması", Send],
      ["/admin/system", "Sistem vəziyyəti", Activity],
    ],
  },
];

/** Routes that still work but are not in the menu (EPOINT-F moved /admin/payments into the menu). */
export const ADMIN_HIDDEN_ROUTES = ["/admin/refunds"] as const;

/** The most specific menu item for a path (e.g. /admin/security/sessions, not also /admin/security). */
export function activeAdminNavHref(path: string): string | undefined {
  return ADMIN_NAV_GROUPS.flatMap((group) => group.items.map(([href]) => href))
    .filter((href) => path === href || (href !== "/admin" && path.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];
}

/** Group that holds the active item (opened by default). */
export function activeAdminNavGroup(path: string): string | undefined {
  const href = activeAdminNavHref(path);
  return href ? ADMIN_NAV_GROUPS.find((group) => group.items.some(([itemHref]) => itemHref === href))?.id : undefined;
}
