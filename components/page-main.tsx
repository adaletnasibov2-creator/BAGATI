"use client";

import type { ReactNode } from "react";

/** Adds nothing to the HTML: it only stands between <main> and the page (see PageMain). */
function PageSlot({ children }: { children: ReactNode }) {
  return children;
}

/**
 * The customer layout's <main>. The HTML is exactly `<main className>{children}</main>`.
 *
 * HYDRATION-1 (React error #418 on 1-20 % of full page loads): the page element a layout gets carries its folder's
 * error.tsx as a script reference, so in the browser it is "not ready" until that small script has loaded. The React
 * inside Next.js 15 has a fault here: when a direct child of an HTML element becomes ready in the middle of hydration,
 * React starts the HTML element again without going back to its place in the server's HTML, and reports a difference
 * that does not exist. Starting a component again is safe, so the page must not be a direct child of <main>.
 * Keep PageSlot, and keep both in this client file (made on the server, the slot itself could be "not ready").
 * React 19.3 fixed the fault; this can go when Next.js brings that version.
 */
export function PageMain({ className, children }: { className?: string; children: ReactNode }) {
  return <main className={className}><PageSlot>{children}</PageSlot></main>;
}
