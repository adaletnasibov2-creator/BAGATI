import Link from "next/link";
import { PackageOpen } from "lucide-react";
import { categoryHref } from "@/lib/category-tree";

/**
 * Friendly state for a category page without products (or a category that is not available). Same layout as the
 * page around it; links to all products and to related categories so the visitor is never stuck.
 */
export function CategoryEmptyState({
  title = "Bu kateqoriyada hələ məhsul yoxdur. Tezliklə əlavə olunacaq.",
  detail = "Hələlik bütün məhsullara və ya yaxın kateqoriyalara baxa bilərsiniz.",
  links,
  hrefFor = categoryHref,
}: {
  title?: string;
  detail?: string;
  links: { name: string; slug: string }[];
  hrefFor?: (slug: string) => string;
}) {
  return (
    <section aria-labelledby="category-empty-title" className="rounded-card border border-line bg-white px-5 py-8 text-center sm:px-8 sm:py-10">
      <PackageOpen aria-hidden="true" size={32} strokeWidth={1.5} className="mx-auto text-primary" />
      <h2 id="category-empty-title" className="mx-auto mt-3 max-w-xl text-base font-semibold text-fg sm:text-lg">{title}</h2>
      <p className="mx-auto mt-2 max-w-xl text-sm text-fg-secondary">{detail}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link href="/products" className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-white transition-colors hover:bg-primary-hover motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Bütün məhsullar</Link>
        {links.map((link) => (
          <Link key={link.slug} href={hrefFor(link.slug)} className="inline-flex min-h-11 max-w-full items-center rounded-full border border-line-strong bg-white px-4 text-sm text-fg transition-colors hover:border-primary hover:text-primary motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
            <span className="truncate">{link.name}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
