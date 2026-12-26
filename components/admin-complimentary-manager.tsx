"use client";

import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { packageTierLabel } from "@/lib/subscription-plans";

export type ComplimentaryGrantView = {
  id: string;
  tier: "BASIC" | "PRO";
  endsAt: string | null;
  /** Baku day "DD.MM.YYYY", formatted on the server (never in the browser: React #418). */
  endsAtText: string | null;
  /** Decided on the server, so server and browser render the same badge. */
  ended: boolean;
  grantReason: string;
  grantedAtText: string;
  grantedBy: string | null;
  revokedAtText: string | null;
  revokeReason: string | null;
  revokedBy: string | null;
};

function day(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

/** Admin panel for a store's free selling grant ("Ödənişsiz satış (admin icazəsi)"). Every action needs a reason. */
export default function AdminComplimentaryManager({ storeId, grants }: { storeId: string; grants: ComplimentaryGrantView[] }) {
  const freshPage = useFreshPage();
  const active = grants.find((grant) => !grant.revokedAtText) ?? null;
  const ended = Boolean(active?.ended);
  const [tier, setTier] = useState<"BASIC" | "PRO">(active?.tier ?? "BASIC");
  const { confirm, dialog } = useConfirmDialog();
  const [endsAt, setEndsAt] = useState(day(active?.endsAt ?? null));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(action: "grant" | "change" | "revoke") {
    if (busy) return;
    if (reason.trim().length < 8) { setError("Səbəb yazın (ən azı 8 simvol)."); return; }
    const confirmText = action === "revoke"
      ? "Ödənişsiz satış icazəsi ləğv edilsin? Ödənişli abunəlik yoxdursa, mağaza satışdan çıxacaq."
      : `Ödənişsiz satış: ${tier}${endsAt ? `, bitmə tarixi ${endsAt}` : ", bitmə tarixi yoxdur"}. Davam edilsin?`;
    if (!await confirm(confirmText)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const body = action === "revoke" ? { action, reason: reason.trim() } : { action, tier, endsAt: endsAt || null, reason: reason.trim() };
      const response = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}/complimentary`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Əməliyyat tamamlanmadı.");
      await freshPage();
      setMessage(result.message || "Saxlanıldı."); setReason("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Əməliyyat tamamlanmadı."); }
    finally { setBusy(false); }
  }

  const input = "w-full rounded-control border border-line-strong bg-white px-3.5 py-2.5 text-sm";
  return <section className="mt-5 rounded-card border border-line bg-white p-5" aria-label="Ödənişsiz satış (admin icazəsi)">{dialog}
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h2 className="font-semibold text-fg">Ödənişsiz satış (admin icazəsi)</h2>
      <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${active && !ended ? "bg-emerald-50 text-emerald-800" : "bg-surface-sunken text-fg-secondary"}`}>
        {active ? (ended ? `Müddəti bitib (${packageTierLabel(active.tier)})` : `Aktiv · ${packageTierLabel(active.tier)}`) : "Yoxdur"}
      </span>
    </div>
    {active && <p className="mt-2 text-sm text-fg-secondary">
      Bitmə tarixi: {active.endsAtText ?? "yoxdur"} · Verilib: {active.grantedAtText}{active.grantedBy ? ` · ${active.grantedBy}` : ""}<br/>Səbəb: {active.grantReason}
    </p>}
    <p className="mt-2 text-xs leading-5 text-fg-secondary">Paket Basic (1 000 aktiv məhsul) və ya Pro (3 000) ola bilər. Bitmə tarixi boşdursa, icazə ləğv edilənə qədər qüvvədədir; tarix daxil edilərsə, həmin günün 00:00 (UTC) anından satış dayanır. Ödənişli abunəlik ACTIVE saxlanılarsa, bu icazə avtomatik ləğv olunur. Mağaza gizlidirsə, icazədən sonra aktivlik bölməsindən yayımlayın.</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">Paket<select className={input} value={tier} onChange={(event) => setTier(event.target.value as "BASIC" | "PRO")}><option value="BASIC">Basic (1 000 məhsul)</option><option value="PRO">Pro (3 000 məhsul)</option></select></label>
      <label className="grid gap-1 text-sm">Bitmə tarixi (istəyə bağlı)<input type="date" className={input} value={endsAt} onChange={(event) => setEndsAt(event.target.value)}/></label>
      <label className="grid gap-1 text-sm sm:col-span-2">Səbəb (məcburi)<textarea className={input} rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}/></label>
    </div>
    <div className="mt-4 flex flex-wrap gap-2">
      {!active && <button type="button" disabled={busy} onClick={() => void submit("grant")} className="rounded-control bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Gözləyin…" : "İcazə ver"}</button>}
      {active && <button type="button" disabled={busy} onClick={() => void submit("change")} className="rounded-control bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Gözləyin…" : "Paketi / tarixi dəyiş"}</button>}
      {active && <button type="button" disabled={busy} onClick={() => void submit("revoke")} className="rounded-control border border-red-200 px-4 py-2.5 text-sm font-semibold text-red-800 disabled:opacity-50">Ləğv et</button>}
    </div>
    {message && <p role="status" className="mt-3 text-sm text-emerald-800">{message}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
    {grants.length > 0 && <details className="mt-4">
      <summary className="cursor-pointer text-sm font-medium">Tarixçə ({grants.length})</summary>
      <ul className="mt-2 divide-y rounded-lg border px-3 text-xs">
        {grants.map((grant) => <li key={grant.id} className="py-2">
          <b>{packageTierLabel(grant.tier)}</b> · {grant.grantedAtText} – {grant.revokedAtText ? `ləğv: ${grant.revokedAtText}` : grant.endsAtText ? `bitmə: ${grant.endsAtText}` : "bitmə tarixi yoxdur"}{grant.grantedBy ? ` · ${grant.grantedBy}` : ""}
          <p className="mt-1 text-fg-secondary">Səbəb: {grant.grantReason}{grant.revokeReason ? ` · Ləğv səbəbi: ${grant.revokeReason}${grant.revokedBy ? ` (${grant.revokedBy})` : ""}` : ""}</p>
        </li>)}
      </ul>
    </details>}
  </section>;
}
