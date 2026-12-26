/** SMALL-FIXES-3 (2): the numbers in the seller header and menu. conversations = null while messaging is OFF. */
export type VendorHeaderCounts = { unread: number; newInquiries: number; conversations: number | null };

/** Browser event: something the seller did changed one of the numbers without refreshing the page (a chat was read). */
export const VENDOR_COUNTS_EVENT = "bagati:vendor-counts";

export function notifyVendorCountsChanged(): void {
  try { window.dispatchEvent(new Event(VENDOR_COUNTS_EVENT)); } catch { /* not in a browser */ }
}

/**
 * At most one request at a time. Calls that arrive while one is running are answered together by ONE more request
 * afterwards, so fast clicking through pages never piles requests up. A failed request changes nothing on the screen.
 */
export function createCountsLoader(load: () => Promise<void>): () => Promise<void> {
  let running = false, again = false;
  return async () => {
    if (running) { again = true; return; }
    running = true;
    try {
      do { again = false; await load().catch(() => undefined); } while (again);
    } finally { running = false; }
  };
}
