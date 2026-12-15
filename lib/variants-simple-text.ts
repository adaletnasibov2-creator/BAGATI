/**
 * VARIANTS-SIMPLE-1: owner-approved texts S1-S12 of the "Rəng, ölçü və stok" block (2026-12-15), word for word. Pinned by
 * scripts/variants-simple-1.test.ts. The other words of the block are the older approved ones (lib/variants-ux-text.ts).
 */
export const VARIANTS_SIMPLE_TEXT = {
  emptyMeans: "Olmayanı boş saxlayın. Bitibsə, 0 yazın.", // S1
  sameForAll: "Hamısına eyni say", // S2
  write: "Yaz", // S3
  copyToColours: "Bütün rənglərə də yaz", // S4
  before: (total: number) => `Əvvəl cəmi ${total} ədəd idi. İndi yenidən yazın.`, // S5
  willHide: (names: string) => `Yadda saxlayandan sonra saytda görünməyəcək: ${names}`, // S6
  bringBack: "Geri qaytar", // S7
  hideTitle: "Bunlar saytda görünməsin?", // S8
  hideStock: (name: string, stock: number) => `${name}: ${stock} ədəd`, // S9
  hideSold: (name: string) => `${name}: satılıb`, // S9
  ordersKept: "Köhnə sifarişlər dəyişməyəcək.", // S9
  keep: "Saytda qalsın", // S10
  hide: "Gizlət", // S10
  noNumber: "Ən azı bir xanaya say yazın.", // S11
  total: (total: number) => `Cəmi ${total} ədəd`, // S12
} as const;
