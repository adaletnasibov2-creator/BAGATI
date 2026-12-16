/**
 * PRODUCT-FORM-SIMPLE-2: "Bu məhsulda var:" (T3) at the top of the product page (seller and admin edit). It shows the SAVED
 * product, not what is being typed: one line per colour with its sizes and numbers, then "Cəmi N ədəd" (S12); a product without
 * colour and size gets T4. So right after a save the seller sees at once what the product has, and a mix-up is noticed.
 * Logic and texts: lib/product-form-simple-2.ts.
 */
import { productContents, PRODUCT_FORM_SIMPLE_2_TEXT as T, type ContentsProduct } from "@/lib/product-form-simple-2";
import { VARIANTS_SIMPLE_TEXT as S } from "@/lib/variants-simple-text";

export function VendorProductContents({ product }: { product: ContentsProduct }) {
  const contents = productContents(product);
  return <section data-product-contents="" aria-labelledby="product-contents-title" className="min-w-0 rounded-card border border-brand-200 bg-primary-subtle px-5 py-4 text-sm text-fg sm:px-7">
    {contents.kind === "plain"
      ? <p id="product-contents-title" className="font-semibold">{T.plain(contents.total)}</p>
      : <>
        <h2 id="product-contents-title" className="font-semibold">{T.contentsTitle}</h2>
        <ul className="mt-2 grid gap-1">{contents.lines.map((line, index) => <li key={index} data-contents-line="" className="break-words">{line}</li>)}</ul>
        <p className="mt-2 font-semibold">{S.total(contents.total)}</p>
      </>}
  </section>;
}
