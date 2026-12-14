/**
 * REVIEWS-1: every new visible text of product reviews, in one place. APPROVED by the owner 2026-12-14 (three questions:
 * form texts and public texts as proposed, error texts with the rule explained). No server imports: used in the browser.
 */
export const REVIEW_COMMENT_MAX = 1000;
/** The product page lists this many reviews, newest first. */
export const PRODUCT_PAGE_REVIEWS = 5;

export const REVIEW_TEXT = {
  // Buyer's order page, next to each delivered item
  open: "Rəy yaz",
  ratingLabel: "Qiymətiniz",
  star: (value: number) => `${value} ulduz`,
  commentLabel: "Rəyiniz (istəyə bağlı)",
  note: "Rəyiniz hamıya görünəcək, adınız yazılmayacaq. Mağaza yalnız adınızı və soyadınızın ilk hərfini görür. Göndərdikdən sonra rəyi dəyişmək və ya silmək olmur.",
  submit: "Rəyi göndər",
  sending: "Göndərilir…",
  close: "Bağla",
  sent: "Rəyiniz göndərildi. Təşəkkür edirik!",
  own: "Sizin rəyiniz",
  noComment: "Mətnsiz rəy", // reused (product page)

  // Refusals
  ratingRequired: "Ulduz sayını seçin (1–5).",
  commentTooLong: `Rəy ən çox ${REVIEW_COMMENT_MAX} simvol ola bilər.`,
  commentInvalid: "Rəydə icazə verilməyən simvollar var.",
  notAllowed: "Rəyi yalnız çatdırılmış və ya “Təhvil aldım” ilə təsdiqlənmiş sifariş üçün yaza bilərsiniz.",
  alreadyReviewed: "Bu məhsula artıq rəy yazmısınız.",
  ownStore: "Öz mağazanızın məhsuluna rəy yaza bilməzsiniz.",
  failed: "Əməliyyat uğursuz oldu.", // reused

  // Public: product page and product cards (only with at least one real review)
  summary: (average: string, count: number) => `${average} / 5 · ${count} rəy`,
  summaryLabel: (average: string, count: number) => `5 ulduzdan ${average}, ${count} rəy`,
  newestOnly: `Son ${PRODUCT_PAGE_REVIEWS} rəy göstərilir.`,

  // Seller panel, only while the store has no review at all
  sellerNoReviewsYet: "Alıcılar məhsulu təhvil aldıqdan sonra rəy yaza bilər.",
} as const;
