/**
 * CLICK-FEEDBACK-1: the waiting rules behind components/use-fresh-page.ts. Pure: no React, no browser.
 *
 * Every refresh gets a ticket. Its promise resolves once, by whichever comes first:
 *  - arrived(ticket): the refreshed page is on the screen (a newer ticket also answers the older ones);
 *  - close(): the component left the page (the fresh data removed it, or the person went elsewhere);
 *  - FRESH_PAGE_WAIT_MS: a slow or lost answer never blocks a button for longer.
 * It never rejects: the save itself has already succeeded, so a slow refresh is not an error.
 */
export const FRESH_PAGE_WAIT_MS = 8_000;

export type FreshPageGate = {
  open: () => { ticket: number; done: Promise<void> };
  arrived: (ticket: number) => void;
  close: () => void;
};

export function createFreshPageGate(waitMs: number = FRESH_PAGE_WAIT_MS): FreshPageGate {
  const waiting = new Map<number, () => void>();
  let last = 0;
  return {
    open() {
      const ticket = ++last;
      const done = new Promise<void>((resolve) => {
        const timer = setTimeout(finish, waitMs);
        function finish() { clearTimeout(timer); waiting.delete(ticket); resolve(); }
        waiting.set(ticket, finish);
      });
      return { ticket, done };
    },
    arrived(ticket) { for (const [open, finish] of [...waiting]) if (open <= ticket) finish(); },
    close() { for (const finish of [...waiting.values()]) finish(); },
  };
}
