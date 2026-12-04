/**
 * PRODUCT-ENTRY-P3: owner-approved texts G1, G2, G4b-e, G5 (PRODUCT-ENTRY-AUDIT-1 Phase 0, section F) and the small
 * pure helpers the product forms share (seller and admin; create and edit). No React, no database.
 */
import { IMPORT_PRICE_FORMAT_ERROR, parseImportPrice } from "@/lib/catalog-import-values";

export const PRODUCT_ENTRY_P3_TEXT = {
  /** G1: the price section title (replaces the earlier section title). */
  priceSection: "Qiymət",
  /** G2: one label set for every product form. */
  sku: "Məhsul kodu",
  price: "Qiymət (₼)",
  discountPrice: "Endirimli qiymət (₼)",
  stock: "Stok",
  lowStock: "Az stok həddi",
  /** G4b: product photos, 12-photo limit. */
  photoLimit: "Bir məhsula ən çox 12 şəkil əlavə etmək olar.",
  /** G4c: one photo failed, the others were uploaded. */
  photoFailed: (file: string, reason: string) => `${file} yüklənmədi: ${reason}. Qalan şəkillər yükləndi.`,
  /** G4d: assets route, picture over 40 megapixels. */
  photoTooBig: "Şəkil çox böyükdür. Daha kiçik şəkil seçin.",
  /** G4e: assets route, storage failure (replaces the technical storage sentence). */
  storageFailed: "Şəkil yadda saxlanmadı. Bir az sonra yenidən cəhd edin.",
  /** G5: create form button. */
  saveAndNew: "Yadda saxla və yenisini əlavə et",
} as const;

/** The product price error (P1 text E7, shared with the import). */
export const PRICE_INPUT_ERROR = IMPORT_PRICE_FORMAT_ERROR;

/**
 * A price typed in a form (text input, not type=number, so the browser language never changes it). The same rules as
 * the import: "12,50", "12.50", "1250", "1 250,50", "1.250,50" and a "₼" / "AZN" sign are read; "1,250" and "1.250"
 * alone are ambiguous (1.25 or 1250?) and are REFUSED with E7, never guessed. Empty = null (no value).
 * Returns NaN for a refused text so the caller can show E7.
 */
export function parsePriceInput(raw: unknown): number | null {
  const text = raw === null || raw === undefined ? "" : String(raw).trim();
  if (!text) return null;
  const value = parseImportPrice(text);
  return value === null ? Number.NaN : value;
}

/** True when a filled price text is not a readable price (E7). */
export const isBadPriceText = (raw: unknown) => Number.isNaN(parsePriceInput(raw) as number);

/**
 * The text of the variant JSON price fields: a number, null (empty) or, when the typed text is not a readable price,
 * the text itself (so the form can refuse it with E7 before sending; JSON would turn NaN into null silently).
 */
export function variantPriceValue(raw: string | undefined | null): number | null | string {
  const value = parsePriceInput(raw);
  return value === null ? null : Number.isNaN(value) ? String(raw) : value;
}

/** A variant row from the hidden JSON whose price or discount text is not a readable price. */
export function hasBadVariantPrice(variants: ReadonlyArray<{ price?: unknown; discountPrice?: unknown }>): boolean {
  return variants.some((variant) => typeof variant.price === "string" || typeof variant.discountPrice === "string");
}

/**
 * The uploader's line after a batch (G4c): with at least one photo uploaded, one G4c sentence per failed file; with
 * none uploaded, the earlier "file: reason" lines. Null when nothing failed. A trailing full stop of the server reason
 * is dropped so the sentence does not get two.
 */
export function uploadFailureMessage(failures: ReadonlyArray<{ file: string; reason: string }>, uploaded: number): string | null {
  if (!failures.length) return null;
  if (!uploaded) return failures.map((failure) => `${failure.file}: ${failure.reason}`).join(" ");
  return failures.map((failure) => PRODUCT_ENTRY_P3_TEXT.photoFailed(failure.file, failure.reason.trim().replace(/\.$/, ""))).join(" ");
}
