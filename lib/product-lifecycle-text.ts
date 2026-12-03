/**
 * PRODUCT-LIFECYCLE-1: the visible texts of the product archive / activate / delete actions (owner-approved T1-T23,
 * PRODUCT-LIFECYCLE-AUDIT-1 section 7.2). Shared by the seller panel and the admin panel. Pure; pinned by tests.
 * The audit labels T24-T28 live in lib/audit-action-labels.ts.
 */

/** Most products one request (or one "select all") may change. */
export const PRODUCT_ACTION_MAX = 50;

export const PRODUCT_LIFECYCLE_TEXT = {
  /** T1 */ archive: "Arxivlə",
  /** T2 */ activate: "Aktiv et",
  /** T3 */ remove: "Sil",
  /** T4 */ removeProduct: "Məhsulu sil",
  /** T5 */ reactivate: "Yenidən aktiv et",
  /** T6 */ selectAll: "Hamısını seç",
  /** T7 */ clearSelection: "Seçimi təmizlə",
  /** T8 */ selected: (count: number) => `${count} məhsul seçilib`,
  /** T9 */ selectRow: (name: string) => `Seç: ${name}`,
  /** T10 */ storeProductsLink: "Bu mağazanın məhsullarını idarə et",
  /** T11 */ confirmDelete: "Məhsul tam silinsin? Şəkilləri, stoku və variantları da silinəcək. Bunu geri qaytarmaq olmur.",
  /** T12 */ confirmDeleteHasOrders: "Bu məhsulun sifarişləri var, ona görə tam silinə bilməz. Arxivə keçsin? Alıcılar onu görməyəcək, sifariş tarixçəsi qalacaq.",
  /** T13 */ confirmBulkDelete: (count: number) => `${count} məhsul silinsin? Sifarişi olmayanlar tam silinəcək, sifarişi olanlar arxivə keçəcək. Silinəni geri qaytarmaq olmur.`,
  /** T14 */ confirmBulkArchive: (count: number) => `${count} məhsul arxivə keçsin? Alıcılar onları görməyəcək. Sonra yenidən aktiv edə bilərsiniz.`,
  /** T15 */ deleted: "Məhsul silindi.",
  /** T16 */ archivedInstead: "Məhsulun sifarişləri olduğu üçün tam silinmədi, arxivə keçdi.",
  /** T17 */ bulkDeleted: (deleted: number, archived: number) => `${deleted} məhsul silindi, ${archived} məhsul arxivə keçdi.`,
  /** T18 */ bulkArchived: (count: number) => `${count} məhsul arxivə keçdi.`,
  /** T18 */ bulkActivated: (count: number) => `${count} məhsul aktiv edildi.`,
  /** T19 */ notActivated: (count: number) => `${count} məhsul aktiv edilmədi: hazır deyil və ya plan limiti dolub.`,
  /** T20 */ failed: "Məhsul silinmədi. Yenidən yoxlayın.",
  /** T21 */ skuArchived: "Bu məhsul kodu arxivdəki məhsulda istifadə olunur. Həmin məhsulu silin və ya başqa kod yazın.",
  /** T22 */ tooMany: "Bir dəfədə ən çox 50 məhsul seçmək olar.",
  /** T23 */ showArchived: "Arxivdəkiləri göstər",
} as const;

/** Existing texts reused unchanged (seller editor): the single archive confirm, its success and failure lines. */
export const PRODUCT_ARCHIVE_EXISTING_TEXT = {
  confirm: "Məhsul arxivlənsin? Müştərilər onu artıq mağazada görməyəcək.",
  done: "Məhsul arxivləndi.",
  failed: "Məhsul arxivlənmədi",
} as const;

export type ProductActionName = "archive" | "activate" | "delete";

/**
 * The confirm text for an action, chosen from the server's orderCount (owner rule 5): one product -> T11 (never
 * ordered) or T12 (ordered); several -> T13 / T14. Activating needs no confirm (it can be undone): null.
 */
export function productActionConfirmText(action: ProductActionName, orderCounts: readonly number[]): string | null {
  if (action === "activate" || orderCounts.length === 0) return null;
  if (action === "archive") return orderCounts.length === 1 ? PRODUCT_ARCHIVE_EXISTING_TEXT.confirm : PRODUCT_LIFECYCLE_TEXT.confirmBulkArchive(orderCounts.length);
  if (orderCounts.length > 1) return PRODUCT_LIFECYCLE_TEXT.confirmBulkDelete(orderCounts.length);
  return orderCounts[0] > 0 ? PRODUCT_LIFECYCLE_TEXT.confirmDeleteHasOrders : PRODUCT_LIFECYCLE_TEXT.confirmDelete;
}

/** The confirm button label: "Sil" for a delete of never-ordered product(s), "Arxivlə" when it will only archive. */
export function productActionConfirmLabel(action: ProductActionName, orderCounts: readonly number[]): string {
  if (action === "archive") return PRODUCT_LIFECYCLE_TEXT.archive;
  if (action === "activate") return PRODUCT_LIFECYCLE_TEXT.activate;
  return orderCounts.length === 1 && orderCounts[0] > 0 ? PRODUCT_LIFECYCLE_TEXT.archive : PRODUCT_LIFECYCLE_TEXT.remove;
}

export type ProductActionSummary = { deleted: number; archived: number; activated: number; unchanged: number; notFound: number; refused: number };

/** The result line after the server answered (T15-T19, or the existing archive line for one product). */
export function productActionResultText(action: ProductActionName, requested: number, summary: ProductActionSummary): string {
  if (action === "delete") {
    if (requested === 1) {
      if (summary.deleted === 1) return PRODUCT_LIFECYCLE_TEXT.deleted;
      if (summary.archived === 1) return PRODUCT_LIFECYCLE_TEXT.archivedInstead;
    }
    return PRODUCT_LIFECYCLE_TEXT.bulkDeleted(summary.deleted, summary.archived);
  }
  if (action === "archive") return requested === 1 && summary.archived === 1 ? PRODUCT_ARCHIVE_EXISTING_TEXT.done : PRODUCT_LIFECYCLE_TEXT.bulkArchived(summary.archived);
  const parts = [PRODUCT_LIFECYCLE_TEXT.bulkActivated(summary.activated)];
  if (summary.refused > 0) parts.push(PRODUCT_LIFECYCLE_TEXT.notActivated(summary.refused));
  return parts.join(" ");
}

/** PRODUCT-LIFECYCLE-1: audit action codes (labels T24-T28 in lib/audit-action-labels.ts). */
export const PRODUCT_LIFECYCLE_AUDIT = {
  adminDelete: "ADMIN_PRODUCT_DELETE",
  adminArchiveInstead: "ADMIN_PRODUCT_ARCHIVE",
  sellerDelete: "SELLER_PRODUCT_DELETE",
  sellerArchive: "SELLER_PRODUCT_ARCHIVE",
  sellerStatus: "SELLER_PRODUCT_STATUS",
} as const;
