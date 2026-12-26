"use client";

import { useEffect, useRef, useState } from "react";
import { HEADER_BAR, nextHeaderFold, type HeaderFold } from "@/components/header-fold";

/** What keeps the header open: an open menu, a search field in use, or a keyboard focus anywhere in it. */
const HOLDS = "details[open], [aria-expanded='true'], input:focus, select:focus, :focus-visible";

export function StickyHeader({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const header = ref.current;
    if (!header) return;
    let now: HeaderFold = { folded: false, turn: window.scrollY };

    const update = () => setScrolled(window.scrollY > 12);
    // Written straight to the element, not through React state: that would come one frame late, and after a jump to the top that
    // frame would show an empty strip. "instant" opens without a movement, for the same reason (app/globals.css).
    const updateFold = () => {
      const end = document.documentElement.scrollHeight - window.innerHeight;
      const contentTop = header.nextElementSibling?.getBoundingClientRect().top ?? 0;
      const next = nextHeaderFold(now, { y: Math.max(0, Math.min(window.scrollY, end)), contentTop, held: header.querySelector(HOLDS) !== null });
      if (next.folded !== now.folded) header.dataset.fold = next.folded ? "folded" : contentTop > HEADER_BAR ? "instant" : "open";
      now = next;
    };
    const onScroll = () => { update(); updateFold(); };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    // The folded row stays in the Tab order; a focus on it, or on the search field, opens the whole header at once.
    header.addEventListener("focusin", updateFold);
    return () => {
      window.removeEventListener("scroll", onScroll);
      header.removeEventListener("focusin", updateFold);
    };
  }, []);

  return (
    <header
      ref={ref}
      data-scrolled={scrolled || undefined}
      className="bagati-sticky-header bagati-on-head text-white"
    >
      {children}
    </header>
  );
}
