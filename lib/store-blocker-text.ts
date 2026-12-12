/**
 * The existing store blocker sentences (lib/admin-store-product-publishing.ts getStorePublicationBlockers), unchanged,
 * as names: FIRST-DAY-1 sorts them for the seller (lib/seller-store-blockers.ts). No imports, so any module can use them.
 */
export const STORE_BLOCKER_TEXT = {
  notApproved: "Mağaza admin təsdiqindən keçməyib.",
  hidden: "Mağazanın ictimai görünürlüyü aktiv deyil.",
  legalNotApproved: "Hüquqi məlumatlar admin tərəfindən təsdiqlənməyib.",
  /** The start of the sentence that names the missing legal fields (pinned by scripts/first-day-1-dashboard.test.ts). */
  legalIncompletePrefix: "Hüquqi məlumatlar tamamlanmayıb: ",
  planRequired: "Satış üçün aktiv, qüvvədə olan Basic və ya Pro abunəliyi tələb olunur.",
} as const;
