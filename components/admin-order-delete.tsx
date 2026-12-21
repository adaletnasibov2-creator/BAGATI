"use client";

/**
 * ADMIN-ORDER-DELETE-1: "Sifarişi sil" on the admin order page, shown only for a deletable order to the OWNER or a CEO
 * with the orders "change" tick (the server decides both again). Asks first in the shared confirm dialog (title = the
 * page's own order number line, the approved warning, "Bəli, sil" / the dialog's own "Ləğv et"), then posts once. On
 * success it says "Sifariş silindi." and goes back to the order list; a refusal shows the server's text.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { buttonClass } from "@/components/admin-ui/styles";
import { ADMIN_ORDER_DELETE_EXISTING_TEXT as EXISTING, ADMIN_ORDER_DELETE_TEXT as T, adminOrderRef } from "@/lib/admin-order-delete-text";

const LIST = "/admin/orders";

export default function AdminOrderDelete({ orderId }: { orderId: string }) {
  const router = useRouter();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => { router.replace(LIST); router.refresh(); }, 1200);
    return () => window.clearTimeout(timer);
  }, [done, router]);

  async function remove() {
    if (busy || done) return;
    if (!await confirm({ title: `Sifariş · ${adminOrderRef(orderId)}`, message: T.confirm, confirmLabel: T.confirmButton, danger: true })) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/admin/order-delete/${encodeURIComponent(orderId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      let body: { error?: unknown } = {};
      try { body = (await response.json()) ?? {}; } catch { body = {}; }
      if (!response.ok) throw new Error(typeof body.error === "string" && body.error ? body.error : EXISTING.actionFailed);
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : EXISTING.actionFailed);
    } finally {
      setBusy(false);
    }
  }

  return <div className="grid justify-items-start gap-2" data-admin-order-delete="">{dialog}
    <button type="button" disabled={busy || done} onClick={() => void remove()} className={buttonClass("danger")}>{busy ? EXISTING.busy : T.button}</button>
    {done && <p role="status" className="text-sm font-medium text-fg">{T.deleted}</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
  </div>;
}
