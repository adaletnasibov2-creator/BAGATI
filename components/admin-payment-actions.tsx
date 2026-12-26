"use client";

/**
 * EPOINT-F: the two actions of one row of /admin/payments. Owner-approved button and confirm texts; the busy text,
 * the failure text and the status label are existing words.
 *  - "Epoint-də yoxla": one status check of THIS payment (the server asks Epoint only while Epoint is enabled and a
 *    try is open; otherwise it answers with the stored status). The answer's status label is shown under the button.
 *  - "Geri ödənilib kimi qeyd et": asks first (the shared confirm dialog), then records that the money was returned in
 *    the Epoint cabinet. Never moves money. The page is refreshed afterwards.
 */
import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { ADMIN_PAYMENTS_EXISTING_TEXT as EXISTING, ADMIN_PAYMENTS_TEXT as T } from "@/lib/admin-payments-text";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { buttonClass } from "@/components/admin-ui/styles";

type Answer = { label?: unknown; error?: unknown };

async function post(url: string): Promise<{ ok: boolean; body: Answer }> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  let body: Answer = {};
  try { body = (await response.json()) as Answer ?? {}; } catch { body = {}; }
  return { ok: response.ok, body };
}

export default function AdminPaymentActions({ paymentId, canMarkRefunded }: { paymentId: string; canMarkRefunded: boolean }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState<"" | "check" | "mark">("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const base = `/api/admin/payments/${encodeURIComponent(paymentId)}`;

  async function check() {
    if (busy) return;
    setBusy("check"); setError(""); setResult("");
    try {
      const { ok, body } = await post(`${base}/check`);
      if (!ok) throw new Error(typeof body.error === "string" && body.error ? body.error : EXISTING.checkFailed);
      await freshPage();
      setResult(typeof body.label === "string" ? body.label : "");
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : EXISTING.checkFailed);
    } finally {
      setBusy("");
    }
  }

  async function markRefunded() {
    if (busy || !await confirm({ message: T.confirmRefunded, danger: true })) return;
    setBusy("mark"); setError(""); setResult("");
    try {
      const { ok, body } = await post(`${base}/refunded`);
      if (!ok) throw new Error(typeof body.error === "string" && body.error ? body.error : EXISTING.actionFailed);
      await freshPage();
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : EXISTING.actionFailed);
    } finally {
      setBusy("");
    }
  }

  return <div className="grid min-w-44 gap-2">{dialog}
    <button type="button" disabled={Boolean(busy)} onClick={() => void check()} className={buttonClass("secondary")}>{busy === "check" ? EXISTING.busy : T.check}</button>
    {canMarkRefunded && <button type="button" disabled={Boolean(busy)} onClick={() => void markRefunded()} className={buttonClass("secondary")}>{busy === "mark" ? EXISTING.busy : T.markRefunded}</button>}
    {result && <p role="status" className="text-xs text-fg-secondary">{result}</p>}
    {error && <p role="alert" className="text-xs text-red-800">{error}</p>}
  </div>;
}
