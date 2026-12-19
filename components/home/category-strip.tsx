"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

const ARROW =
  "absolute top-[1.125rem] z-10 hidden h-9 w-9 place-items-center rounded-full border border-line-strong bg-white text-icon shadow-subtle transition-[opacity,background-color,color] duration-200 hover:border-primary hover:bg-primary-subtle hover:text-primary active:bg-primary-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none lg:grid";

/**
 * The home page's category circles in ONE row at every width (DESIGN-PRO-1-FIX-1; with 16 categories they used to wrap). A row that
 * does not fit scrolls: by swiping, with the keyboard (a focused link scrolls into view) and from 1024 px with two arrows in the
 * page margin, which never cover a circle. An arrow with nothing more to show is faded out but keeps its keyboard focus.
 */
export function CategoryStrip({ label, children }: { label: string; children: ReactNode }) {
  const row = useRef<HTMLElement>(null);
  const [more, setMore] = useState({ before: false, after: false });

  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const update = () => {
      const before = element.scrollLeft > 4, after = element.scrollLeft + element.clientWidth < element.scrollWidth - 4;
      setMore((current) => (current.before === before && current.after === after ? current : { before, after }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    // The names can get wider when the web font arrives.
    for (const item of element.children) observer.observe(item);
    element.addEventListener("scroll", update, { passive: true });
    return () => { observer.disconnect(); element.removeEventListener("scroll", update); };
  }, []);

  function scroll(direction: -1 | 1) {
    const element = row.current;
    if (!element) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollBy({ left: direction * element.clientWidth * 0.7, behavior: reduceMotion ? "auto" : "smooth" });
  }

  const arrow = (direction: -1 | 1) => {
    const available = direction < 0 ? more.before : more.after;
    return (
      <button
        type="button"
        aria-label={direction < 0 ? "Əvvəlki kateqoriyalar" : "Növbəti kateqoriyalar"}
        aria-disabled={!available}
        onClick={() => { if (available) scroll(direction); }}
        className={`${ARROW} ${direction < 0 ? "-left-6" : "-right-6"} ${available ? "" : "pointer-events-none opacity-0 focus-visible:opacity-50"}`}
      >
        {direction < 0 ? <ChevronLeft aria-hidden="true" size={18} /> : <ChevronRight aria-hidden="true" size={18} />}
      </button>
    );
  };
  const scrollable = more.before || more.after;

  return (
    <div className="relative">
      {scrollable && arrow(-1)}
      {/* The first and last circle take the free space (ml/mr auto), so a few categories sit in the middle on laptops and
          a long row still starts at its first circle. */}
      <nav
        ref={row}
        aria-label={label}
        className="-mx-3.5 flex gap-1 overflow-x-auto overscroll-x-contain px-2 [scrollbar-width:none] sm:gap-3 lg:mx-0 lg:gap-0 lg:px-0 lg:[&>:first-child]:ml-auto lg:[&>:last-child]:mr-auto [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </nav>
      {scrollable && arrow(1)}
    </div>
  );
}
