"use client";

import { startTransition, useEffect, useRef, useState } from "react";

/** A waiting page change is looked at again every 80 ms, at most 250 times (20 seconds). Then it rests, whatever happened. */
export const WAKE_STEP_MS = 80, WAKE_MAX_LOOKS = 250;

/** The small machine behind NavigationWake, without React, so that scripts/products-links-1.test.ts can run it. */
export function createNavigationWaker(look: () => void) {
  let left = 0, drawnSearch = location.search, timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    left = 0;
  };
  const step = () => {
    timer = undefined;
    if (left <= 0) return;
    left -= 1;
    look();
    timer = setTimeout(step, WAKE_STEP_MS);
  };
  const watch = () => {
    left = WAKE_MAX_LOOKS;
    timer ??= setTimeout(step, WAKE_STEP_MS);
  };
  return {
    /** The new page is drawn: stop at once. */
    arrived() {
      drawnSearch = location.search;
      stop();
    },
    /** A link to this same page that Next.js handles itself (it has prevented the browser's own page load). */
    onClick(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (event.defaultPrevented && link && link.origin === location.origin && link.pathname === location.pathname && link.search !== location.search) watch();
    },
    /** Back and forward: the address has changed already, the page not yet. */
    onPopState() {
      if (location.search !== drawnSearch) watch();
    },
    stop,
  };
}

/**
 * PRODUCTS-LINKS-1: shows nothing. It makes sure that a finished page change on /products is really drawn.
 *
 * The fault is in the React inside Next.js 15: a page change that stays on the same page waits for its data behind the
 * page's loading screen (loading.tsx). When the last piece is already there at the moment React asks for it, React gets
 * the "data is here" signal while it is drawing, drops it, and the finished page stays invisible until something else on
 * the page updates (a scroll, for example). It needs a fast answer, so it came and went: on a fast connection about nine
 * clicks of ten on a category, on the next page or on the × did nothing, and "back" could show the new address with the
 * old products.
 *
 * So while such a change is on its way, this component makes tiny updates of its own; each one lets React look again.
 * They are transitions: they do not interrupt React's work on the new page, also on a slow phone. It stops in the moment
 * the new page is drawn, and after WAKE_MAX_LOOKS looks at the latest. Links, addresses and requests are not touched.
 * This can go when Next.js brings a React that keeps the signal.
 *
 * `page`: the query the server made this page for. It comes with the new products, so a change of it means "drawn".
 */
export function NavigationWake({ page }: { page: string }) {
  const [, update] = useState(0);
  const waker = useRef<ReturnType<typeof createNavigationWaker> | null>(null);

  useEffect(() => {
    const current = createNavigationWaker(() => startTransition(() => update((count) => count + 1)));
    waker.current = current;
    window.addEventListener("click", current.onClick);
    window.addEventListener("popstate", current.onPopState);
    return () => {
      current.stop();
      window.removeEventListener("click", current.onClick);
      window.removeEventListener("popstate", current.onPopState);
    };
  }, []);

  useEffect(() => waker.current?.arrived(), [page]);

  return null;
}
