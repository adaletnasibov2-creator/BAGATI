"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BagIcon } from "@/components/header-icons";
import { notifyCartChanged } from "@/lib/cart-events";

/** How long the result line stays on the photo (screen readers hear it once, when it appears). */
export const QUICK_ADD_MESSAGE_MS = 5000;

/**
 * Cart button of the product card, on the photo's bottom right corner (DESIGN-PRO-1, owner decision 2026-12-19): a round 44 px
 * icon whose name is still "Səbətə əlavə et" (and "Əlavə olunur…" while it works). A sold-out product shows the words
 * "Stokda yoxdur" instead of the icon. The result line appears above it, on the photo, for a few seconds.
 * The parent must be position: relative.
 */
export function QuickAddToCart({ productId, stock }: { productId: string; stock?: number }) {
  const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false); const router = useRouter(); const pathname = usePathname();
  const outOfStock = stock !== undefined && stock <= 0;
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), QUICK_ADD_MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [message]);
  async function add() { setBusy(true); setMessage(""); try { const detail = await fetch(`/api/products/${productId}`); if (!detail.ok) { setMessage("Məhsul artıq əlçatan deyil."); return; } const item = (await detail.json()).item; if (item.variants?.length) { router.push(`/products/${productId}`); return; } const r = await fetch("/api/cart/items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId, quantity: 1 }) }); const data = await r.json(); if (r.status === 401) { router.push(`/login?next=${encodeURIComponent(pathname)}`); return; } if (!r.ok) { setMessage(data.error || "Məhsulu səbətə əlavə etmək mümkün olmadı."); return; } notifyCartChanged(); setMessage("Səbətə əlavə edildi."); } catch { setMessage("Bağlantı xətası. Yenidən cəhd edin."); } finally { setBusy(false); } }
  return <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex flex-col items-end gap-1.5">
    <p className={message ? "max-w-full rounded-control bg-white px-2.5 py-1.5 text-xs font-medium text-fg shadow-card" : "sr-only"} role="status" aria-live="polite">{message}</p>
    {outOfStock
      ? <button type="button" disabled className="inline-flex min-h-8 cursor-not-allowed items-center rounded-full bg-surface-sunken px-3 text-xs font-medium text-fg-muted">Stokda yoxdur</button>
      : <button type="button" onClick={() => void add()} disabled={busy} aria-busy={busy || undefined} className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full bg-white text-primary shadow-[0_1px_5px_rgba(16,41,42,.22)] transition-[background-color,color,transform] duration-150 hover:bg-primary hover:text-white active:bg-primary-active active:text-white motion-safe:active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-wait disabled:opacity-70 motion-reduce:transition-none"><BagIcon size={20} /><span className="sr-only">{busy ? "Əlavə olunur…" : "Səbətə əlavə et"}</span></button>}
  </div>;
}
