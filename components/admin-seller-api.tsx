"use client";

/**
 * SELLER-API-1 Stage B: the two admin actions of /admin/seller-api — the GLOBAL emergency switch (A3-A6, reason A7) and
 * revoking one store's key (T10, reason A7). Owner-approved texts (lib/seller-api-text.ts) and existing admin words
 * (lib/seller-api-admin-text.ts) only. Both ask first (the shared confirm dialog) and refresh the page afterwards.
 */
import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { buttonClass, inputClass } from "@/components/admin-ui/styles";
import { SELLER_API_TEXT as T } from "@/lib/seller-api-text";
import { SELLER_API_ADMIN_EXISTING_TEXT as EXISTING } from "@/lib/seller-api-admin-text";

async function post(url: string, body: unknown): Promise<string | null> {
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return null;
    const answer = await response.json().catch(() => ({})) as { error?: unknown };
    return typeof answer.error === "string" && answer.error ? answer.error : EXISTING.failed;
  } catch {
    return EXISTING.failed;
  }
}

export function AdminSellerApiSwitch({ enabled }: { enabled: boolean }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    if (busy) return;
    if (reason.trim().length < 8) { setError(EXISTING.reasonRequired); return; }
    if (!(await confirm({ message: enabled ? T.admin.confirmOff : T.admin.confirmOn, confirmLabel: enabled ? T.admin.turnOff : T.admin.turnOn, cancelLabel: EXISTING.close, danger: enabled }))) return;
    setBusy(true); setError("");
    const failure = await post("/api/admin/seller-api/switch", { enabled: !enabled, reason });
    if (!failure) await freshPage();
    setBusy(false);
    if (failure) { setError(failure); return; }
    setReason("");
  }
  return <div className="mt-4 grid gap-3" data-admin-seller-api-switch={enabled ? "on" : "off"}>
    <label className="grid gap-1 text-sm font-medium text-fg">{T.admin.reason}
      <textarea className={inputClass} rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}/>
    </label>
    {error && <p role="alert" className="text-sm font-medium text-red-800">{error}</p>}
    <button type="button" onClick={() => void toggle()} disabled={busy} className={buttonClass(enabled ? "danger" : "primary", "w-fit")}>{busy ? EXISTING.busy : enabled ? T.admin.turnOff : T.admin.turnOn}</button>
    {dialog}
  </div>;
}

export function AdminSellerApiRevoke({ keyId }: { keyId: string }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function revoke() {
    if (busy) return;
    if (reason.trim().length < 8) { setError(EXISTING.reasonRequired); return; }
    if (!(await confirm({ message: T.revokeConfirm, confirmLabel: T.revoke, cancelLabel: EXISTING.close, danger: true }))) return;
    setBusy(true); setError("");
    const failure = await post(`/api/admin/seller-api/keys/${encodeURIComponent(keyId)}/revoke`, { reason });
    if (!failure) await freshPage();
    setBusy(false);
    if (failure) setError(failure);
  }
  return <div className="grid min-w-[220px] gap-2" data-admin-seller-api-revoke>
    <label className="grid gap-1 text-xs font-medium text-fg-secondary">{T.adminRevokeReason}
      <input className={inputClass} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}/>
    </label>
    {error && <p role="alert" className="text-xs font-medium text-red-800">{error}</p>}
    <button type="button" onClick={() => void revoke()} disabled={busy} className={buttonClass("danger", "w-fit")}>{busy ? EXISTING.busy : T.revoke}</button>
    {dialog}
  </div>;
}
