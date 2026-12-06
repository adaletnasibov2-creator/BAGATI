import { CATALOG_SIZE_TEXTS } from "@/lib/catalog-filters";
import { sizeKeyLabel } from "@/lib/catalog-sizes";

/**
 * SIZE-2 S8-3: the sizes in the "Filtrlər" panel of /products, as chips. Native checkboxes named `size` inside the page's
 * GET form, so the chips need no script of their own and work with the keyboard (Tab, Space). The checkbox itself is visually
 * hidden; the chip next to it shows "checked" (filled) and the focus ring. Chips are at least 44 x 44 px and wrap.
 *
 * The /products page around them does need JavaScript today: with its loading.tsx the server streams the page in hidden
 * pieces that a script puts together (owner decision 2026-12-06: keep the loading screen). This is not special to the sizes:
 * the price and stock fields of the same form are affected too.
 */
export function CatalogSizeFilter({ offered, chosen }: { offered: readonly string[]; chosen: readonly string[] }) {
  if (!offered.length) return null;
  return <fieldset data-catalog-size-filter="" aria-describedby="catalog-size-hint" className="min-w-0 sm:col-span-2">
    <legend className="mb-2 text-sm font-medium text-fg">{CATALOG_SIZE_TEXTS.legend}</legend>
    <div className="flex flex-wrap gap-2">
      {offered.map((size) => <label key={size} className="relative cursor-pointer">
        <input type="checkbox" name="size" value={size} defaultChecked={chosen.includes(size)} className="peer sr-only"/>
        <span className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-line-strong bg-white px-3 text-sm font-medium text-fg transition-colors hover:border-primary peer-checked:border-primary peer-checked:bg-primary peer-checked:text-white peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus motion-reduce:transition-none">{sizeKeyLabel(size)}</span>
      </label>)}
    </div>
    <p id="catalog-size-hint" className="mt-2 text-xs text-fg-muted">{CATALOG_SIZE_TEXTS.hint}</p>
  </fieldset>;
}
