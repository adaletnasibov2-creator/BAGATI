/**
 * ADMIN-ORDER-DELETE-1: the owner-approved texts of "Sifarişi sil" (2026-12-21). Pure and browser-safe: the button is a
 * client component. The "not found", "no right", busy and failure texts are existing words, kept here with their source.
 */
export const ADMIN_ORDER_DELETE_TEXT = {
  button: "Sifarişi sil",
  confirm: "Bu ləğv edilmiş sifarişi silmək istəyirsiniz? Bu əməliyyat geri qaytarılmır.",
  confirmButton: "Bəli, sil",
  refused: "Bu sifariş silinə bilməz.",
  deleted: "Sifariş silindi.",
} as const;

/** Existing texts reused (the same words other admin routes and buttons already show). */
export const ADMIN_ORDER_DELETE_EXISTING_TEXT = {
  /** app/api/admin/order-coordinates/[orderId]/route.ts */
  notFound: "Sifariş tapılmadı",
  /** The 403 text of the other admin routes. */
  forbidden: "İcazə yoxdur",
  /** lib/admin-payments-text.ts */
  actionFailed: "Əməliyyat tamamlana bilmədi.",
  busy: "Gözləyin…",
} as const;

/** The order number as the admin order page shows it in its title ("Sifariş · XXXXXXXX"). */
export const adminOrderRef = (orderId: string) => orderId.slice(-8).toUpperCase();
