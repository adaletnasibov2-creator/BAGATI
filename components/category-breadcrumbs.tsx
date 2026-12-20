import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { Crumb } from "@/lib/category-tree";
import { breadcrumbJsonLd, serializeJsonLd } from "@/lib/structured-data";

/** PILOT-READY-1: `jsonLd` adds the BreadcrumbList for the same crumbs (public category pages only, not previews). */
export function CategoryBreadcrumbs({ crumbs, className = "", jsonLd = false }: { crumbs: Crumb[]; className?: string; jsonLd?: boolean }) {
  const structuredData = jsonLd ? breadcrumbJsonLd(crumbs) : null;
  return (
    <>
    {structuredData && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }}/>}
    <nav aria-label="Breadcrumb" className={`flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-fg-muted max-sm:-mt-2.5 ${className}`}>
      {crumbs.map((crumb, index) => (
        <span key={`${crumb.name}-${index}`} className="flex min-w-0 items-center gap-1.5">
          {index > 0 && <ChevronRight aria-hidden="true" size={14} className="shrink-0" />}
          {crumb.href ? (
            <Link href={crumb.href} className="inline-flex min-h-11 items-center rounded-sm hover:text-primary hover:underline sm:min-h-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">{crumb.name}</Link>
          ) : (
            <span aria-current="page" className="min-w-0 truncate text-fg">{crumb.name}</span>
          )}
        </span>
      ))}
    </nav>
    </>
  );
}
