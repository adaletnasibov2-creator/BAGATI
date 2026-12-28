"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** May the summary stay in view while the list scrolls? Only when all of it fits on the screen under the folded header (64 px), with
    16 px above and below: the same rule as the product page's buy box (buyBoxFits). app/globals.css places it ([data-summary-box]). */
export const summaryFits = (height: number, screen: number) => screen >= height + 64 + 2 * 16;

/** DESIGN-POLISH-4: the right column of the cart and the checkout. Measured again whenever it or the window changes its size, and
    written straight to the element: it is look only. */
export function SummaryColumn({ className, children }: { className: string; children: ReactNode }) {
  const column = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = column.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const fits = summaryFits(box.offsetHeight, window.innerHeight);
      // A message that makes the box too tall while it stands beside a scrolled list must not send it away from the customer's eyes.
      const moved = box.parentElement !== null && box.getBoundingClientRect().top > box.parentElement.getBoundingClientRect().top + 1;
      if (fits || !moved) box.dataset.summaryBox = fits ? "fits" : "tall";
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  return <aside ref={column} data-summary-box="" className={className}>{children}</aside>;
}
