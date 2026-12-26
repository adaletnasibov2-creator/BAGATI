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
  /** How many cards the shelf has, so the first paint already knows whether they all fit (DESIGN-POLISH-1B). */
  count?: number;
};

const ARROW =
  "aria-disabled:opacity-40 grid h-11 w-11 place-items-center rounded-full border border-line-strong bg-white text-icon transition-[background-color,border-color,color,transform] hover:border-primary hover:bg-primary-subtle hover:text-primary active:bg-primary-tint motion-safe:active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none";

/**
 * Where the arrows show (never on phones): only while the cards do not fit. The numbers are the columns of
 * PRODUCT_SHELF_TRACK_CLASS (2 from 640 px, 3, 4, then 6 from 1280 px). Known from the count alone, so the server already
 * leaves them out and "Hamısına bax" does not move when the page starts.
 */
export function shelfArrowsClass(count = Infinity): string {
  if (count <= 2) return "hidden";
  if (count <= 3) return "hidden sm:flex md:hidden";
  if (count <= 4) return "hidden sm:flex lg:hidden";
  if (count <= 6) return "hidden sm:flex xl:hidden";
  return "hidden sm:flex";
}

export function ProductShelf({ id, eyebrow, title, href, actionLabel, children, className = "container pb-3 pt-1 sm:py-5", count }: ProductShelfProps) {
  const shelfRef = useRef<HTMLDivElement>(null);

  // DESIGN-PRO-1-FIX-1: an arrow with nothing more to show is greyed out (it used to look active and do nothing).
  const [more, setMore] = useState({ before: true, after: true });
  // DESIGN-POLISH-1B: nothing on either side = every card fits = no arrows at all.
  const overflows = more.before || more.after;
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
        {overflows && <div className={`${shelfArrowsClass(count)} items-center gap-1.5`}>
          <button type="button" aria-label={`${title}: əvvəlki məhsullar`} aria-disabled={!more.before} onClick={() => scroll(-1)} className={ARROW}>
            <ChevronLeft aria-hidden="true" size={20} />
          </button>
          <button type="button" aria-label={`${title}: növbəti məhsullar`} aria-disabled={!more.after} onClick={() => scroll(1)} className={ARROW}>
            <ChevronRight aria-hidden="true" size={20} />
          </button>
        </div>}
      </HomeSectionHeading>
      {/* From 640 px the row has some inner space on every side (taken back by the negative margins): a scrolling box cuts off
          what leaves it, and the lifted card and its shadow need that room. */}
      <div
        ref={shelfRef}
        role="region"
        aria-label={`${title} məhsulları`}
        tabIndex={0}
        className={`${PRODUCT_SHELF_TRACK_CLASS} overflow-x-auto overscroll-x-contain scroll-smooth snap-x snap-mandatory pb-1 outline-none max-sm:-mr-3.5 max-sm:pr-3.5 sm:-mx-4 sm:-mb-7 sm:-mt-3 sm:scroll-px-4 sm:px-4 sm:pb-8 sm:pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2`}
      >
        {children}
      </div>
    </section>
  );
}
