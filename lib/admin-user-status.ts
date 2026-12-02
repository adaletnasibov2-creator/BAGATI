/**
 * ADMIN-ACTIONS-FIX-1 (F1): the account status control on /admin/customers/<id> and /admin/vendors/<id>.
 * Before, an active account showed an unticked "Hesabı deaktiv et" checkbox whose ticked state was sent as isActive:
 * ticking it kept the account active (and wrote USER_ACTIVATE), saving it unticked deactivated the account. Now one
 * button does exactly what its label says: it sends the opposite of the current state, as a real boolean (the API
 * schema expects z.boolean()). Same pattern as lib/admin-city-status.ts. All texts are the existing wording of the two
 * pages; the question is asked only before deactivating (activating is not asked).
 */
export const USER_STATUS_TEXT = {
  deactivate: "Hesabı deaktiv et",
  activate: "Hesabı aktiv et",
  customerConfirm: "Müştəri hesabının statusunu dəyişmək istəyirsiniz?",
  vendorConfirm: "Satıcı hesabının statusunu dəyişmək istəyirsiniz?",
} as const;

export type UserStatusKind = "customer" | "vendor";

/** The button label for an account that is currently active / inactive. */
export function userStatusButtonLabel(isActive: boolean): string {
  return isActive ? USER_STATUS_TEXT.deactivate : USER_STATUS_TEXT.activate;
}

/** The PATCH /api/admin/users body: the opposite of the current state, as a boolean. */
export function userStatusPayload(id: string, isActive: boolean): { id: string; isActive: boolean } {
  return { id, isActive: !isActive };
}

/** The question asked first: only when the click deactivates an active account. */
export function userStatusConfirm(kind: UserStatusKind, isActive: boolean): string | null {
  if (!isActive) return null;
  return kind === "vendor" ? USER_STATUS_TEXT.vendorConfirm : USER_STATUS_TEXT.customerConfirm;
}
