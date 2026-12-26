"use client";

import { startTransition, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createFreshPageGate } from "@/lib/fresh-page-gate";

/**
 * CLICK-FEEDBACK-1: after a successful save, `await freshPage()` refreshes the page and waits until the fresh server data
 * is on the screen. Only then show the success message and unlock the button, so nobody sees "saved" next to old numbers.
 * Errors never wait. `change` replaces the refresh when the save opens another page.
 *
 * router.refresh() runs as a React transition. The ticket is set in the same transition, so React shows it together with
 * the refreshed page, never earlier. Waiting ends after 8 seconds at the latest (lib/fresh-page-gate.ts).
 */
export function useFreshPage(): (change?: () => void) => Promise<void> {
  const router = useRouter();
  const [gate] = useState(() => createFreshPageGate());
  const [shown, setShown] = useState(0);
  useEffect(() => { gate.arrived(shown); }, [gate, shown]);
  useEffect(() => () => gate.close(), [gate]);
  return useCallback((change?: () => void) => {
    const { ticket, done } = gate.open();
    startTransition(() => {
      if (change) change(); else router.refresh();
      setShown((current) => Math.max(current, ticket));
    });
    return done;
  }, [gate, router]);
}
