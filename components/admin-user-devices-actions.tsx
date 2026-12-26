"use client";

/**
 * DEVICES-1: the admin's buttons on /admin/security-center/devices (POST /api/admin/users/<id>/devices). Every action
 * asks first (D14-D17), shows the server's result (D19) and refreshes the list. Texts: lib/devices-text.ts.
 */
import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { buttonClass } from "@/components/admin-ui/styles";
import { DEVICES_1_REUSED as R, DEVICES_1_TEXT as T } from "@/lib/devices-text";

type Action = { action: "close"; sessionId: string } | { action: "close-all" } | { action: "block"; sessionId: string } | { action: "unblock"; blockId: string };

function useDeviceAction(userId: string) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(body: Action, question: string, danger = false) {
    if (busy || !await confirm({ message: question, danger })) return;
    setBusy(true); setResult(null);
    try {
      const response = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/devices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (response.ok) await freshPage();
      setResult(response.ok ? { ok: true, text: data.message || T.closed } : { ok: false, text: data.error || R.failed });
    } catch { setResult({ ok: false, text: R.failed }); }
    finally { setBusy(false); }
  }
  const message = result && <p role={result.ok ? "status" : "alert"} className={`text-xs ${result.ok ? "text-emerald-800" : "text-red-700"}`}>{result.text}</p>;
  return { run, busy, dialog, message };
}

/** Buttons of one device row. Old sessions (no device cookie) can be closed, never blocked. */
export function AdminDeviceRowActions({ userId, device }: { userId: string; device: { sessionId: string | null; blockId: string | null; state: "active" | "closed" | "expired" | "blocked"; blockable: boolean } }) {
  const { run, busy, dialog, message } = useDeviceAction(userId);
  return <div className="grid gap-1">
    <div className="flex flex-wrap gap-2">
      {device.state === "active" && device.sessionId && <button type="button" disabled={busy} onClick={() => void run({ action: "close", sessionId: device.sessionId! }, T.confirmClose)} className={buttonClass("secondary", "min-h-11 px-3")}>{busy ? R.closing : R.close}</button>}
      {device.state !== "blocked" && device.blockable && device.sessionId && <button type="button" disabled={busy} onClick={() => void run({ action: "block", sessionId: device.sessionId! }, T.confirmBlock, true)} className={buttonClass("danger", "min-h-11 px-3")}>{T.block}</button>}
      {device.state === "blocked" && device.blockId && <button type="button" disabled={busy} onClick={() => void run({ action: "unblock", blockId: device.blockId! }, T.confirmUnblock)} className={buttonClass("secondary", "min-h-11 px-3")}>{T.unblock}</button>}
    </div>
    {message}{dialog}
  </div>;
}

/** "Bütün cihazları bağla" (D11) for the whole account. */
export function AdminCloseAllDevices({ userId }: { userId: string }) {
  const { run, busy, dialog, message } = useDeviceAction(userId);
  return <div className="grid gap-1">
    <button type="button" disabled={busy} onClick={() => void run({ action: "close-all" }, T.confirmCloseAll, true)} className={buttonClass("danger", "min-h-11 w-fit px-4")}>{busy ? R.closing : T.closeAll}</button>
    {message}{dialog}
  </div>;
}
