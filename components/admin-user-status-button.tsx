"use client";

import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { buttonClass } from "@/components/admin-ui/styles";
import { userStatusButtonLabel, userStatusConfirm, userStatusPayload, type UserStatusKind } from "@/lib/admin-user-status";

/**
 * ADMIN-ACTIONS-FIX-1 (F1): one button per account on /admin/customers/<id> and /admin/vendors/<id> that does what its
 * label says ("Hesabı deaktiv et" on an active account, "Hesabı aktiv et" on an inactive one). Deactivating asks the
 * page's existing question first. Messages reuse the wording of AdminMutationForm ("Gözləyin…", "Dəyişiklik yadda
 * saxlanıldı.", "Əməliyyat tamamlanmadı"), exactly like AdminCityStatusButton.
 */
export function AdminUserStatusButton({ userId, isActive, kind }: { userId: string; isActive: boolean; kind: UserStatusKind }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function toggle() {
    if (busy) return;
    const question = userStatusConfirm(kind, isActive);
    if (question && !(await confirm({ message: question, danger: true }))) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      const response = await fetch("/api/admin/users", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(userStatusPayload(userId, isActive)) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Əməliyyat tamamlanmadı");
      await freshPage();
      setSuccess(result.message || "Dəyişiklik yadda saxlanıldı.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Əməliyyat tamamlanmadı");
    } finally {
      setBusy(false);
    }
  }

  return <div className="mt-4 grid gap-2">{dialog}
    <button type="button" disabled={busy} onClick={() => void toggle()} className={buttonClass(isActive ? "danger" : "secondary", "w-fit")}>{busy ? "Gözləyin…" : userStatusButtonLabel(isActive)}</button>
    {error && <p role="alert" className="rounded-control bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {success && <p role="status" className="rounded-control bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
  </div>;
}
