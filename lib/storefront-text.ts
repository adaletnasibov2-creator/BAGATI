/**
 * STORE-FRONT-1: every new visible word of the premium public store page, in one place. Owner-approved texts V1-V15
 * (release-output/seller-ease-audit-1.md Part 3); scripts/store-front-1.test.ts pins them. Change a text here and it
 * changes everywhere. Brand names (Instagram, Facebook, TikTok, WhatsApp) are not translated.
 */
export const STOREFRONT_TEXT = {
  /** V1: trust strip, delivery card, when the store charges delivery below a free-delivery amount. */
  deliveryWithThreshold: (fee: string, threshold: string) => `Çatdırılma: ${fee} ₼ · ${threshold} ₼-dan pulsuz`,
  /** V2: trust strip, delivery card, when delivery is always free (fee 0 or free-delivery amount 0). */
  deliveryFree: "Pulsuz çatdırılma",
  /** V3: header line, month and year the store joined (Baku time). */
  since: (monthYear: string) => `BAGATI-da ${monthYear}-dən`,
  /** V4: action bar, phone button. */
  call: "Zəng et",
  /** V5: action bar, share button. */
  share: "Paylaş",
  /** V6: after the link was copied (browsers without the system share sheet). */
  linkCopied: "Link kopyalandı",
  /** V7: aria labels of the social icons (shown only when the store filled the link). */
  social: { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", website: "Vebsayt" },
  /** V8: trust strip link to the delivery and returns page (only when that page has returns information). */
  returnsAndPayment: "Qaytarılma və ödəniş",
  /** V9: trust strip, only for an admin-verified VÖEN. The VÖEN number itself is never shown. */
  verifiedSeller: (legalName: string) => `Satıcı: ${legalName} · VÖEN təsdiqlənib`,
  /** V10: seller panel field labels. */
  socialFields: { instagram: "Instagram profili", facebook: "Facebook səhifəsi", tiktok: "TikTok profili", website: "Vebsayt" },
  /** V11: seller panel hint under the social fields. */
  socialHint: "@ad və ya tam link yazın, məsələn https://instagram.com/magazaniz",
  /** V12: seller panel error when a link is not the platform's address. */
  socialWrongHost: (platform: string) => `Bu link ${platform} ünvanı deyil.`,
  /** V13: seller panel error when the map link is not an allowed map service. */
  mapWrongHost: "Xəritə linki Google, Yandex, Apple və ya OpenStreetMap ünvanı olmalıdır.",
  /** V14: seller panel store QR card title and its download button. */
  qrTitle: "Mağaza QR kodu",
  qrDownload: "QR kodu yüklə",
  /** V15: WhatsApp button wording on the store page and the product page. */
  whatsapp: "WhatsApp ilə yaz",
} as const;
