/**
 * FIRST-DAY-1 (D4): sorts the store blockers (getStorePublicationBlockers, unchanged) for the SELLER's eyes. Reading
 * only: every decision still uses the full list.
 *  - `own`: what is shown as a plain list (as before).
 *  - `admin`: the points only the administrator can finish, shown under "Administrator yoxlayır". Only after the store was
 *    sent (PENDING_REVIEW) or approved (ACTIVE). In a draft or rejected store nothing is being checked, so these points
 *    are left out there: the list of what is needed for the review (D3) is shown instead (owner decision).
 *  - The plan sentence is left out when `hidePlanWording` is set (before approval, or with a free grant).
 * A suspended store keeps the plain list.
 */
import { STORE_BLOCKER_TEXT } from "@/lib/store-blocker-text";

const ADMIN_POINTS: readonly string[] = [STORE_BLOCKER_TEXT.notApproved, STORE_BLOCKER_TEXT.hidden, STORE_BLOCKER_TEXT.legalNotApproved];

export function sellerStoreBlockers(blockers: readonly string[], store: { status: string; hidePlanWording: boolean; /** The D3 list next to it already names the missing legal fields. */ legalListed?: boolean }): { own: string[]; admin: string[] } {
  const readable = blockers.filter((blocker) => !(store.hidePlanWording && blocker === STORE_BLOCKER_TEXT.planRequired) && !(store.legalListed && blocker.startsWith(STORE_BLOCKER_TEXT.legalIncompletePrefix)));
  if (store.status === "SUSPENDED") return { own: readable, admin: [] };
  const sent = store.status === "PENDING_REVIEW" || store.status === "ACTIVE";
  return {
    own: readable.filter((blocker) => !ADMIN_POINTS.includes(blocker)),
    admin: sent ? readable.filter((blocker) => ADMIN_POINTS.includes(blocker)) : [],
  };
}
