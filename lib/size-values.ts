/**
 * SIZE-2 S7a-1: one spelling for the size and colour values a seller types into the import file. Pure (no React, no
 * database), so the browser and the server give the same result. Nothing is ever refused here: an unknown value is kept
 * as written and reported with `known: false` (the import shows warning I8 for a size).
 *
 * Sizes (owner decision D3):
 *  - xs, s, m, l, xl, xxl, xxxl in any letter case -> XS ... XXXL; 2xl -> XXL, 3xl -> XXXL;
 *  - the one-size value in any spelling ("tek olcu", "TƏK ÖLÇÜ", "one size") -> "Tək ölçü";
 *  - whole numbers of 1-3 digits (38, 42, 104) stay text;
 *  - everything else ("42-44", "S/M", "Medium", "XXS", "36.5") as written.
 * Colours: one of the editor's preset colours in any spelling ("qirmizi" -> "Qırmızı"); else the first letter upper case.
 */
import { foldSearchText } from "@/lib/search-fold";
import { suggestedVariantValues } from "@/lib/vendor-variant-suggestions";

export const ONE_SIZE_VALUE = "Tək ölçü";

// Read-only lookup lists.
const LETTER_SIZES: readonly string[] = ["XS", "S", "M", "L", "XL", "XXL", "XXXL"];
const ONE_SIZE_SPELLINGS: readonly string[] = ["tek olcu", "one size"];

function letterSize(text: string): string | null {
  const upper = text.toUpperCase();
  if (upper === "2XL") return "XXL";
  if (upper === "3XL") return "XXXL";
  return LETTER_SIZES.includes(upper) ? upper : null;
}

/** Trimmed, one space between words, NFC. A cell that holds only a dash ("-", "—") means "none" and gives "". */
export function cleanOptionValue(raw: unknown): string {
  const text = String(raw ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  return /^[-–—]+$/.test(text) ? "" : text;
}

export type NormalisedSize = { value: string; /** false: not in the list above (kept as written). */ known: boolean };

export function normaliseSizeValue(raw: unknown): NormalisedSize {
  const text = cleanOptionValue(raw);
  if (!text) return { value: "", known: true };
  const letter = letterSize(text);
  if (letter) return { value: letter, known: true };
  if (ONE_SIZE_SPELLINGS.includes(foldSearchText(text))) return { value: ONE_SIZE_VALUE, known: true };
  return { value: text, known: /^\d{1,3}$/.test(text) };
}

export function normaliseColourValue(raw: unknown): string {
  const text = cleanOptionValue(raw);
  if (!text) return "";
  const folded = foldSearchText(text);
  const preset = suggestedVariantValues("Rəng").find((colour) => foldSearchText(colour) === folded);
  if (preset) return preset;
  const [first, ...rest] = [...text];
  return first.toLocaleUpperCase("az-AZ") + rest.join("");
}
