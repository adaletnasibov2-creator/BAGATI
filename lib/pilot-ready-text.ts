/**
 * PILOT-READY-1: every new visible word of the task, in one place (PROPOSED, waiting for the owner's approval).
 * Change a text here and it changes everywhere. "WhatsApp" and "Telegram" are brand names. Everything else on the new
 * controls reuses existing site texts. scripts/pilot-ready-1-*.test.ts check that no other new text appears.
 */
import { STOREFRONT_TEXT } from "@/lib/storefront-text";

export const PILOT_READY_TEXT = {
  /** Product page share button (icon button: aria-label and menu title). */
  share: "Paylaş",
  shareWhatsApp: "WhatsApp",
  shareTelegram: "Telegram",
  copyLink: "Linki kopyala",
  linkCopied: "Link kopyalandı",
  /** Product page contact button for the store (only when the store shows a mobile number). STORE-FRONT-1 V15: the
   *  store page's wording (was "WhatsApp-da yaz"). */
  contactWhatsApp: STOREFRONT_TEXT.whatsapp,
  /** First line of the prefilled WhatsApp message; the product name and the page link follow on their own lines. */
  contactWhatsAppGreeting: "Salam! Bu məhsulla maraqlanıram:",
  /** Product page row of the same store's other products. */
  moreFromStore: "Mağazanın digər məhsulları",
  /** Seller orders page download button. */
  ordersCsv: "Sifarişləri CSV kimi yüklə",
} as const;
