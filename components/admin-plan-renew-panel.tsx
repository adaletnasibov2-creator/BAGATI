"use client";

/**
 * PLAN-RENEW-1: the admin's plan lines (R10 titles, R10b request lines, R2) with "+1 ay" (asks once: R11) and "Sorğunu bağla"
 * (R13). `AdminPlanLineActions` is also used for one store on its page. After a save the page reloads its data; R12 when the
 * plan had changed meanwhile (nothing is saved then).
 */
import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { buttonClass } from "@/components/admin-ui/styles";
import type { AdminPlanLine } from "@/lib/admin-plan-renew";
import { dayText, extendOneMonth } from "@/lib/plan-renew";
import { PLAN_RENEW_TEXT as T } from "@/lib/plan-renew-text";

const card = "min-w-0 rounded-card border border-line bg-white p-5";

export function AdminPlanLineActions({ line }: { line: AdminPlanLine }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function post(body: object) {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/admin/stores/${encodeURIComponent(line.storeId)}/plan-renew`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) { const result = await response.json().catch(() => ({})); setError(result.error || T.adminChanged); return; }
      await freshPage();
    } finally { setBusy(false); }
  }
  async function onExtend() {
    if (busy) return;
    // The same rule as the server (lib/plan-renew.ts); the server decides again with the stored dates.
    const next = extendOneMonth({ periodStart: null, periodEnd: line.expectedEnd ? new Date(line.expectedEnd) : null });
    if (!(await confirm(T.adminExtendConfirm(line.storeName, dayText(next.lastDay))))) return;
    await post({ action: "extend", expectedEnd: line.expectedEnd });
  }
  return <span className="flex flex-wrap items-center gap-2">
    {line.canExtend && <button type="button" disabled={busy} onClick={() => void onExtend()} data-plan-extend="" className={buttonClass("primary")}>{T.adminExtend}</button>}
    {line.request && <button type="button" disabled={busy} onClick={() => void post({ action: "close" })} data-plan-close="" className={buttonClass("secondary")}>{T.adminClose}</button>}
    {error && <span role="alert" className="text-sm text-red-700">{error}</span>}
    {dialog}
  </span>;
}

function Lines({ title, lines, id }: { title: string; lines: AdminPlanLine[]; id: string }) {
  if (!lines.length) return null;
  return <section aria-labelledby={id} className={card}>
    <h2 id={id} className="font-semibold">{title} · {lines.length}</h2>
    <ul className="mt-3 grid gap-3">{lines.map((line) => <li key={`${line.storeId}:${line.request}`} data-plan-line="" className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3 last:border-0 last:pb-0">
      <span className="min-w-0"><a href={`/admin/stores/${encodeURIComponent(line.storeId)}`} className="font-medium text-primary hover:underline">{line.text}</a>{line.lastDay && <span className="block text-sm text-fg-secondary">{line.lastDay}</span>}</span>
      <AdminPlanLineActions line={line}/>
    </li>)}</ul>
  </section>;
}

/** The dashboard part (anchor #plan-renew): requests first, then plans ending within 7 days. Nothing when both are empty. */
export function AdminPlanRenewPanel({ ending, requests }: { ending: AdminPlanLine[]; requests: AdminPlanLine[] }) {
  if (!ending.length && !requests.length) return null;
  return <div id="plan-renew" className="mt-5 grid gap-5 xl:grid-cols-2">
    <Lines id="plan-requests" title={T.adminRequests} lines={requests}/>
    <Lines id="plan-ending" title={T.adminEnding} lines={ending}/>
  </div>;
}
