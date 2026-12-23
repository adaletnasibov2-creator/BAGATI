/**
 * ADMIN-BANNER-CROP-1: the owner-approved texts of the home-banner crop tool (H1-H6, 2026-12-23), plus the store tool's
 * texts that are reused word for word (B4, B8, B9 in lib/banner-crop-text.ts). Pure constants. Other reused existing
 * words: "Tətbiq et", "Ləğv et", "Şəkil faylı oxunmadı".
 */
import { BANNER_CROP_TEXT } from "@/lib/banner-crop-text";

export const HOME_BANNER_CROP_TEXT = {
  /** H1 */ sizeHint: "Ən yaxşı ölçü: 1920 × 800 piksel.",
  /** H2 */ title: "Banner şəklini yerləşdir",
  /** H3 */ instruction: "Şəkli sürüşdürün və böyüdün. Çərçivədəki hissə ana səhifədə görünəcək.",
  /** H4 */ frameLabel: "Banner şəklinin görünən hissəsi",
  /** H5 */ phonePreview: "Telefonda belə görünəcək",
  /** H6 */ uncut: "Kəsmədən yüklə",
  /** B4 */ zoom: BANNER_CROP_TEXT.zoom,
  /** B8 */ tooSmall: BANNER_CROP_TEXT.tooSmall,
  /** B9 */ blurry: BANNER_CROP_TEXT.blurry,
} as const;
