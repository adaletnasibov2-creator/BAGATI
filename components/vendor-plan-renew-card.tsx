"use client";

/**
 * PLAN-RENEW-1: the seller's plan card on "Abunəliyim" (R1-R4, R7a, R8). The buttons only send a request to the admin
 * (POST { request }); the plan never changes here. While a request waits, a tap answers R8 and writes nothing.
 */
import { useState, type ReactNode } from "react";
import type { PlanRenewView } from "@/lib/plan-renew-view";
import { PLAN_RENEW_TEXT as T } from "@/lib/plan-renew-text";
import type { PlanRequestKind } from "@/lib/plan-renew";

const box = "rounded-2xl border border-[#e9e4da] bg-white p-5";
const button = (primary: boolean) => `min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-50 ${primary ? "bg-[#173c40] text-white" : "border border-[#ded9cf] bg-white text-[#173c40]"}`;

export function VendorPlanRenewCard({ storeId, initial, usage }: { storeId: string; initial: PlanRenewView; usage?: ReactNode }) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function send(request: PlanRequestKind) {
    if (busy) return;
    setBusy(true); setMessage(""); setError("");
    try {
      const response = await fetch(`/api/vendor/${encodeURIComponent(storeId)}/subscription`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ request }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Sorğu göndərilmədi. Yenidən cəhd edin.");
      if (result.renew) setView(result.renew);
      setMessage(result.message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sorğu göndərilmədi. Yenidən cəhd edin.");
    } finally { setBusy(false); }
  }

  return <section data-plan-renew="" className={`${box} mt-5`}>
    <p className="text-lg font-semibold">{T.plan(view.planName, view.price)}</p>
    {view.ended
      ? <p data-plan-ended="" role="alert" className="mt-2 rounded-xl bg-red-50 p-3 text-sm font-medium text-red-800">{T.ended}</p>
      : view.lastDay && <p data-plan-last-day="" className="mt-1 text-sm text-slate-700">{view.lastDay}</p>}
    <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <button type="button" disabled={busy} onClick={() => void send("RENEW")} className={button(true)}>{T.renew}</button>
      {view.other && <button type="button" disabled={busy} onClick={() => void send(view.other!.kind)} className={button(false)}>{view.other.kind === "PRO" ? T.toPro(view.other.price) : T.toBasic(view.other.price)}</button>}
    </div>
    {message && <p role="status" data-plan-request-message="" className="mt-3 text-sm font-medium text-emerald-800">{message}</p>}
    {!message && view.openRequest && <p role="status" data-plan-request-open="" className="mt-3 text-sm text-slate-700">{T.requestOpen}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    {usage}
  </section>;
}
