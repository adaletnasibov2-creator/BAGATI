"use client";

/**
 * SELLER-API-1 Stage B: the seller's "API açarları" keys (create form, show-once box, list with revoke).
 * Only owner-approved texts (lib/seller-api-text.ts) and existing words. The full key lives only in this component's
 * state after the create answer: it is shown once with the copy button (T8/T9) and is gone after a reload.
 * The create button disappears while the store has the maximum number of live keys (no extra text needed).
 */
import { FormEvent, useState } from "react";
import { useFreshPage } from "@/components/use-fresh-page";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { VendorCopyButton } from "@/components/vendor-copy-button";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { SELLER_API_EXISTING_TEXT as EXISTING, SELLER_API_TEXT as T } from "@/lib/seller-api-text";

export type VendorApiKeyRow = {
  id: string; name: string; label: string; scopes: string[]; created: string; lastUsed: string | null; expires: string;
  state: "active" | "revoked" | "expired" | "paused";
};

const SCOPES = ["catalog:read", "stock:write", "price:write", "orders:read"] as const;
const STATE_TONE: Record<VendorApiKeyRow["state"], BadgeTone> = { active: "primary", paused: "gold", expired: "neutral", revoked: "danger" };

export function VendorApiKeys({ storeId, keys, canCreate, needsPassword }: { storeId: string; keys: VendorApiKeyRow[]; canCreate: boolean; needsPassword: boolean }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ key: string } | null>(null);
  const [scopes, setScopes] = useState<string[]>([...SCOPES]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !scopes.length) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy("create"); setError(""); setCreated(null);
    try {
      const response = await fetch(`/api/vendor/${encodeURIComponent(storeId)}/api-keys`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: String(data.get("name") ?? ""), scopes, stockMode: String(data.get("stockMode") ?? "ON_HAND"), months: Number(data.get("months") ?? 12), currentPassword: String(data.get("currentPassword") ?? "") }),
      });
      const body = await response.json().catch(() => ({})) as { key?: unknown; error?: unknown };
      if (!response.ok || typeof body.key !== "string") throw new Error(typeof body.error === "string" && body.error ? body.error : EXISTING.failed);
      // The key exists only in this answer, so it is shown at once; the buttons unlock when the list shows it too.
      setCreated({ key: body.key });
      form.reset();
      setScopes([...SCOPES]);
      await freshPage();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : EXISTING.failed);
    } finally {
      setBusy("");
    }
  }

  async function revoke(row: VendorApiKeyRow) {
    if (busy) return;
    if (!(await confirm({ message: T.revokeConfirm, confirmLabel: T.revoke, cancelLabel: EXISTING.close, danger: true }))) return;
    setBusy(row.id); setError("");
    try {
      const response = await fetch(`/api/vendor/${encodeURIComponent(storeId)}/api-keys/${encodeURIComponent(row.id)}/revoke`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error(EXISTING.failed);
      await freshPage();
    } catch {
      setError(EXISTING.failed);
    } finally {
      setBusy("");
    }
  }

  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5" data-seller-api-keys>
    {created && <section role="status" className="rounded-card border border-primary bg-primary-tint p-4 sm:p-5" data-seller-api-new-key>
      <p className="text-sm font-semibold text-fg">{T.shownOnce}</p>
      <code className="mt-3 block break-all rounded-control border border-line bg-white px-3 py-2 font-mono text-sm text-fg">{created.key}</code>
      <VendorCopyButton value={created.key} label={T.copy} done={EXISTING.copied} className="mt-3"/>
    </section>}

    {error && <p role="alert" className="rounded-control bg-danger-subtle px-4 py-3 text-sm font-medium text-danger">{error}</p>}

    {canCreate && <form onSubmit={create} className="grid gap-4 rounded-card border border-line bg-white p-4 sm:p-6" aria-busy={busy === "create" || undefined} data-seller-api-create>
      <Input id="seller-api-name" name="name" label={T.nameLabel} required maxLength={60} autoComplete="off"/>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-semibold text-fg">{T.scopesLabel}</legend>
        {SCOPES.map((scope) => <label key={scope} className="flex min-h-11 items-center gap-3 text-sm text-fg-body">
          <input type="checkbox" className="h-5 w-5 accent-primary" checked={scopes.includes(scope)} onChange={(event) => setScopes((current) => event.target.checked ? [...current, scope] : current.filter((item) => item !== scope))}/>
          {T.scopes[scope]}
        </label>)}
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-semibold text-fg">{T.stockModeLabel}</legend>
        {(["ON_HAND", "AVAILABLE"] as const).map((mode) => <label key={mode} className="flex min-h-11 items-center gap-3 text-sm text-fg-body">
          <input type="radio" name="stockMode" value={mode} defaultChecked={mode === "ON_HAND"} className="h-5 w-5 accent-primary"/>
          {T.stockModes[mode]}
        </label>)}
      </fieldset>
      <Select id="seller-api-months" name="months" label={T.expiryLabel} defaultValue="12">
        {[3, 6, 12].map((months) => <option key={months} value={months}>{T.expiryOption(months)}</option>)}
      </Select>
      {needsPassword && <Input id="seller-api-password" name="currentPassword" type="password" label={EXISTING.currentPassword} autoComplete="current-password" required maxLength={128}/>}
      <Button type="submit" loading={busy === "create"} loadingLabel={EXISTING.busy} disabled={!scopes.length} pill={false} className="w-full sm:w-fit">{T.create}</Button>
    </form>}

    {/* relative: the header's sr-only label is absolutely positioned; without it, it escaped this scroll box and widened
        the whole page to 725 px at 375 px (Stage B browser run). */}
    {keys.length > 0 && <div className="relative overflow-x-auto rounded-card border border-line bg-white" data-seller-api-key-list>
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="border-b border-line bg-surface-sunken text-xs font-semibold text-fg-secondary">
          <tr>{[T.columns.name, T.columns.prefix, T.columns.scopes, T.columns.created, T.columns.lastUsed, T.columns.expires, T.columns.state].map((label) => <th key={label} scope="col" className="px-3 py-2.5">{label}</th>)}<th scope="col" className="px-3 py-2.5"><span className="sr-only">{T.revoke}</span></th></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {keys.map((row) => <tr key={row.id} data-seller-api-key-row={row.state}>
            <td className="px-3 py-3 font-semibold text-fg">{row.name}</td>
            <td className="px-3 py-3 font-mono text-xs text-fg-secondary">{row.label}</td>
            <td className="px-3 py-3 text-xs text-fg-secondary">{row.scopes.map((scope) => T.scopes[scope as keyof typeof T.scopes] ?? scope).join(" · ")}</td>
            <td className="px-3 py-3 text-xs text-fg-secondary">{row.created}</td>
            <td className="px-3 py-3 text-xs text-fg-secondary">{row.lastUsed ?? "—"}</td>
            <td className="px-3 py-3 text-xs text-fg-secondary">{row.expires}</td>
            <td className="px-3 py-3"><Badge tone={STATE_TONE[row.state]}>{T.states[row.state]}</Badge></td>
            <td className="whitespace-nowrap px-3 py-3 text-right">{row.state !== "revoked" && <Button variant="danger" size="sm" pill={false} loading={busy === row.id} loadingLabel={EXISTING.busy} onClick={() => void revoke(row)}>{T.revoke}</Button>}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
    {dialog}
  </div>;
}
