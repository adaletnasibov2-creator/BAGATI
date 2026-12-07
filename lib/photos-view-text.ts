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
  /** P4 */
  removeQuestion: "Bu şəkil silinsin?",
  /** P5 */
  broken: "Şəkil açılmadı",
  /** P6 */
  waiting: "Gözləyir…",
  /** P7 (the reason is under it) */
  failed: "Yüklənmədi",
  /** P8 */
  count: (photos: number, limit: number) => `${photos} / ${limit} şəkil`,
  /** P9 */
  hint: "Böyük görmək üçün şəklə toxunun. JPEG, PNG və ya WebP, ən çox 12 şəkil.",
  /** P10 */
  tooMany: (notAdded: number) => `Ən çox 12 şəkil olar. ${notAdded} şəkil əlavə olunmadı.`,
  /** P11 */
  small: "Bu şəkil kiçikdir. Müştəri onu aydın görməyə bilər.",
  /** P12 */
  duplicate: (file: string) => `Bu şəkil artıq əlavə olunub: ${file}`,
  /** P13: create form (P13b before photos could be dragged). */
  orderHint: "Birinci şəkil əsas şəkildir. Sıranı dəyişmək üçün şəkli basıb saxlayın və çəkin.",
  /** P14 (screen reader): after a move, by dragging or with the arrows. */
  place: (number: number, total: number) => `Şəklin yeri: ${number} / ${total}`,
} as const;
