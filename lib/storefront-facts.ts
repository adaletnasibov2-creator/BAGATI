/**
 * STORE-FRONT-1: the facts the public store page shows in its trust strip and header, as pure functions of the store's
 * own data. Each returns null when there is nothing true to say, and the page then shows nothing for it.
 */
import { STOREFRONT_TEXT } from "@/lib/storefront-text";

const AZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"] as const;
const BAKU_MONTH = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Baku", year: "numeric", month: "numeric" });

/** V3 "BAGATI-da: noyabr 2026": month and year in Baku time, from a fixed month list (no locale data). */
export function storeSinceLine(createdAt: Date | null | undefined): string | null {
  if (!(createdAt instanceof Date) || Number.isNaN(createdAt.getTime())) return null;
  const parts = BAKU_MONTH.formatToParts(createdAt);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const year = parts.find((part) => part.type === "year")?.value;
  if (!year || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return STOREFRONT_TEXT.since(`${AZ_MONTHS[month - 1]} ${year}`);
}

/** /stores card texts, reused word for word from the store page (header badge and product count line). */
export const STORE_CARD_TEXT = {
  verified: "Təsdiqlənmiş satıcı",
  productCount: (count: number) => `${count} yayımlanmış məhsul`,
} as const;

/** Store page sort chip for the price sorts, in the style of the existing "Çeşidləmə: ada görə" chip. */
export function storeSortChip(optionLabel: string): string {
  return `Çeşidləmə: ${optionLabel.toLocaleLowerCase("az-AZ")}`;
}

/** BreadcrumbList crumbs for a store page (existing site names: the home crumb and the header's "Mağazalar"). */
export function storeBreadcrumbs(storeName: string): { name: string; href: string | null }[] {
  return [{ name: "Ana səhifə", href: "/" }, { name: "Mağazalar", href: "/stores" }, { name: storeName, href: null }];
}

/** V9 line: only for an admin-verified VÖEN and a non-empty legal name. The VÖEN number is never part of it. */
export function verifiedSellerLine(sellerVerified: boolean, legalName: string | null | undefined): string | null {
  const name = legalName?.replace(/\s+/g, " ").trim();
  return sellerVerified && name ? STOREFRONT_TEXT.verifiedSeller(name) : null;
}
