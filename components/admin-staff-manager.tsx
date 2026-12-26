"use client";

/**
 * ADMIN-STAFF-2: the İşçilər page for the owner: the list, "Yeni işçi", the ticks of one person, a new link, block and
 * unblock. Every rule is checked again on the server (app/api/admin/staff). Texts: lib/staff-text.ts.
 */
import Link from "next/link";
import { useFreshPage } from "@/components/use-fresh-page";
import { ChevronDown } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { StatusBadge } from "@/components/admin-ui/status-badge";
import { buttonClass, cardClass, inputClass } from "@/components/admin-ui/styles";
import { ADMIN_LEVEL_LABELS, ADMIN_SECTION_KEYS, ADMIN_SECTION_LABELS, DEFAULT_STAFF_SECTIONS, STAFF_LEVELS, type AnyAdminLevel, type StaffLevel } from "@/lib/admin-sections";
import type { StaffState } from "@/lib/admin-staff-manage";
import { copyText } from "@/lib/copy-text";
import { STAFF_REUSED_TEXT as R, STAFF_TEXT as T } from "@/lib/staff-text";

export type StaffRow = { userId: string; name: string; email: string; level: AnyAdminLevel; sections: string[]; state: StaffState; lastLogin: string | null };
const STATE: Record<StaffState, { tone: "success" | "warning" | "neutral" | "danger"; label: string }> = {
  active: { tone: "success", label: T.stateActive },
  waiting: { tone: "warning", label: T.stateWaiting },
  expired: { tone: "neutral", label: T.stateExpired },
  blocked: { tone: "danger", label: T.stateBlocked },
};
const label = "grid min-w-0 gap-1.5 text-sm font-medium text-fg-body";

async function send(path: string, method: "POST" | "PATCH", body: unknown): Promise<{ ok: boolean; data: { error?: string; message?: string; link?: string } }> {
  try {
    const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
    return { ok: response.ok, data: await response.json().catch(() => ({})) };
  } catch { return { ok: false, data: { error: R.offline } }; }
}

/** The one-time link: shown once, copied by hand or with the button. `path` comes from the server, the address is this site's. */
function LinkBox({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const link = new URL(path, window.location.origin).href;
  return <div role="status" data-staff-link="" className="grid gap-3 rounded-card border border-green-200 bg-green-50 p-4">
    <p className="text-sm font-semibold text-green-900">{T.linkReady}</p>
    <div className="flex flex-col gap-2 sm:flex-row">
      <input readOnly value={link} aria-label={T.linkReady} onFocus={(event) => event.currentTarget.select()} className={`${inputClass} font-mono text-xs`} />
      <button type="button" onClick={() => void copyText(link).then(setCopied)} className={buttonClass("primary", "min-h-11 shrink-0")}>{copied ? T.copied : T.copy}</button>
    </div>
    <p className="text-xs text-green-900">{T.linkOnce}</p>
  </div>;
}

/** Name, level and the two ticks per section. "Dəyişir" always brings "Baxır". */
function StaffForm({ row, busy, onSubmit }: { row: StaffRow | null; busy: boolean; onSubmit: (value: { name: string; email?: string; level: StaffLevel; sections: string[] }) => void }) {
  const [level, setLevel] = useState<StaffLevel>(row && row.level !== "OWNER" ? row.level : "HELPER");
  const [ticks, setTicks] = useState<ReadonlySet<string>>(() => new Set(row ? row.sections : DEFAULT_STAFF_SECTIONS.HELPER));
  const choose = (next: StaffLevel) => { setLevel(next); setTicks(new Set(DEFAULT_STAFF_SECTIONS[next])); };
  const toggle = (key: string, kind: "look" | "change", on: boolean) => setTicks((current) => {
    const next = new Set(current), change = `${key}:edit`;
    if (on) { next.add(key); if (kind === "change") next.add(change); }
    else { next.delete(change); if (kind === "look") next.delete(key); }
    return next;
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    onSubmit({ name: String(values.get("name") ?? ""), ...(row ? {} : { email: String(values.get("email") ?? "") }), level, sections: [...ticks] });
  }
  return <form onSubmit={submit} className="grid gap-5">
    <div className="grid gap-4 sm:grid-cols-2">
      <label className={label}>{T.fieldName}<input name="name" required minLength={2} maxLength={100} defaultValue={row?.name} autoComplete="off" className={inputClass} /></label>
      {!row && <label className={label}>{T.fieldEmail}<input name="email" type="email" required maxLength={254} autoComplete="off" className={inputClass} /><span className="text-xs font-normal text-fg-secondary">{T.emailHint}</span></label>}
    </div>
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-fg-body">{T.fieldLevel}</legend>
      <div className="grid gap-2 lg:grid-cols-3">{STAFF_LEVELS.map((value) => <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-control border p-3 ${level === value ? "border-primary bg-primary-subtle" : "border-line bg-white"}`}>
        <input type="radio" name="level" value={value} checked={level === value} onChange={() => choose(value)} className="mt-1 h-4 w-4 accent-primary" />
        <span className="min-w-0 text-sm"><b className="block text-fg">{ADMIN_LEVEL_LABELS[value]}</b><span className="text-fg-secondary">{T.levelHint[value]}</span></span>
      </label>)}</div>
    </fieldset>
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-fg-body">{T.sectionsTitle}</legend>
      <ul className="divide-y divide-line rounded-control border border-line bg-white">{ADMIN_SECTION_KEYS.map((key) => <li key={key} className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-1">
        <span className="min-w-0 text-sm font-medium text-fg">{ADMIN_SECTION_LABELS[key]}</span>
        <span className="flex gap-4">{(["look", "change"] as const).map((kind) => <label key={kind} className="inline-flex min-h-11 items-center gap-2 text-sm text-fg-body">
          <input type="checkbox" data-tick={kind === "look" ? key : `${key}:edit`} aria-label={`${ADMIN_SECTION_LABELS[key]}: ${T[kind]}`} checked={ticks.has(kind === "look" ? key : `${key}:edit`)} onChange={(event) => toggle(key, kind, event.target.checked)} className="h-5 w-5 accent-primary" />{T[kind]}
        </label>)}</span>
      </li>)}</ul>
      <p className="mt-2 text-xs text-fg-secondary">{T.closedNote}</p>
    </fieldset>
    <div><button disabled={busy} className={buttonClass("primary", "min-h-11")}>{busy ? R.busy : row ? T.save : T.createLink}</button></div>
  </form>;
}

function Facts({ row }: { row: StaffRow }) {
  return <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-secondary">
    <div className="flex gap-1"><dt>{T.columnLevel}:</dt><dd className="font-medium text-fg">{ADMIN_LEVEL_LABELS[row.level]}</dd></div>
    <div className="flex gap-1"><dt>{T.columnLastLogin}:</dt><dd>{row.lastLogin ?? T.neverLoggedIn}</dd></div>
  </dl>;
}

function StaffCard({ row }: { row: StaffRow }) {
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  async function run(method: "POST" | "PATCH", body: unknown, question?: string) {
    if (busy || (question && !await confirm({ message: question, danger: true }))) return;
    setBusy(true); setResult(null); setLink(null);
    const { ok, data } = await send(`/api/admin/staff/${encodeURIComponent(row.userId)}`, method, body);
    // The one-time link is shown at once: it exists only in this answer and must not be lost while the page refreshes.
    if (ok && data.link) setLink(data.link);
    if (ok) await freshPage();
    if (!ok || !data.link) setResult({ ok, text: (ok ? data.message : data.error) || (ok ? T.saved : R.failed) });
    setBusy(false);
  }
  return <li data-staff-row={row.userId} data-staff-state={row.state} className={cardClass}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><p className="break-words font-semibold text-fg">{row.name}</p><p className="break-all text-sm text-fg-secondary">{row.email}</p><Facts row={row} /></div>
      <StatusBadge tone={STATE[row.state].tone}>{STATE[row.state].label}</StatusBadge>
    </div>
    <details className="group mt-4 rounded-control border border-line"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm font-semibold text-primary [&::-webkit-details-marker]:hidden">{T.sectionsTitle}<ChevronDown size={18} aria-hidden="true" className="transition-transform group-open:rotate-180 motion-reduce:transition-none" /></summary>
      <div className="border-t border-line p-3 sm:p-4"><StaffForm key={`${row.level}:${row.name}:${row.sections.join()}`} row={row} busy={busy} onSubmit={(value) => void run("PATCH", value)} /></div>
    </details>
    <div className="mt-4 flex flex-wrap gap-2">
      {row.state !== "blocked" && <button type="button" disabled={busy} onClick={() => void run("POST", { action: "link" }, T.confirmNewLink)} className={buttonClass("secondary", "min-h-11")}>{T.newLink}</button>}
      {row.state === "blocked"
        ? <button type="button" disabled={busy} onClick={() => void run("POST", { action: "unblock" }, T.confirmUnblock)} className={buttonClass("secondary", "min-h-11")}>{T.unblock}</button>
        : <button type="button" disabled={busy} onClick={() => void run("POST", { action: "block" }, T.confirmBlock)} className={buttonClass("danger", "min-h-11")}>{T.block}</button>}
    </div>
    {link && <div className="mt-4"><LinkBox key={link} path={link} /></div>}
    {result && <p role={result.ok ? "status" : "alert"} className={`mt-3 text-sm ${result.ok ? "text-emerald-800" : "text-red-700"}`}>{result.text}</p>}
    {dialog}
  </li>;
}

export function AdminStaffManager({ owner, staff, problem }: { owner: StaffRow[]; staff: StaffRow[]; problem: "key" | "owner-2fa" | null }) {
  const freshPage = useFreshPage();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [link, setLink] = useState<string | null>(null);
  async function create(value: unknown) {
    if (busy) return;
    setBusy(true); setError("");
    const { ok, data } = await send("/api/admin/staff", "POST", value);
    if (!ok || !data.link) { setBusy(false); setError(data.error || R.failed); return; }
    // The one-time link at once (see above); "Yeni işçi" is unlocked when the list shows the new person.
    setLink(data.link); setCreating(false);
    await freshPage();
    setBusy(false);
  }
  return <div className="grid gap-5">
    {problem && <p role="alert" data-staff-problem={problem} className="rounded-card border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{problem === "key" ? T.keyMissing : <Link href="/admin/security" className="font-semibold underline">{T.ownerTwoFactorFirst}</Link>}</p>}
    {link && <LinkBox key={link} path={link} />}
    {!problem && (creating
      ? <section className={cardClass}><h2 className="mb-4 text-h3 text-fg">{T.newStaff}</h2><StaffForm row={null} busy={busy} onSubmit={(value) => void create(value)} />{error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}</section>
      : <div><button type="button" disabled={busy} onClick={() => { setCreating(true); setLink(null); }} className={buttonClass("primary", "min-h-11")}>{T.newStaff}</button></div>)}
    <ul className="grid gap-4">
      {owner.map((row) => <li key={row.userId} data-staff-owner="" className="rounded-card border border-line bg-primary-subtle p-5">
        <p className="break-words font-semibold text-fg">{row.name || ADMIN_LEVEL_LABELS.OWNER} · {T.thisIsYou}</p><p className="break-all text-sm text-fg-secondary">{row.email}</p><Facts row={row} />
      </li>)}
      {staff.map((row) => <StaffCard key={row.userId} row={row} />)}
    </ul>
    {!staff.length && <p className="text-sm text-fg-secondary">{T.empty}</p>}
  </div>;
}
