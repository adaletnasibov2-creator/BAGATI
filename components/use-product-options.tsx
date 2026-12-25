"use client";

import { useCallback, useEffect, useState } from "react";
import { parsePriceInput } from "@/lib/product-entry-p3";
import type { ContentsProduct } from "@/lib/product-form-simple-2";
import { presentStockQuantity } from "@/lib/stock-quantity";
import { optionSummary, summaryText, type OptionRow, type OptionSummary } from "@/lib/variant-form-check";
import { VARIANTS_SIMPLE_TEXT as S } from "@/lib/variants-simple-text";
import { VARIANTS_UX_TEXT as T } from "@/lib/variants-ux-text";

/** `contents`: what the form holds now, for "Bu məhsulda var:"; null while no stock is written. */
type View = { summary: OptionSummary | null; mainPrice: number | null; contents: ContentsProduct | null };

function formContents(rows: OptionRow[], enabled: boolean, ownQuantity: unknown): ContentsProduct | null {
  if (!enabled) { const quantity = presentStockQuantity(ownQuantity); return quantity === null ? null : { inventory: [{ variantId: null, quantity, reserved: 0, lowStockThreshold: 0 }], variants: [] }; }
  const variants = rows.filter((row) => row.isActive !== false).map((row, index) => ({ id: String(index), name: Object.values(row.options ?? {}).join(" / "), options: row.options, isActive: true, inventory: [{ variantId: String(index), quantity: presentStockQuantity(row.quantity) ?? 0, reserved: 0, lowStockThreshold: 0 }] }));
  return variants.length ? { variants } : null;
}

/**
 * VARIANTS-UX-1 commit 5: what both product forms share around the "Rəng, ölçü və stok" block: the always-visible summary
 * and the main price (read from the form after every change, like the publish list), the red fields after a refused save,
 * running photo uploads and the plan's option places.
 */
export function useProductOptions() {
  const [view, setView] = useState<View>({ summary: null, mainPrice: null, contents: null });
  const [showProblems, setShowProblems] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [plan, setPlan] = useState<{ used: number; limit: number } | null>(null);
  const onUploading = useCallback((change: 1 | -1) => setUploads((count) => Math.max(0, count + change)), []);
  const readView = useCallback((form: FormData) => {
    let rows: OptionRow[] = [];
    try { rows = JSON.parse(String(form.get("variants") || "[]")); } catch { rows = []; }
    const price = parsePriceInput(form.get("price"));
    const next: View = { summary: form.get("variantsEnabled") === "true" ? optionSummary(rows) : null, mainPrice: price === null || Number.isNaN(price) ? null : price, contents: formContents(rows, form.get("variantsEnabled") === "true", form.get("quantity")) };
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

/** S12 / V18 in the save bar. The screen reader gets a copy that waits until the typing stops. */
export function OptionSummaryLine({ summary }: { summary: OptionSummary | null }) {
  const text = summary ? summaryText(summary) : "";
  const [spoken, setSpoken] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSpoken(text), 1200);
    return () => window.clearTimeout(timer);
  }, [text]);
  if (!summary?.count) return null;
  return <div data-options-summary="" className="min-w-0 text-sm text-fg">
    <p aria-hidden="true" className="font-semibold">{S.total(summary.total)}</p>
    {summary.withoutPhoto.length > 0 && <p aria-hidden="true" className="line-clamp-2 break-words font-medium text-gold-700">{T.withoutPhoto(summary.withoutPhoto.join(", "))}</p>}
    <p aria-live="polite" className="sr-only">{spoken}</p>
  </div>;
}
