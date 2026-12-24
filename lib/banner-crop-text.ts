/**
 * STORE-BANNER-FIT-1: the owner-approved texts of the banner crop tool (B1-B10, 2026-12-03). Pure constants, used by
 * the seller panel, the admin store card and the crop tool. Reused existing words: "Tətbiq et", "Ləğv et",
 * "Şəkil faylı oxunmadı".
 * STORE-COVER-1 (owner-approved 2026-12-25): T1 replaces B1 (2400 x 1000 picture); T2-T6 are new. B8 stays word for word
 * because the home-banner tool still uses it with its own 800 px rule (lib/home-banner-crop-text.ts); the store tool
 * now says T4 (1200 px).
 */
export const BANNER_CROP_TEXT = {
  /** T1 (was B1) */ sizeHint: "Ən yaxşı ölçü: 2400 × 1000 piksel.",
  /** B2 */ title: "Örtük şəklini yerləşdir",
  /** B3 */ instruction: "Şəkli sürüşdürün və böyüdün. Çərçivədəki hissə mağaza səhifəsində görünəcək.",
  /** B4 */ zoom: "Böyüt",
  /** B5 */ phoneArea: "Telefonda görünən hissə",
  /** B6 */ logoCorner: "Sol alt küncü loqo örtür.",
  /** B7 */ letterbox: "Şəkli bütöv göstər",
  /** B8 */ tooSmall: "Şəkil çox kiçikdir. Eni ən azı 800 piksel olan şəkil seçin.",
  /** B9 */ blurry: "Seçilmiş hissə kiçikdir, şəkil bulanıq görünə bilər.",
  /** B10 */ frameLabel: "Örtük şəklinin görünən hissəsi",
  /** T2 */ laptopPreview: "Kompüterdə belə görünəcək",
  /** T3 */ safeZone: "Yazı və əsas hissə bu xəttin içində qalsın.",
  /** T4 */ tooSmallCover: "Şəkil çox kiçikdir. Eni ən azı 1200 piksel olan şəkil seçin.",
  /** T5 (the home tool's H5, word for word) */ phonePreview: "Telefonda belə görünəcək",
  /** T6 */ oldCover: "Bu örtük şəkli köhnə ölçüdədir. Daha yaxşı görünməsi üçün yenisini yükləyin.",
} as const;
