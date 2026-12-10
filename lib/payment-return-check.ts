/**
 * EPOINT-FIX-1 (G3): the rule of the order page's return check (components/epoint-return-check.tsx). Pure, browser-safe.
 *
 * Coming back from the bank, the page asks the server once (POST /api/payments/epoint/reconcile). When the answer is
 * "still PENDING, and a started bank try is open" (`processing`), the bank may simply not have finished yet. Then the
 * page waits and asks again, up to RECHECK_DELAYS_MS.length more times (about 10 seconds in all), keeping the existing
 * "Ödəniş bankdan yoxlanılır" line. Only after the last check does it show STILL_PROCESSING_TEXT. Any other answer
 * (paid, declined, error, rate limited) shows the server's `message` at once, exactly as before.
 *
 * Re-checks per return: 3 (4 requests). The reconcile limit is 20 per 10 minutes per account (SEC-FIX-2 L8).
 */
export const RECHECK_DELAYS_MS = [3_000, 3_000, 4_000] as const;

/** Owner-approved (2026-12-10): still not confirmed after the re-checks. */
export const STILL_PROCESSING_TEXT = "Ödəniş hələ bankdan təsdiqlənməyib. Bir neçə saniyə sonra səhifəni yeniləyin.";

export type ReturnCheckAnswer = { ok: boolean; status?: unknown; message?: string; processing?: unknown };
/** wait = ask again after delayMs; still = show STILL_PROCESSING_TEXT; answer = show the server's message (as before). */
export type ReturnCheckStep = { kind: "wait"; delayMs: number } | { kind: "still" } | { kind: "answer" };

/** `checksDone` = how many answers were received so far (1 after the first). */
export function returnCheckStep(answer: ReturnCheckAnswer, checksDone: number): ReturnCheckStep {
  const stillProcessing = answer.ok && answer.status === "PENDING" && answer.processing === true;
  if (!stillProcessing) return { kind: "answer" };
  const delayMs = RECHECK_DELAYS_MS[checksDone - 1];
  return delayMs === undefined ? { kind: "still" } : { kind: "wait", delayMs };
}
