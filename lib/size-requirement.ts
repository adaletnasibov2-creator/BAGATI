/**
 * SIZE-1 S2-S6: categories that need a size (Category.requiresSize, ticked by the admin). Pure functions, no database,
 * no imports from server-only code, so the forms (client) and every publish path (server) share the same rule.
 *  - A category needs a size when it OR its parent is ticked (two levels only, lib/category-tree.ts).
 *  - In such a category every ACTIVE variant needs a non-empty size option (keys from lib/variant-matrix.ts isSizeKey:
 *    the size key of the editor, its English spelling, or the shoe-size key). The one-size value counts as a size.
 *  - A product with no active variant has no size at all.
 * While no category is ticked (every existing category starts "no") nothing here returns a blocker or a warning.
 * Texts Z1-Z7 and the two buttons were approved by the owner (SIZE-1 report section 8 and the S2 task).
 */
import { isSizeKey } from "@/lib/variant-matrix";

export const SIZE_1_TEXT = {
  /** Z1: admin category tick box (also the list badge of a category that needs a size). */
  categoryRequiresSize: "Ölçü tələb olunur",
  /** Z2: hint under Z1. */
  categoryRequiresSizeHint: "Bu kateqoriyada məhsul yalnız hər variantın ölçüsü göstərildikdə yayımlanır. Alt kateqoriyalara da aiddir.",
  /** Z3: publish blocker + checklist, the product has no (active) variants. */
  noVariants: "Bu kateqoriyada ölçü göstərilməlidir. “Məhsul seçimləri” bölməsində ölçüləri seçin (bir ölçüdürsə “Tək ölçü”).",
  /** Z4: publish blocker + checklist, one variant without a size. */
  variantWithoutSize: (variant: string) => `${variant} variantının ölçüsü göstərilməyib.`,
  /** Z5: form hint at the variant block in a size category. */
  formHint: "Bu kateqoriyada hər variantın ölçüsü olmalıdır.",
  /** Z6: badge on a live product in a size category without a size. */
  badge: "Ölçü göstərilməyib",
  /** Z7: import preview warning (the row is still imported as a draft). */
  importWarning: "Ölçü göstərilməyib. Məhsul qaralama kimi əlavə olunacaq; yayımlamaq üçün ölçüləri məhsulun səhifəsində əlavə edin.",
  /** Variant editor: select every value of one preset group. */
  selectAll: "Hamısını seç",
  /** Variant editor: remove the selected values of one preset group. */
  clearSelected: "Seçilənləri sil",
} as const;

/** The category facts the rule reads: its own tick and its parent's tick (null parent = top level). */
export type SizeCategory = { requiresSize: boolean; parent?: { requiresSize: boolean } | null };

/** True when the category or its parent is ticked. No category = no rule. */
export function categoryRequiresSize(category: SizeCategory | null | undefined): boolean {
  if (!category) return false;
  return category.requiresSize === true || category.parent?.requiresSize === true;
}

/** Same rule for a flat list of rows (id, parentId, requiresSize), as the forms and the import receive categories. */
export function categoryIdRequiresSize(
  categories: readonly { id: string; parentId?: string | null; requiresSize?: boolean | null }[],
  categoryId: string | null | undefined,
): boolean {
  if (!categoryId) return false;
  const row = categories.find((item) => item.id === categoryId);
  if (!row) return false;
  if (row.requiresSize === true) return true;
  const parent = row.parentId ? categories.find((item) => item.id === row.parentId) : null;
  return parent?.requiresSize === true;
}

/** A variant's options hold a non-empty size value (any of the size keys). */
export function variantHasSize(options: unknown): boolean {
  if (!options || typeof options !== "object" || Array.isArray(options)) return false;
  return Object.entries(options as Record<string, unknown>).some(([key, value]) =>
    isSizeKey(key) && value !== null && value !== undefined && String(value).trim() !== "");
}

type SizeVariant = { name: string; options: unknown; isActive: boolean };

/**
 * The size blockers for publishing ([] = fine). Only in a size category: no active variant -> Z3; else Z4 for every
 * active variant without a size. Inactive variants are never checked.
 */
export function sizePublicationBlockers(input: { requiresSize: boolean; variants: readonly SizeVariant[] }): string[] {
  if (!input.requiresSize) return [];
  const active = input.variants.filter((variant) => variant.isActive);
  if (!active.length) return [SIZE_1_TEXT.noVariants];
  return active.filter((variant) => !variantHasSize(variant.options))
    .map((variant) => SIZE_1_TEXT.variantWithoutSize(variant.name.trim() || "Adsız variant"));
}

/** S5: a LIVE product in a size category that would not pass the size rule (badge only; nothing is hidden or blocked). */
export function liveProductMissingSize(product: { status: string; category: SizeCategory | null | undefined; variants: readonly SizeVariant[] }): boolean {
  if (product.status !== "ACTIVE") return false;
  return sizePublicationBlockers({ requiresSize: categoryRequiresSize(product.category), variants: product.variants }).length > 0;
}

/**
 * S6: an import row in a size category whose variants carry no size gets the Z7 warning. Only rows that create a new
 * product (they are always added as drafts); an update row never changes variants or the status.
 */
export function importRowMissingSize(input: { action: "create" | "update"; requiresSize: boolean; variants: readonly { options: unknown }[] }): boolean {
  if (input.action !== "create" || !input.requiresSize) return false;
  return !input.variants.length || input.variants.some((variant) => !variantHasSize(variant.options));
}

/** The Prisma select for a product's category that the size rule needs (own tick + parent tick). */
export const sizeCategorySelect = { requiresSize: true, parent: { select: { requiresSize: true } } } as const;
