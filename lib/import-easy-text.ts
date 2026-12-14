/** IMPORT-EASY-1: the owner-approved texts D1-D13 (2026-12-14), word for word. Pinned by scripts/import-easy-1.test.ts. */
export const IMPORT_EASY_TEXT = {
  recognisedSome: (count: number) => `Tanınan sütunlar: ${count}. Qalanlarını siyahıdan seçin.`, // D1
  recognisedAll: "Lazım olan bütün sütunlar tanındı.", // D2
  recognised: "Tanındı", // D3
  unused: (names: string) => `Faylda istifadə olunmayan sütunlar: ${names}`, // D4
  categoriesTitle: "Kateqoriyaları seçin", // D5
  categoriesHelp: "Fayldakı bu kateqoriyalar saytda yoxdur. Hər biri üçün uyğun olanı seçin.", // D6
  categoryRows: (text: string, rows: number) => `“${text}” · ${rows} sətir`, // D7
  maybe: "Bəlkə bu:", // D8
  otherCategory: "Başqa kateqoriya", // D9
  choose: "Seçin", // D9
  acceptAll: "Bütün təklifləri qəbul et", // D10
  chosen: (category: string) => `Seçildi: ${category}`, // D11
  change: "Dəyiş", // D12
  notChosen: "Seçim etməsəniz, bu sətirlər əlavə olunmayacaq.", // D13
} as const;
