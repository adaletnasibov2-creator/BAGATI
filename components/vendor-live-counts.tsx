"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Bell } from "lucide-react";
import { focusRing } from "@/components/ui/cx";
import { createCountsLoader, VENDOR_COUNTS_EVENT, type VendorHeaderCounts } from "@/lib/vendor-counts-event";

const Counts = createContext<VendorHeaderCounts | null>(null);

/** The current numbers, or null outside the seller layout. */
export const useVendorCounts = () => useContext(Counts);

/**
 * SMALL-FIXES-3 (2): the seller layout stays on the screen while the seller moves between pages, so its numbers were as old
 * as the last full load. Now one small request (GET order-alerts?counts=1) reads them again after a move to another page and
 * after a chat was read. No timer: a seller who stays on a page costs nothing.
 *
 * `counts` is a new object each time the server renders the layout (first load, a page refresh after an action). Numbers
 * read before that belong to the older object and are dropped, so the newest server numbers always win.
 */
export function VendorLiveCounts({ storeId, counts, children }: { storeId: string; counts: VendorHeaderCounts; children: ReactNode }) {
  const pathname = usePathname();
  const [fetched, setFetched] = useState<{ from: VendorHeaderCounts; value: VendorHeaderCounts } | null>(null);
  const latest = useRef(counts);
  useEffect(() => { latest.current = counts; }, [counts]);
  const [reload] = useState(() => createCountsLoader(async () => {
    const from = latest.current;
    const response = await fetch(`/api/vendor/${encodeURIComponent(storeId)}/order-alerts?counts=1`, { cache: "no-store" });
    if (response.ok) setFetched({ from, value: await response.json() as VendorHeaderCounts });
  }));

  // The first page came with fresh numbers from the server; only a move to another page asks again.
  const shownPath = useRef(pathname);
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    void reload();
  }, [pathname, reload]);

  useEffect(() => {
    const onChanged = () => { void reload(); };
    window.addEventListener(VENDOR_COUNTS_EVENT, onChanged);
    return () => window.removeEventListener(VENDOR_COUNTS_EVENT, onChanged);
  }, [reload]);

  return <Counts.Provider value={fetched?.from === counts ? fetched.value : counts}>{children}</Counts.Provider>;
}

/** The bell in the seller header (moved here from the layout unchanged; its number is live now). */
export function VendorBell({ storeId }: { storeId: string }) {
  const unread = useVendorCounts()?.unread ?? 0;
  return <Link href={`/vendor/${storeId}/notifications`} aria-label={`Bildirişlər${unread ? `, ${unread} oxunmamış` : ""}`} className={`relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-fg transition-colors hover:bg-primary-subtle ${focusRing}`}><Bell size={18} aria-hidden="true"/>{unread > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[9px] font-semibold text-white">{unread > 9 ? "9+" : unread}</span>}</Link>;
}
