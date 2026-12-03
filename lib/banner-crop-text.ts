/**
 * STORE-BANNER-FIT-1: the owner-approved texts of the banner crop tool (B1-B10, 2026-12-03). Pure constants, used by
 * the seller panel, the admin store card and the crop tool. Reused existing words: "Tətbiq et", "Ləğv et",
 * "Şəkil faylı oxunmadı".
 */
export const BANNER_CROP_TEXT = {
  /** B1 */ sizeHint: "Ən yaxşı ölçü: 2000 × 500 piksel.",
  /** B2 */ title: "Örtük şəklini yerləşdir",
  /** B3 */ instruction: "Şəkli sürüşdürün və böyüdün. Çərçivədəki hissə mağaza səhifəsində görünəcək.",
  /** B4 */ zoom: "Böyüt",
  /** B5 */ phoneArea: "Telefonda görünən hissə",
  /** B6 */ logoCorner: "Sol alt küncü loqo örtür.",
  /** B7 */ letterbox: "Şəkli bütöv göstər",
  /** B8 */ tooSmall: "Şəkil çox kiçikdir. Eni ən azı 800 piksel olan şəkil seçin.",
  /** B9 */ blurry: "Seçilmiş hissə kiçikdir, şəkil bulanıq görünə bilər.",
  /** B10 */ frameLabel: "Örtük şəklinin görünən hissəsi",
} as const;
