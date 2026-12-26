"use client";

/**
 * EPOINT-A: "Epoint satıcı ID" on /admin/stores/<id>. Admin only; the seller never sees or edits it. Every visible text
 * is owner-approved (STORE_EPOINT_ID_TEXT) or already exists in the admin panel (confirm dialog defaults, the busy text
 * and the fallback error). The confirm step shows the label and the value that is about to be saved or removed.
 */
import { useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { ResultMessage } from "@/components/admin-ui/result-message";
import { buttonClass, inputClass } from "@/components/admin-ui/styles";
import { parseEpointSplitUser, STORE_EPOINT_ID_TEXT as TEXT } from "@/lib/store-epoint-id";

export default function AdminStoreEpointId({ storeId, value }: { storeId: string; value: string | null }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [saved, setSaved] = useState(value);
  const [draft, setDraft] = useState(value ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function send(next: string | null) {
    setBusy(true); setResult(null);
    try {
      const response = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}/epoint-id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: next ?? "" }) });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || "Yadda saxlamaq alınmadı.");
      const stored = typeof json.value === "string" ? json.value : null;
      await freshPage();
      setSaved(stored); setDraft(stored ?? "");
      setResult({ tone: "success", text: json.message || (stored === null ? TEXT.cleared : TEXT.saved) });
    } catch (cause) {
      setResult({ tone: "error", text: cause instanceof Error ? cause.message : "Yadda saxlamaq alınmadı." });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (busy) return;
    const parsed = parseEpointSplitUser(draft);
    if (!parsed.ok) { setResult({ tone: "error", text: TEXT.invalid }); return; }
    if (parsed.value === null) { await clear(); return; }
    if (!await confirm({ message: `${TEXT.label}: ${parsed.value}`, confirmLabel: TEXT.save })) return;
    await send(parsed.value);
  }

  async function clear() {
    if (busy) return;
    if (saved === null) { setDraft(""); setResult(null); return; }
    if (!await confirm({ message: `${TEXT.label}: ${saved}`, confirmLabel: TEXT.clear, danger: true })) return;
    await send(null);
  }

  return <section data-admin-store-epoint-id="" className="mb-5 rounded-card border border-line bg-white p-5">{dialog}
    <label htmlFor="admin-store-epoint-id" className="font-semibold">{TEXT.label}</label>
    <p id="admin-store-epoint-id-hint" className="mt-1 text-sm text-fg-secondary">{TEXT.hint}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <input id="admin-store-epoint-id" type="text" inputMode="text" autoComplete="off" spellCheck={false} maxLength={32} value={draft} disabled={busy} aria-describedby="admin-store-epoint-id-hint" onChange={(event) => { setDraft(event.target.value); setResult(null); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void save(); } }} className={`${inputClass} max-w-xs font-mono`}/>
      <button type="button" disabled={busy} onClick={() => void save()} className={buttonClass("primary")}>{busy ? "Gözləyin…" : TEXT.save}</button>
      {saved !== null && <button type="button" disabled={busy} onClick={() => void clear()} className={buttonClass("secondary")}>{TEXT.clear}</button>}
    </div>
    {result && <ResultMessage tone={result.tone} className="mt-3">{result.text}</ResultMessage>}
  </section>;
}
