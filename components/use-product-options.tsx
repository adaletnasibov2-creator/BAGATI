"use client";

import { useCallback, useEffect, useState } from "react";
import { parsePriceInput } from "@/lib/product-entry-p3";
import { optionSummary, summaryText, type OptionRow, type OptionSummary } from "@/lib/variant-form-check";
import { VARIANTS_UX_TEXT as T } from "@/lib/variants-ux-text";

type View = { summary: OptionSummary | null; mainPrice: number | null };

/**
 * VARIANTS-UX-1 commit 5: what both product forms share around the "Rəng, ölçü və stok" block: the always-visible summary
 * and the main price (read from the form after every change, like the publish list), the red fields after a refused save,
 * running photo uploads and the plan's option places.
 */
export function useProductOptions() {
  const [view, setView] = useState<View>({ summary: null, mainPrice: null });
  const [showProblems, setShowProblems] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [plan, setPlan] = useState<{ used: number; limit: number } | null>(null);
  const onUploading = useCallback((change: 1 | -1) => setUploads((count) => Math.max(0, count + change)), []);
  const readView = useCallback((form: FormData) => {
    let rows: OptionRow[] = [];
    try { rows = JSON.parse(String(form.get("variants") || "[]")); } catch { rows = []; }
    const price = parsePriceInput(form.get("price"));
    const next: View = { summary: form.get("variantsEnabled") === "true" ? optionSummary(rows) : null, mainPrice: price === null || Number.isNaN(price) ? null : price };
    setView((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  }, []);
  return { ...view, readView, showProblems, setShowProblems, uploading: uploads > 0, onUploading, plan, setPlan };
}

/**
 * VARIANTS-UX-1 commit 6: after a refused save the page moves to the first wrong field (or to the message when no field is
 * wrong), so the person never has to search for it. Nothing happens when nothing is wrong.
 */
export function focusFirstProblem(form: HTMLFormElement | null) {
  window.setTimeout(() => {
    const target = form?.querySelector<HTMLElement>('[aria-invalid="true"], [data-problem]');
    if (!target) return;
    if (!target.matches("input, select, textarea, button")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
  }, 0);
}

/** V17 / V18 in the save bar. The screen reader gets a copy that waits until the typing stops. */
export function OptionSummaryLine({ summary }: { summary: OptionSummary | null }) {
  const text = summary ? summaryText(summary) : "";
  const [spoken, setSpoken] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSpoken(text), 1200);
    return () => window.clearTimeout(timer);
  }, [text]);
  if (!summary) return null;
  return <div data-options-summary="" className="min-w-0 text-sm text-fg">
    <p aria-hidden="true" className="line-clamp-3 break-words">{summary.count ? <><b>{T.summary(summary.count)}</b> {summary.parts.join(" × ")} · <b>{T.summaryTotal(summary.total)}</b></> : T.nothingChosen}</p>
    {summary.withoutPhoto.length > 0 && <p aria-hidden="true" className="line-clamp-2 break-words font-medium text-gold-700">{T.withoutPhoto(summary.withoutPhoto.join(", "))}</p>}
    <p aria-live="polite" className="sr-only">{spoken}</p>
  </div>;
}
