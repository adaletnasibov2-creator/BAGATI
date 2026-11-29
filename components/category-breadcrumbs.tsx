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
    <nav aria-label="Breadcrumb" className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted ${className}`}>
      {crumbs.map((crumb, index) => (
        <span key={`${crumb.name}-${index}`} className="flex min-w-0 items-center gap-2">
          {index > 0 && <ChevronRight aria-hidden="true" size={14} className="shrink-0" />}
          {crumb.href ? (
            <Link href={crumb.href} className="hover:text-emerald">{crumb.name}</Link>
          ) : (
            <span aria-current="page" className="min-w-0 truncate text-ink">{crumb.name}</span>
          )}
        </span>
      ))}
    </nav>
    </>
  );
}
