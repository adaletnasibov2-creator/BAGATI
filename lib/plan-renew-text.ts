/**
 * PLAN-RENEW-1: owner-approved texts (2026-12-16), word for word, from release-output/plan-renew-1/texts-proposal.md
 * (R7a chosen after a request). Pinned by scripts/plan-renew-1.test.ts. Do not add a text here without the owner's approval.
 */
export const PLAN_RENEW_TEXT = {
  /** R1 */
  plan: (name: string, price: string) => `Planınız: ${name} · ${price} ₼ / ay`,
  /** R2 */
  lastDay: (date: string, daysLeft: number) => `Son gün: ${date} (${daysLeft} gün qalıb)`,
  /** R2, on the last day itself */
  lastDayToday: "Son gün: bu gün",
  /** R3a */
  renew: "Planı 1 ay uzat",
  /** R3b on Basic */
  toPro: (price: string) => `Pro-ya keçmək istəyirəm · ${price} ₼`,
  /** R3b on Pro */
  toBasic: (price: string) => `Basic-ə keçmək istəyirəm · ${price} ₼`,
  /** R4: only when the store is hidden because its plan ended (see lib/plan-renew.ts planEnded). */
  ended: "Planınızın müddəti bitib. Mağazanız və məhsullarınız saytda görünmür, yeni sifariş gəlmir. Məlumatlarınız silinmir.",
  /** R5: dashboard banner (7 days to 1 day) and the e-mail at 7 and 1 days. */
  daysLeft: (days: number) => `Planınızın bitməsinə ${days} gün qalıb. Uzatmaq üçün Abunəliyim bölməsinə keçin.`,
  /** R6: the last day (banner and e-mail). */
  endsToday: "Planınız bu gün bitir. Uzatmaq üçün Abunəliyim bölməsinə keçin.",
  /** R7a */
  requestSent: "Sorğunuz göndərildi. Ödəniş üçün sizinlə əlaqə saxlayacağıq.",
  /** R8 */
  requestOpen: "Sorğunuz artıq göndərilib. Cavab gözləyin.",
  /** R9: e-mail subject */
  emailSubject: "Planınızın müddəti bitir",
  /** R10: admin "today" rows */
  adminEnding: "Planı 7 gün ərzində bitən mağazalar",
  adminRequests: "Plan sorğuları",
  /** R10b: one request line */
  adminRequest: { RENEW: (store: string) => `${store}: 1 ay uzatmaq istəyir`, PRO: (store: string) => `${store}: Pro-ya keçmək istəyir`, BASIC: (store: string) => `${store}: Basic-ə keçmək istəyir` },
  /** R11: button and its one question */
  adminExtend: "+1 ay",
  adminExtendConfirm: (store: string, date: string) => `${store} üçün plan ${date}-dək uzadılsın?`,
  /** R12 */
  adminChanged: "Plan artıq dəyişib. Səhifəni yeniləyin.",
  /** R13 */
  adminClose: "Sorğunu bağla",
} as const;

/** Month names for "14 yanvar 2027" (own list: Chromium and Node print az-AZ dates differently, see CLEANUP-1B). */
export const AZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"] as const;
