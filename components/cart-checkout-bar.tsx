"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";

/**
 * DESIGN-POLISH-4: below 1024 px the cart's total and checkout link stand above the bottom nav while the real ones, in the summary
 * at the end of the page, are still further down. A shortcut for the finger only: hidden from screen readers and out of the Tab order,
 * so both keep the one summary they had. It is fixed, so it takes no room and nothing moves when it comes or goes.
 */
export function CartCheckoutBar({ total }: { total: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const link = document.querySelector("[data-cart-checkout]");
    if (!link || typeof IntersectionObserver === "undefined") return;
    // Not all in view = further down. 62 px = the bottom nav (components/mobile-bottom-nav.tsx): behind it the link does not count as
    // seen. The room above the screen counts as in view, so a jump from the page's end to its top is noticed too.
    const observer = new IntersectionObserver((entries) => setShown(entries[entries.length - 1].intersectionRatio < 1), { rootMargin: "100000px 0px -62px 0px", threshold: [0, 1] });
    observer.observe(link);
    return () => observer.disconnect();
  }, []);

  return <div aria-hidden="true" data-cart-bar={shown ? "shown" : "hidden"} className={cx("fixed inset-x-0 bottom-[calc(62px+env(safe-area-inset-bottom))] z-30 border-t border-line bg-white transition-[opacity,transform,visibility] duration-200 ease-out motion-reduce:transition-none md:bottom-0 lg:hidden", shown ? "visible translate-y-0 opacity-100" : "invisible translate-y-3 opacity-0")}>
    <div className="container flex items-center justify-between gap-3 py-2.5">
      <p className="min-w-0 text-fg"><span className="block text-xs text-fg-muted">Cəmi</span><span className="block whitespace-nowrap text-base font-bold leading-5 tabular-nums">{total}</span></p>
      <Link href="/checkout" tabIndex={-1} className={cx(buttonClass({ size: "sm" }), "shrink-0 whitespace-nowrap")}>Sifarişi rəsmiləşdir</Link>
    </div>
  </div>;
}
