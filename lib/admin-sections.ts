/**
 * ADMIN-STAFF-2: what a staff member may do. Pure (no database, no server imports): used by the access check
 * (lib/auth.ts), the routes, the menu and the İşçilər page.
 *  - Eight sections, two ticks each: "Baxır" (look) and "Dəyişir" (change; always includes look).
 *  - Stored in AdminStaff.sections as "orders" / "orders:edit". Only the ticks count; the level gives no hidden right.
 *  - The OWNER has everything. Money, Epoint, commission, plans, settings, security, deleting, exports and staff are no
 *    section at all: those routes ask requireRole("ADMIN") (owner only), so no tick can open them.
 */
export const ADMIN_SECTION_KEYS = ["orders", "customers", "products", "catalog", "stores", "applications", "support", "homepage"] as const;
export type AdminSectionKey = (typeof ADMIN_SECTION_KEYS)[number];
export type SectionNeed = "look" | "change";

export const ADMIN_SECTION_LABELS: Readonly<Record<AdminSectionKey, string>> = {
  orders: "Sifarişlər",
  customers: "Müştərilər",
  products: "Məhsullar",
  catalog: "Kateqoriyalar",
  stores: "Mağazalar",
  applications: "Satıcı müraciətləri",
  support: "Mesajlar və dəstək",
  homepage: "Ana səhifə",
};

export const STAFF_LEVELS = ["CEO", "MANAGER", "HELPER"] as const;
export type StaffLevel = (typeof STAFF_LEVELS)[number];
export type AnyAdminLevel = "OWNER" | StaffLevel;
/** "Admin" is the owner only. */
export const ADMIN_LEVEL_LABELS: Readonly<Record<AnyAdminLevel, string>> = { OWNER: "Admin", CEO: "CEO", MANAGER: "Menecer", HELPER: "Köməkçi" };

const edit = (key: AdminSectionKey) => `${key}:edit`;
const both = (...keys: AdminSectionKey[]) => keys.flatMap((key) => [key, edit(key)]);

/** The ticks a new person starts with (owner-approved table). The owner may change them for each person. */
export const DEFAULT_STAFF_SECTIONS: Readonly<Record<StaffLevel, readonly string[]>> = {
  CEO: both(...ADMIN_SECTION_KEYS),
  MANAGER: [...both("orders", "products", "stores", "applications", "support"), "customers", "catalog"],
  HELPER: [...both("support"), "orders", "customers", "products", "stores"],
};

const ALLOWED: readonly string[] = both(...ADMIN_SECTION_KEYS);

/**
 * Ticks from a request: an array of known values only (anything else -> null, nothing is guessed). "change" always
 * brings "look"; the result is in the fixed section order without doubles.
 */
export function parseStaffSections(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length > ALLOWED.length || !input.every((value) => typeof value === "string" && ALLOWED.includes(value))) return null;
  const ticks = new Set<string>(input as string[]);
  return ADMIN_SECTION_KEYS.flatMap((key) => [...(ticks.has(key) || ticks.has(edit(key)) ? [key] : []), ...(ticks.has(edit(key)) ? [edit(key)] : [])]);
}

export type AdminAccess = { level: AnyAdminLevel; sections: readonly string[] };

export const isOwnerAccess = (access: AdminAccess) => access.level === "OWNER";

/** The one rule. Unknown section, unknown level or a missing tick = no. */
export function mayUseSection(access: AdminAccess, section: AdminSectionKey, need: SectionNeed): boolean {
  if (access.level === "OWNER") return true;
  if (!(STAFF_LEVELS as readonly string[]).includes(access.level) || !(ADMIN_SECTION_KEYS as readonly string[]).includes(section)) return false;
  return access.sections.includes(edit(section)) || (need === "look" && access.sections.includes(section));
}

/** Menu items a staff member can have, by section. A menu item that is not here is shown to the owner only. */
export const ADMIN_MENU_SECTION: Readonly<Record<string, { section: AdminSectionKey; need: SectionNeed }>> = {
  "/admin/orders": { section: "orders", need: "look" },
  "/admin/customers": { section: "customers", need: "look" },
  "/admin/verification": { section: "customers", need: "look" },
  "/admin/products": { section: "products", need: "look" },
  "/admin/imports": { section: "products", need: "change" },
  "/admin/categories": { section: "catalog", need: "look" },
  "/admin/brands": { section: "catalog", need: "look" },
  "/admin/cities": { section: "catalog", need: "look" },
  "/admin/stores": { section: "stores", need: "look" },
  "/admin/vendors": { section: "stores", need: "look" },
  "/admin/seller-applications": { section: "applications", need: "look" },
  "/admin/voen": { section: "applications", need: "look" },
  "/admin/support": { section: "support", need: "look" },
  "/admin/messages/reports": { section: "support", need: "look" },
  "/admin/reviews": { section: "support", need: "look" },
  "/admin/homepage": { section: "homepage", need: "look" },
  "/admin/promotions": { section: "homepage", need: "look" },
};
/** Pages about the person's own account: every staff member. */
export const ADMIN_OWN_PAGES: readonly string[] = ["/admin", "/admin/security", "/admin/security/sessions"];

export function mayOpenMenuItem(access: AdminAccess | undefined, href: string): boolean {
  if (!access || isOwnerAccess(access)) return true;
  if (ADMIN_OWN_PAGES.includes(href)) return true;
  const rule = Object.hasOwn(ADMIN_MENU_SECTION, href) ? ADMIN_MENU_SECTION[href] : undefined;
  return Boolean(rule && mayUseSection(access, rule.section, rule.need));
}

/** Who did something, as this viewer may see it: staff never see an admin's e-mail (T36). `fallback` is the page's own text. */
export function adminNameFor(access: AdminAccess, email: string | null | undefined): string | null {
  if (!email) return null;
  return isOwnerAccess(access) ? email : ADMIN_LEVEL_LABELS.OWNER;
}
