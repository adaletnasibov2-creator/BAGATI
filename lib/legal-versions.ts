/**
 * Versions of the legal texts a user accepts (owner decision 2026-11-18: the version is the publish date).
 * A LegalAcceptance row records the version that was current when the user accepted (lib/legal-acceptance.ts).
 *
 * Bump the date whenever the visible text of the page changes:
 *   CUSTOMER_TERMS -> app/(customer)/terms/page.tsx
 *   SELLER_TERMS   -> app/(customer)/seller-terms/page.tsx
 * scripts/legal-versions.test.ts pins a hash of each page's text to its version, so a text change without a new
 * version fails the test. After a bump, users are asked to accept again (Phase B gates).
 */
// 2026-11-26 (ABOUT-OWNER-INFO-2, owner decision): the operator sentence moved from the first to the last paragraph and
// the "Son yenilənmə" date changed on both pages; previous versions were CUSTOMER_TERMS 2026-11-17, SELLER_TERMS 2026-11-18.
// 2026-12-14 (LEGAL-RETURNS-1, owner decision): one bullet of /terms section 6 and one of /seller-terms section 8 no longer
// describe an online return request, and the "Son yenilənmə" date changed; previous versions were 2026-11-26 for both.
// 2026-12-15 (DELIVERY-OUT-OF-PAYMENT-1, owner decision): /terms only, one bullet of section 3 and one of section 5 say that
// delivery is not part of the order amount and is paid to the courier; CUSTOMER_TERMS was 2026-12-14.
export const LEGAL_VERSIONS = {
  CUSTOMER_TERMS: "2026-12-15",
  SELLER_TERMS: "2026-12-14",
} as const;

export type LegalDocumentKey = keyof typeof LEGAL_VERSIONS;

export const LEGAL_DOCUMENT_KEYS = Object.keys(LEGAL_VERSIONS) as LegalDocumentKey[];
