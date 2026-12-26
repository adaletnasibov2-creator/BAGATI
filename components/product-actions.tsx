"use client";
/**
 * PRODUCT-LIFECYCLE-1: archive / activate / delete buttons for one product, the row checkbox, and the bulk bar (seller
 * list, admin list, admin product page, seller editor). The confirm text follows the server's order count (T11 / T12 /
 * T13 / T14); the server decides in the end (an ordered product is archived, never deleted) and the result line says
 * what happened. Selection lives in the page's own checkboxes (`data-product-select="<group>"`), so the server-rendered
 * admin table and the client-rendered seller list share one bar. "Hamısını seç" selects the current page only.
 * A row's result line is shown by the page's bulk bar (the row itself may disappear); after a delete on a product page
 * the line travels to the list through sessionStorage.
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirmDialog } from "@/components/admin-ui/confirm-dialog";
import { useFreshPage } from "@/components/use-fresh-page";
import { buttonClass } from "@/components/ui/button";
import {
  PRODUCT_ACTION_MAX,
  PRODUCT_LIFECYCLE_TEXT as T,
  productActionConfirmLabel,
  productActionConfirmText,
  productActionResultText,
  type ProductActionName,
  type ProductActionSummary,
} from "@/lib/product-lifecycle-text";

export type ProductActionOutcomeValue = { ok: boolean; text: string; reasons?: string[]; deleted?: boolean };
type Target = { id: string; orderCount: number };

const OUTCOME_KEY = "bagati:product-action-outcome";

/** Hands a result line to the page's bulk bar, now (same page) or after a navigation (sessionStorage). */
function announce(outcome: ProductActionOutcomeValue) {
  try { sessionStorage.setItem(OUTCOME_KEY, JSON.stringify(outcome)); } catch { /* private mode: same-page event only */ }
  window.dispatchEvent(new Event(OUTCOME_KEY));
}

function takeAnnounced(): ProductActionOutcomeValue | null {
  try {
    const raw = sessionStorage.getItem(OUTCOME_KEY);
    sessionStorage.removeItem(OUTCOME_KEY);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value.text === "string" ? value : null;
  } catch { return null; }
}

async function postAction(actionsUrl: string, action: ProductActionName, targets: Target[]): Promise<ProductActionOutcomeValue> {
  const response = await fetch(actionsUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ids: targets.map((target) => target.id) }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return { ok: false, text: typeof data.error === "string" ? data.error : action === "delete" ? T.failed : "" };
  const summary = data.summary as ProductActionSummary;
  const reasons = [...new Set((Array.isArray(data.results) ? data.results : []).flatMap((row: { reasons?: unknown }) => Array.isArray(row.reasons) ? row.reasons.filter((r): r is string => typeof r === "string") : []))] as string[];
  return { ok: summary.refused === 0, text: productActionResultText(action, targets.length, summary), reasons, deleted: summary.deleted > 0 };
}

/**
 * Confirm (text from the order counts) -> POST -> result. `onDone(outcome)` runs after every answer; without it the
 * page is refreshed (server-rendered admin pages). The buttons stay busy until `onDone` has finished (CLICK-FEEDBACK-1).
 */
export function useProductAction(actionsUrl: string, onDone?: (outcome: ProductActionOutcomeValue) => void | Promise<void>) {
  const router = useRouter();
  const freshPage = useFreshPage();
  const { confirm, dialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action: ProductActionName, targets: Target[]): Promise<ProductActionOutcomeValue | null> => {
    if (!targets.length) return null;
    if (targets.length > PRODUCT_ACTION_MAX) { const tooMany = { ok: false, text: T.tooMany }; void onDone?.(tooMany); return tooMany; }
    const counts = targets.map((target) => target.orderCount);
    const message = productActionConfirmText(action, counts);
    if (message && !(await confirm({ message, confirmLabel: productActionConfirmLabel(action, counts), danger: action === "delete" }))) return null;
    setBusy(true);
    let outcome: ProductActionOutcomeValue;
    try { outcome = await postAction(actionsUrl, action, targets); }
    catch { outcome = { ok: false, text: action === "delete" ? T.failed : "" }; }
    try { if (onDone) await onDone(outcome); else if (outcome.ok) await freshPage(); else router.refresh(); }
    finally { setBusy(false); }
    return outcome;
  }, [actionsUrl, confirm, freshPage, onDone, router]);
  return { run, busy, dialog };
}

export function ProductActionOutcome({ outcome }: { outcome: ProductActionOutcomeValue | null }) {
  if (!outcome || (!outcome.text && !outcome.reasons?.length)) return null;
  return <div role={outcome.ok ? "status" : "alert"} data-product-action-outcome="" className={`rounded-control px-3 py-2 text-sm font-medium ${outcome.ok ? "bg-primary-subtle text-primary" : "bg-danger-subtle text-danger"}`}>
    {outcome.text && <p>{outcome.text}</p>}
    {outcome.reasons?.length ? <ul className="mt-1 list-disc pl-5 font-normal">{outcome.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul> : null}
  </div>;
}

/**
 * Arxivlə / Aktiv et / Sil for one product. In a list (`announceTo="bar"`) the result goes to the bulk bar and the list
 * reloads (`onDone`, or a refresh). On a product page (`deletedHref`) the line is shown here; after a real delete the
 * page goes to `deletedHref` and the list's bar shows the line.
 */
export function ProductRowActions({ actionsUrl, product, onDone, onOutcome, deletedHref, labels, hideArchive = false, showActivate, canDelete = true, className = "" }: {
  actionsUrl: string;
  product: { id: string; status: string; orderCount: number };
  onDone?: () => void;
  /** The page shows the result line itself (the seller editor reloads and remounts this block after an action). */
  onOutcome?: (outcome: ProductActionOutcomeValue) => void;
  deletedHref?: string;
  labels?: { archive?: string; activate?: string; remove?: string };
  /** The seller editor keeps its own existing "Məhsulu arxivlə" button. */
  hideArchive?: boolean;
  /** Default: shown for every product that is not ACTIVE. The editor shows it for ARCHIVED only (T5). */
  showActivate?: boolean;
  /** ADMIN-STAFF-2: staff of the admin panel never delete (the API refuses it too). */
  canDelete?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const freshPage = useFreshPage();
  const [outcome, setOutcome] = useState<ProductActionOutcomeValue | null>(null);
  const finish = useCallback(async (value: ProductActionOutcomeValue) => {
    if (deletedHref && value.deleted) { announce(value); router.push(deletedHref); return; }
    // Server-rendered pages: the good news waits for the fresh page; a refusal is shown at once.
    if (value.ok && !onDone) await freshPage();
    if (!deletedHref) announce(value); else if (onOutcome) onOutcome(value); else setOutcome(value);
    if (onDone) onDone(); else if (!value.ok) router.refresh();
  }, [deletedHref, freshPage, onDone, onOutcome, router]);
  const { run, busy, dialog } = useProductAction(actionsUrl, finish);
  const target = [{ id: product.id, orderCount: product.orderCount }];
  const small = buttonClass({ variant: "secondary", size: "sm", pill: false });
  return <div className={`grid gap-2 ${className}`} data-product-row-actions={product.id}>
    <div className="flex flex-wrap gap-2">
      {!hideArchive && product.status !== "ARCHIVED" && <button type="button" disabled={busy} onClick={() => void run("archive", target)} className={small}>{labels?.archive ?? T.archive}</button>}
      {(showActivate ?? product.status !== "ACTIVE") && <button type="button" disabled={busy} onClick={() => void run("activate", target)} className={small}>{labels?.activate ?? T.activate}</button>}
      {canDelete && <button type="button" disabled={busy} onClick={() => void run("delete", target)} className={`${buttonClass({ variant: "ghost", size: "sm", pill: false })} text-danger hover:bg-danger-subtle`}>{labels?.remove ?? T.remove}</button>}
    </div>
    {deletedHref && <ProductActionOutcome outcome={outcome}/>}
    {dialog}
  </div>;
}

/** The row checkbox read by the bulk bar of the same `group`. */
export function ProductSelectBox({ group, id, name, orderCount }: { group: string; id: string; name: string; orderCount: number }) {
  return <input type="checkbox" data-product-select={group} data-order-count={orderCount} value={id} aria-label={T.selectRow(name)} className="h-5 w-5 shrink-0 accent-primary"/>;
}

function readBoxes(group: string): HTMLInputElement[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][data-product-select="${CSS.escape(group)}"]`));
}

/** "Hamısını seç" + (when something is selected) "N məhsul seçilib" and the three actions + "Seçimi təmizlə". */
export function ProductBulkBar({ group, actionsUrl, onDone, resetKey, canDelete = true }: { group: string; actionsUrl: string; onDone?: () => void; resetKey?: string; canDelete?: boolean }) {
  const router = useRouter();
  const freshPage = useFreshPage();
  const [selected, setSelected] = useState<Target[]>([]);
  const [total, setTotal] = useState(0);
  const [outcome, setOutcome] = useState<ProductActionOutcomeValue | null>(null);
  const sync = useCallback(() => {
    const boxes = readBoxes(group);
    setTotal(boxes.length);
    setSelected(boxes.filter((box) => box.checked).map((box) => ({ id: box.value, orderCount: Number(box.dataset.orderCount) || 0 })));
  }, [group]);
  const setAll = useCallback((checked: boolean) => { for (const box of readBoxes(group)) box.checked = checked; sync(); }, [group, sync]);
  const after = useCallback(async (value: ProductActionOutcomeValue) => {
    if (value.ok && !onDone) await freshPage();
    setOutcome(value);
    setAll(false);
    if (onDone) onDone(); else if (!value.ok) router.refresh();
  }, [freshPage, onDone, router, setAll]);
  const { run, busy, dialog } = useProductAction(actionsUrl, after);
  useEffect(() => {
    const onChange = (event: Event) => { if (event.target instanceof HTMLInputElement && event.target.dataset.productSelect === group) sync(); };
    const onAnnounce = () => { const value = takeAnnounced(); if (value) setOutcome(value); };
    document.addEventListener("change", onChange);
    window.addEventListener(OUTCOME_KEY, onAnnounce);
    onAnnounce();
    sync();
    const observer = new MutationObserver(() => sync());
    observer.observe(document.body, { childList: true, subtree: true });
    return () => { document.removeEventListener("change", onChange); window.removeEventListener(OUTCOME_KEY, onAnnounce); observer.disconnect(); };
  }, [group, sync]);
  useEffect(() => { setAll(false); }, [resetKey, setAll]);
  const allChecked = total > 0 && selected.length === total;
  const small = buttonClass({ variant: "secondary", size: "sm", pill: false });
  return <div data-product-bulk-bar={group} className="grid gap-2 rounded-card border border-line bg-white p-3 sm:p-4">
    <div className="flex flex-wrap items-center gap-3">
      <label className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-fg">
        <input type="checkbox" checked={allChecked} disabled={!total || busy} onChange={(event) => setAll(event.target.checked)} className="h-5 w-5 accent-primary"/>
        {T.selectAll}
      </label>
      {selected.length > 0 && <>
        <span className="text-sm font-semibold text-fg" aria-live="polite">{T.selected(selected.length)}</span>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void run("archive", selected)} className={small}>{T.archive}</button>
          <button type="button" disabled={busy} onClick={() => void run("activate", selected)} className={small}>{T.activate}</button>
          {canDelete && <button type="button" disabled={busy} onClick={() => void run("delete", selected)} className={buttonClass({ variant: "danger", size: "sm", pill: false })}>{T.remove}</button>}
          <button type="button" disabled={busy} onClick={() => setAll(false)} className={buttonClass({ variant: "ghost", size: "sm", pill: false })}>{T.clearSelection}</button>
        </div>
      </>}
    </div>
    <ProductActionOutcome outcome={outcome}/>
    {dialog}
  </div>;
}
