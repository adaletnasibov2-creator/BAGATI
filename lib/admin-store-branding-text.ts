/**
 * ADMIN-STORE-BRANDING-1: the owner-approved texts of the admin "Loqo və örtük şəkli" card (N1-N8, 2026-12-03).
 * Pure constants, shared by the client card and the save route. Everything else on the card reuses the seller panel's
 * existing wording (components/vendor-store-profile-editor.tsx).
 */
export const ADMIN_STORE_BRANDING_TEXT = {
  /** N1 */ heading: "Loqo və örtük şəkli",
  /** N2 */ intro: "Şəkillər mağaza səhifəsində və mağaza kartlarında görünür. Dəyişikliklər audit jurnalına yazılır.",
  /** N3 */ save: "Şəkilləri yadda saxla",
  /** N4 (logo) */ logoUploaded: "Loqo yükləndi. Saxlamaq üçün «Şəkilləri yadda saxla» düyməsini basın.",
  /** N4 (banner) */ bannerUploaded: "Örtük şəkli yükləndi. Saxlamaq üçün «Şəkilləri yadda saxla» düyməsini basın.",
  /** N5 */ saved: "Mağaza şəkilləri yadda saxlanıldı.",
  /** N6 */ stale: "Mağaza şəkilləri başqa istifadəçi tərəfindən dəyişdirilib. Səhifəni yeniləyin.",
  /** N7 */ notPublic: "Mağaza hazırda alıcılara görünmür; şəkillər mağaza aktiv olduqda görünəcək.",
  /** N8 */ externalLogo: "Hazırkı loqo xarici linkdir və mağaza səhifəsində göstərilmir. Yeni loqo yükləyin.",
} as const;
