export const supportedSubscriptionPlanSlugs = ["basic", "pro", "professional"] as const;

export type EntitlementPlan = "BASIC" | "PRO";

/** ADMIN-3-TEXTS-2: display name of a stored package tier in admin text (BASIC -> Basic, PRO -> Pro; anything else as is).
 * Display only: stored values, enums, select values, audit metadata and CSV data keep BASIC / PRO. */
export function packageTierLabel(tier: string): string {
  return tier === "BASIC" ? "Basic" : tier === "PRO" ? "Pro" : tier;
}

export function resolveSubscriptionPlanSlug(slug: string | null): EntitlementPlan | null {
  switch (slug?.toLowerCase()) {
    case "basic":
      return "BASIC";
    case "pro":
    case "professional":
      return "PRO";
    default:
      return null;
  }
}
