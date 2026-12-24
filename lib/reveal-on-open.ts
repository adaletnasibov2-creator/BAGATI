/**
 * ADMIN-EDIT-SCROLL-1: when a click opens or fills a form that sits far from the clicked button (the admin category
 * form is above the list; a row can be far down), bring the form into view and put the cursor in its first field.
 * The element's own scroll-margin-top (e.g. Tailwind scroll-mt-24) keeps it below the sticky header. Smooth only
 * when the person has not asked for reduced motion; otherwise an instant jump. Browser-only; does nothing without
 * an element (or once the element has left the page).
 */
export function revealElement(element: HTMLElement | null | undefined, options: { block?: ScrollLogicalPosition; focus?: HTMLElement | null } = {}): void {
  if (!element || !element.isConnected) return;
  const reduceMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: options.block ?? "start" });
  const target = options.focus === undefined ? firstFormField(element) : options.focus;
  // preventScroll: the scroll above decides the position; focusing must not jump again.
  target?.focus({ preventScroll: true });
}

/** First field a person can type in or choose from (no hidden or disabled ones). */
export function firstFormField(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])");
}
