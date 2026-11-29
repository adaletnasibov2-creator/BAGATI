"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, Link2, MessageCircle, Send, Share2 } from "lucide-react";
import { cx, focusRing } from "@/components/ui/cx";
import { PILOT_READY_TEXT } from "@/lib/pilot-ready-text";
import { cleanShareUrl, productShareLinks, shareProductName } from "@/lib/product-share";

const T = PILOT_READY_TEXT;
const COPIED_MS = 2000;

/** Copies text; falls back to a hidden textarea where the async clipboard is missing (plain-HTTP LAN pages). */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  try {
    const area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    const done = document.execCommand("copy");
    area.remove();
    return done;
  } catch { return false; }
}

/**
 * PILOT-READY-1 item 2: "Paylaş" next to the favourite button on the product page. A 44 px icon button like the
 * heart. Where the browser has the Web Share API (phones), it opens the system share sheet; otherwise (or when that
 * fails) a small menu with WhatsApp, Telegram and "Linki kopyala". No third-party script, no tracking. The link is
 * the page's canonical URL from the server (APP_BASE_URL), else the current address without query or fragment.
 * The menu closes on Escape (focus back to the button), on a press outside it and after a choice.
 */
export function ProductShareButton({ name, url }: { name: string; url: string | null }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [links, setLinks] = useState<{ url: string; whatsapp: string; telegram: string } | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const productName = shareProductName(name);

  const shareUrl = () => cleanShareUrl(url) ?? cleanShareUrl(window.location.href) ?? window.location.href;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!wrapper.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => { setCopied(false); setOpen(false); }, COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function openMenu(target: string) {
    setLinks({ url: target, ...productShareLinks({ name: productName, url: target }) });
    setCopied(false);
    setOpen(true);
  }

  async function onShare() {
    if (open) { setOpen(false); return; }
    const target = shareUrl();
    const data = { title: productName, text: productName, url: target };
    if (typeof navigator.share === "function" && (typeof navigator.canShare !== "function" || navigator.canShare(data))) {
      try { await navigator.share(data); return; }
      catch (error) { if (error instanceof DOMException && error.name === "AbortError") return; }
    }
    openMenu(target);
  }

  async function onCopy() {
    if (links && await copyText(links.url)) setCopied(true);
  }

  const item = cx("flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-sm font-medium text-fg transition-colors hover:bg-primary-subtle hover:text-primary motion-reduce:transition-none", focusRing);

  return <div ref={wrapper} className="relative" data-product-share="">
    <button ref={button} type="button" aria-label={T.share} title={T.share} aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => void onShare()}
      className="grid h-11 w-11 place-items-center rounded-full border border-line bg-white text-icon shadow-subtle transition-[background-color,border-color,transform] duration-150 hover:border-brand-300 hover:bg-brand-50 active:bg-brand-100 motion-safe:active:scale-95 aria-expanded:border-brand-300 aria-expanded:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none">
      <Share2 aria-hidden="true" size={20} strokeWidth={2}/>
    </button>
    {open && links && <div id={menuId} role="group" aria-label={T.share} data-product-share-menu="" className="absolute right-0 top-full z-40 mt-2 w-60 rounded-card border border-line bg-white p-1.5 shadow-overlay">
      <a href={links.whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)} className={item}><MessageCircle aria-hidden="true" size={18} className="shrink-0 text-primary"/>{T.shareWhatsApp}</a>
      <a href={links.telegram} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)} className={item}><Send aria-hidden="true" size={18} className="shrink-0 text-primary"/>{T.shareTelegram}</a>
      <button type="button" onClick={() => void onCopy()} className={item}>{copied ? <Check aria-hidden="true" size={18} className="shrink-0 text-primary"/> : <Link2 aria-hidden="true" size={18} className="shrink-0 text-primary"/>}{copied ? T.linkCopied : T.copyLink}</button>
    </div>}
    <p role="status" aria-live="polite" className="sr-only">{copied ? T.linkCopied : ""}</p>
  </div>;
}
