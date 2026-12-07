/**
 * PHOTOS-VIEW-1: owner-approved texts (2026-12-07, D10, exactly as written in release-output/photos-view-1-phase0.md
 * section 6; the examples' numbers are filled in). Do not add a text here without the owner's approval.
 */
export const PHOTOS_VIEW_TEXT = {
  /** P1 (screen reader): the photo button; `position` is its first half, the alt text of the large photo. */
  open: (number: number, total: number) => `Şəkil ${number} / ${total}, böyük göstər`,
  position: (number: number, total: number) => `Şəkil ${number} / ${total}`,
  /** P2 */
  newTab: "Yeni pəncərədə aç",
  /** P3 (screen reader) */
  zoomIn: "Böyüt",
  zoomOut: "Kiçilt",
  /** P5 */
  broken: "Şəkil açılmadı",
} as const;
