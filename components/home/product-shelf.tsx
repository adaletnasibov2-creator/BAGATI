"use client";

import { PRODUCT_SHELF_TRACK_CLASS } from "@/components/product-layout";
import { HomeSectionHeading } from "@/components/home/section-heading";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type ProductShelfProps = {
  id: string;
  eyebrow: string;
  title: string;
  href: string;
  actionLabel: string;
  children: React.ReactNode;
  /** PILOT-READY-1: the section box; the product page passes its own spacing (it already sits in a container). */
  className?: string;
};

export function ProductShelf({ id, eyebrow, title, href, actionLabel, children, className = "container pb-3 pt-1 sm:py-5" }: ProductShelfProps) {
  const shelfRef = useRef<HTMLDivElement>(null);

  // DESIGN-PRO-1-FIX-1: an arrow with nothing more to show is greyed out (it used to look active and do nothing).
  const [more, setMore] = useState({ before: true, after: true });
  useEffect(() => {
    const shelf = shelfRef.current;
    if (!shelf) return;
    const update = () => {
      const before = shelf.scrollLeft > 4, after = shelf.scrollLeft + shelf.clientWidth < shelf.scrollWidth - 4;
      setMore((current) => (current.before === before && current.after === after ? current : { before, after }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(shelf);
    shelf.addEventListener("scroll", update, { passive: true });
    return () => { observer.disconnect(); shelf.removeEventListener("scroll", update); };
  }, []);

  function scroll(direction: -1 | 1) {
    const shelf = shelfRef.current;
    if (!shelf) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    shelf.scrollBy({ left: direction * Math.max(shelf.clientWidth * 0.8, 240), behavior: reduceMotion ? "auto" : "smooth" });
  }

  return (
    <section className={className} aria-labelledby={`${id}-title`}>
      <HomeSectionHeading id={`${id}-title`} eyebrow={eyebrow} title={title} href={href} actionLabel={actionLabel}>
        <div className="hidden items-center gap-1.5 sm:flex">
          <button type="button" aria-label={`${title}: əvvəlki məhsullar`} aria-disabled={!more.before} onClick={() => scroll(-1)} className="aria-disabled:opacity-40 grid h-11 w-11 place-items-center rounded-full border border-line-strong bg-white text-icon transition-colors hover:border-primary hover:bg-primary-subtle hover:text-primary active:bg-primary-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none">
            <ChevronLeft aria-hidden="true" size={20} />
          </button>
          <button type="button" aria-label={`${title}: növbəti məhsullar`} aria-disabled={!more.after} onClick={() => scroll(1)} className="aria-disabled:opacity-40 grid h-11 w-11 place-items-center rounded-full border border-line-strong bg-white text-icon transition-colors hover:border-primary hover:bg-primary-subtle hover:text-primary active:bg-primary-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none">
            <ChevronRight aria-hidden="true" size={20} />
          </button>
        </div>
      </HomeSectionHeading>
      <div
        ref={shelfRef}
        role="region"
        aria-label={`${title} məhsulları`}
        tabIndex={0}
        className={`${PRODUCT_SHELF_TRACK_CLASS} overflow-x-auto overscroll-x-contain scroll-smooth snap-x snap-mandatory pb-1 outline-none max-sm:-mr-3.5 max-sm:pr-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2`}
      >
        {children}
      </div>
    </section>
  );
}
