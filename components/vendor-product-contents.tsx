/**
 * PRODUCT-FORM-SIMPLE-2: "Bu məhsulda var:" (T3) in the product forms (seller and admin): one line per colour with its sizes and
 * numbers, then "Cəmi N ədəd" (S12); a product without colour and size gets T4. VARIANTS-FIX-3 (owner, 2026-12-25): it shows what
 * is in the form NOW and changes while the seller types, under the colour cards, in the new-product form too.
 * Logic and texts: lib/product-form-simple-2.ts.
 */
import { productContents, PRODUCT_FORM_SIMPLE_2_TEXT as T, type ContentsProduct } from "@/lib/product-form-simple-2";
import { ColourDot } from "@/components/vendor-variant-stock-grid";
import { colourDot } from "@/lib/variant-size-sets";
import { VARIANTS_SIMPLE_TEXT as S } from "@/lib/variants-simple-text";

/** "Qara: S – 3": the colour in bold with its dot. A line that starts with no known colour stays plain text. */
function Line({ line }: { line: string }) {
  const name = line.split(/: | – /)[0];
  return colourDot(name) === null ? <>{line}</> : <span className="flex items-start gap-2"><ColourDot colour={name}/><span className="min-w-0"><b className="font-semibold">{name}</b>{line.slice(name.length)}</span></span>;
}

export function VendorProductContents({ product }: { product: ContentsProduct }) {
  const contents = productContents(product);
  return <section data-product-contents="" aria-labelledby="product-contents-title" className="min-w-0 rounded-card border border-brand-200 bg-primary-subtle px-5 py-4 text-base text-fg sm:px-7">
    {contents.kind === "plain"
      ? <p id="product-contents-title" className="font-semibold">{T.plain(contents.total)}</p>
      : <>
        <h2 id="product-contents-title" className="font-semibold">{T.contentsTitle}</h2>
        <ul className="mt-2 grid gap-1.5">{contents.lines.map((line, index) => <li key={index} data-contents-line="" className="break-words"><Line line={line}/></li>)}</ul>
        <p className="mt-2 font-semibold">{S.total(contents.total)}</p>
      </>}
  </section>;
}
