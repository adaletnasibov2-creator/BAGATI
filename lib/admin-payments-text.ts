/**
 * EPOINT-F: the texts of /admin/payments. Pure and browser-safe (the row actions are a client component), re-exported
 * by lib/admin-payments.ts.
 */

/** Owner-approved texts (2026-12-01). Everything else on the page reuses existing words. */
export const ADMIN_PAYMENTS_TEXT = {
  title: "Ödənişlər",
  chips: { ALL: "Hamısı", PENDING: "Gözləyir", PAID: "Ödənilib", FAILED: "Alınmadı", REFUNDED: "Geri ödənilib", ATTENTION: "Diqqət tələb edir" },
  columns: { order: "Sifariş", store: "Mağaza", amount: "Məbləğ", seller: "Satıcı payı", platform: "BAGATI payı", status: "Status", date: "Tarix" },
  check: "Epoint-də yoxla",
  markRefunded: "Geri ödənilib kimi qeyd et",
  confirmRefunded: "Bu ödənişin pulu Epoint kabinetində geri qaytarılıb? Bu qeyd geri götürülmür.",
} as const;

/** Existing texts reused by the page and the two actions. */
export const ADMIN_PAYMENTS_EXISTING_TEXT = {
  /** The former /admin/payments header line. */
  detail: "Epoint yalnız server konfiqurasiyası tam olduqda aktiv olur. Bu səhifə kart məlumatı saxlamır və ödəniş əməliyyatı göndərmir.",
  /** Details toggle (the admin menu's word). */
  audit: "Audit jurnalı",
  checkFailed: "Ödəniş yoxlanılmadı",
  actionFailed: "Əməliyyat tamamlana bilmədi.",
  busy: "Gözləyin…",
  /** The 403 text of the other admin routes. */
  forbidden: "İcazə yoxdur",
} as const;
