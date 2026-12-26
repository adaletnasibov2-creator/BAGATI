"use client";

import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { ResultMessage } from "@/components/admin-ui/result-message";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { buttonClass, inputClass } from "@/components/admin-ui/styles";
import { allowedShipmentTransitions, shipmentChangeAllowedForOrder, shipmentStatusLabel, type ShipmentStatusValue } from "@/lib/shipment-tracking";

/** Admin shipment status for one store order (audited on the server). Does not change the order or payment status. */
export function AdminShipmentStatusControl({ storeOrderId, shipmentStatus, orderStatus }: { storeOrderId: string; shipmentStatus: ShipmentStatusValue | null; orderStatus: string }) {
  const freshPage = useFreshPage();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const { confirm, dialog } = useConfirmDialog();
  const options = shipmentChangeAllowedForOrder(orderStatus) ? allowedShipmentTransitions(shipmentStatus) : [];

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || busy) return;
    // ADMIN-3-SAFETY-1: ask before changing the shipment status (owner-approved text).
    if (!(await confirm("Çatdırılma statusunu dəyişmək istədiyinizə əminsiniz?"))) return;
    setBusy(true); setResult(null);
    try {
      const response = await fetch(`/api/admin/store-orders/${encodeURIComponent(storeOrderId)}/shipment`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shipmentStatus: target }) });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || "Yadda saxlamaq alınmadı.");
      await freshPage();
      setResult({ tone: "success", text: json.message || "Göndəriş statusu yeniləndi." });
      setTarget("");
    } catch (error) {
      setResult({ tone: "error", text: error instanceof Error ? error.message : "Yadda saxlamaq alınmadı." });
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={save} className="mt-3 grid gap-2 rounded-control bg-surface-page p-3 sm:grid-cols-[1fr_auto] sm:items-end">{dialog}
    <label className="grid gap-1 text-sm text-fg-body">
      <span>Göndəriş statusu: <b>{shipmentStatus ? shipmentStatusLabel(shipmentStatus) : "Başlanmayıb"}</b></span>
      <select value={target} onChange={(event) => setTarget(event.target.value)} disabled={!options.length || busy} className={inputClass}>
        <option value="">{options.length ? "Növbəti statusu seçin" : "Dəyişiklik mümkün deyil"}</option>
        {options.map((value) => <option key={value} value={value}>{shipmentStatusLabel(value)}</option>)}
      </select>
    </label>
    <button type="submit" disabled={!target || busy} className={buttonClass("secondary")}>{busy ? "Gözləyin…" : "Göndəriş statusunu saxla"}</button>
    <p className="text-xs text-fg-secondary sm:col-span-2">Audit jurnalına yazılır. Sifariş və ödəniş statusu dəyişmir; alıcıya e-poçt göndərilmir.</p>
    {result && <div className="sm:col-span-2"><ResultMessage tone={result.tone}>{result.text}</ResultMessage></div>}
  </form>;
}
