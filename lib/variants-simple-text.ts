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

/**
 * VARIANTS-SIMPLE-2: owner-approved texts P1-P5 (2026-12-15), word for word. The first stock of a product that has colours or
 * sizes now (its own stock row): always shown and editable, never for sale, never in a total. Pinned by scripts/variants-simple-2.test.ts.
 */
export const PLAIN_STOCK_TEXT = {
  title: "Əvvəlki say", // P1
  help: "Bu say rəng və ölçüdən əvvəl yazılıb. İndi satılmır və cəmə düşmür. Aşağıdakı xanalara bölün, sonra bunu 0 edin.", // P2
  setZero: "0 et", // P3
  notForSale: "Satışda deyil", // P4 (stock page)
  stockRow: "Əvvəlki say (rəngsiz, ölçüsüz)", // P5 (stock page)
} as const;
